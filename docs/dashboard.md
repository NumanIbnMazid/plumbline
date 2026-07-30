# Dashboard

This page covers what `plumb dash` serves, why it is loopback-only and read-only, what it shows, its theming, and its three API endpoints.

## Starting it

```bash
plumb dash
plumb dash --port 8080
```

`plumb dash` refuses to start if `plumbline.config.json` doesn't exist yet: `no governance installed here yet — run "plumb init" first`. Otherwise it binds to `127.0.0.1` on the configured port (`dashboard.port` in `plumbline.config.json`, default `7317`; see [configuration](configuration.md)) or the `--port` override, serves a single bundled HTML page plus a small JSON/SSE API, prints the URL, and runs until stopped:

```
Plumbline dashboard: http://127.0.0.1:7317
Read-only. Configuration stays yours, on disk. Ctrl+C to stop.
```

Starting it doesn't require any tool wiring — it only needs `plumbline.config.json` to exist, so it works even with every `tools.*` switch off.

## Stopping it

Ctrl+C (SIGINT) or SIGTERM both trigger the same shutdown: every filesystem watcher is closed, every open `/api/stream` connection is ended, and the HTTP server itself is closed.

## Loopback-only

The server always binds to `127.0.0.1`. There is no `--host` flag and no config field that widens it: a plain `plumb dash` is never reachable from another machine on the network, only from the machine running it.

## Read-only

The server only serves `GET` requests. Anything else — `POST`, `PUT`, `DELETE`, whatever — gets a `405` with `{"error":"read-only dashboard"}`. No endpoint accepts a request body, and nothing the dashboard does writes to `plumbline.config.json` or anywhere else in the repository. Configuration stays owner-edited, on disk: a dashboard that could flip the mode switch would defeat the point of an owner-controlled switch.

## Endpoints

| Endpoint | Method | Query | Returns |
|---|---|---|---|
| `/` and `/index.html` | GET | — | the bundled dashboard page (`text/html`) |
| `/api/state` | GET | — | one JSON snapshot: version, config, runs, stats, docs |
| `/api/doc` | GET | `path` (required) | `{"path", "markdown"}` for one file inside `.plumbline/` |
| `/api/stream` | GET | — | `text/event-stream`; a `state` event on every change under `.plumbline/` |
| anything else | GET | — | `404 {"error":"not found"}` |

### `/api/state`

The shape the page is built from:

```json
{
  "version": { "current": "0.1.0", "latest": "0.1.0", "upgradeAvailable": false },
  "config": {
    "mode": "agentic", "watchdog": "on", "projectName": "acme-api",
    "budgets": { "maxCostUsd": 25, "maxHours": 8, "maxIterations": 40, "windDownPct": 80 },
    "gates": [{ "name": "tests", "command": ["npm", "test"] }],
    "tools": { "claude": true, "cursor": true, "codex": true, "gemini": false },
    "rules": { "core": 10, "project": 3 },
    "problems": []
  },
  "runs": [ { "runId": "20260730-export-fix", "state": "parked", "progress": { "done": 3, "inflight": 0, "notStarted": 1 }, "budget": { "spentUsd": 4.2, "pct": 16.8 } } ],
  "stats": { "runs7d": 2, "spendUsd7d": 6.1, "gatePassRate": 0.9, "attentionOpen": 1 },
  "docs": [ { "path": ".plumbline/WORKFLOW.md", "title": "Workflow manual" }, { "path": ".plumbline/core/00-golden-rules.md", "title": "Golden rules" } ]
}
```

`version.upgradeAvailable` compares `.plumbline/installed.json`'s recorded version against the running CLI's own version — the same comparison `plumb doctor` reports as `installed layer is X, CLI is Y — run "plumb upgrade"`. `stats.runs7d`, `spendUsd7d`, and `gatePassRate` are windowed to the last 7 days; `attentionOpen` (how many runs currently have something open for the owner) is counted across all runs, not just recent ones. `docs` titles are derived from filenames — the numeric prefix and `.md` extension are stripped and dashes become spaces, so `50-runs-and-resume.md` becomes "Runs and resume"; project rule titles are prefixed "Project — ".

In README terms, this is what lets the page show live run progress, budget meters against the wind-down threshold, anything awaiting you, the configuration in force, your rule documents, statistics, and whether an upgrade is available.

### `/api/doc`

```
GET /api/doc?path=.plumbline/core/00-golden-rules.md
→ { "path": ".plumbline/core/00-golden-rules.md", "markdown": "# Golden rules\n..." }
```

Only markdown files that resolve inside `.plumbline/` can be read this way — not `plumbline.config.json`, not source code, not anything outside the governance directory. See [security](security.md) for exactly how that's enforced and what a rejected request looks like.

### `/api/stream`

A Server-Sent Events connection. On connect it sends a retry hint and keeps the connection open; a recursive filesystem watch on `.plumbline/runs/` and `.plumbline/` triggers a debounced (250ms) `data: {"type":"state"}` push whenever something changes there, so the page can refresh without polling. A 25-second keep-alive ping (`: ping`) keeps the connection from being treated as idle. Recursive watching isn't available on every platform; where it isn't, the stream simply stays quiet instead of erroring.

## Theming

Light, dark, and system themes. There's no `dashboard.theme` field in `plumbline.config.json` — the theme choice lives in the page itself, not in the owner-controlled config.

## Security posture

The HTML response carries a restrictive Content-Security-Policy plus `nosniff`, `no-referrer`, and `no-store` headers; every JSON response is also `no-store` and `nosniff`. Full detail, including the exact policy string, is in [security](security.md).
