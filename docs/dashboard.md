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

`version.upgradeAvailable` compares `.plumbline/installed.json`'s recorded version against the running CLI's own version — the same comparison `plumb doctor` reports as `installed layer is X, CLI is Y — run "plumb upgrade"`. `stats.runs7d`, `spendUsd7d`, and `gatePassRate` are windowed to the last 7 days; `attentionOpen` (how many runs currently have something open for the owner) is counted across all runs, not just recent ones.

`docs` titles are derived mechanically from filenames: the numeric prefix and `.md` extension are stripped, dashes become spaces, and the first letter is capitalized; project rule titles get a "Project — " prefix.

| Filename | Title shown |
|---|---|
| `00-golden-rules.md` (core) | Golden rules |
| `20-prompt-refinement.md` (core) | Prompt refinement |
| `50-runs-and-resume.md` (core) | Runs and resume |
| `10-stack-and-commands.md` (project) | Project — Stack and commands |

In README terms, this is what lets the page show live run progress, budget meters against the wind-down threshold, anything awaiting you, the configuration in force, your rule documents, statistics, and whether an upgrade is available.

### `/api/doc`

```
GET /api/doc?path=.plumbline/core/00-golden-rules.md
→ { "path": ".plumbline/core/00-golden-rules.md", "markdown": "# Golden rules\n..." }
```

Only markdown files that resolve inside `.plumbline/` can be read this way — not `plumbline.config.json`, not source code, not anything outside the governance directory. See [security](security.md) for exactly how that's enforced and what a rejected request looks like.

### `/api/stream`

A Server-Sent Events connection. On connect it sends a retry hint and keeps the connection open; a recursive filesystem watch on `.plumbline/runs/` and `.plumbline/` triggers a debounced (250ms) `data: {"type":"state"}` push whenever something changes there, so the page can refresh without polling. A 25-second keep-alive ping (`: ping`) keeps the connection from being treated as idle. Recursive watching isn't available on every platform; where it isn't, the stream simply stays quiet instead of erroring.

## Calling it from the command line

The API doesn't require the bundled page at all — it's plain JSON and SSE over HTTP, so anything that can make a GET request can use it:

```bash
curl -s http://127.0.0.1:7317/api/state | jq '.stats'
curl -s "http://127.0.0.1:7317/api/doc?path=.plumbline/core/00-golden-rules.md" | jq -r '.markdown'
curl -N http://127.0.0.1:7317/api/stream
```

The last one streams events as they happen — useful for confirming the filesystem watch is actually firing while a run is in progress, without opening a browser.

## Theming

Light, dark, and system themes. There's no `dashboard.theme` field in `plumbline.config.json` — the theme choice lives in the page itself, not in the owner-controlled config.

## Dashboard vs `plumb status` / `plumb doctor`

The three overlap but aren't the same view:

| | Shows | Doesn't show |
|---|---|---|
| `plumb dash` | runs, budgets, attention, config, rule documents, stats, upgrade availability | tool-wiring status, or the bridge-file/hook findings `plumb check` reports |
| `plumb status` | the same run data as the dashboard, in the terminal, scriptable | rule documents, config detail beyond mode/watchdog |
| `plumb doctor` | environment, installation, tool wiring, switches, unfinished runs, and every `plumb check` finding | live budget percentages per run |

A malformed `plumbline.config.json` does surface on the dashboard, in `config.problems` — but a missing bridge file, an unwired Claude Code hook, or a hand-edited core rule are a `plumb check` / `plumb doctor` concern specifically: the dashboard's state snapshot never runs that installation-integrity check itself.

## What the SSE stream looks like on the wire

```
retry: 3000

: ping

data: {"type":"state"}
```

The connection opens with the retry hint, then sends nothing until something changes under `.plumbline/`; a `: ping` comment line arrives every 25 seconds regardless, purely to keep the connection alive. A `data: {"type":"state"}` line is the page's cue to re-fetch `/api/state` — the event itself carries no payload beyond the type.

## A run's dashboard state, minute by minute

For an `M2` run started with `plumb watch`: `state` starts `active` with an empty `attention` array and `budget.pct` at `0`. As `budget.jsonl` gains entries, `spentUsd` and `pct` climb on every `/api/state` poll or pushed refresh. If the agent hits something it can't decide alone, an `A1` entry appears in `attention` and `state` becomes `parked` — the run keeps going on independent work, but the dashboard now shows the open question. If the watchdog exhausts its restarts or the agent fails twice, `state` becomes `stopped` and the entry is `A2`. Once `completion.json` exists, `state` becomes `complete` regardless of anything else in `attention`.

## The full document index for an eleven-rule install

`docs` in `/api/state` lists every rule document Plumbline knows about, core first, then project — for example:

```json
[
  { "path": ".plumbline/WORKFLOW.md", "title": "Workflow manual" },
  { "path": ".plumbline/core/00-golden-rules.md", "title": "Golden rules" },
  { "path": ".plumbline/core/70-verification.md", "title": "Verification" },
  { "path": ".plumbline/core/75-blocked-verification.md", "title": "Blocked verification" },
  { "path": ".plumbline/core/80-security.md", "title": "Security" },
  { "path": ".plumbline/project/00-README.md", "title": "Project — README" }
]
```

(truncated here for space — a real install returns all eleven core entries plus every file under `project/`, in the order [rules](rules.md) documents). Every one of these is fetchable individually through `/api/doc?path=...`.

## Security posture

The HTML response carries a restrictive Content-Security-Policy plus `nosniff`, `no-referrer`, and `no-store` headers; every JSON response is also `no-store` and `nosniff`. Full detail, including the exact policy string, is in [security](security.md).

## Every project in one console

By default the dashboard covers **every registered project**, read from
`~/.plumbline/projects.json`. A sidebar switcher lists them with a status dot
and a badge counting anything awaiting you; picking one scopes the **Runs**,
**Configuration**, and **Rules & docs** tabs to that project. "All projects"
returns to the aggregate overview, which sums the 7-day figures and surfaces
escalations from any project in its attention banner.

```bash
plumb dash              # every registered project (default)
plumb dash --project    # only the project you are standing in
```

`--project` is a real boundary, not a filter: the server reports a single
project in `/api/state` and refuses document or config requests naming any
other.

### Endpoints

| Route | Purpose |
|---|---|
| `GET /api/state` | everything the page renders, including every project's runs |
| `GET /api/doc?path=&project=` | one markdown document, guarded per project |
| `GET /api/stream` | Server-Sent Events; the page refetches state on any message and falls back to polling |
| `POST /api/config` | the owner's settings save — same-origin only, validated, `gates` refused |

Any other method returns `405`.

### Reading another project's documents

`/api/doc` takes an optional `project`. A request is served only when that path
is in the registry **and** still has an install, and then the usual traversal
guard is applied relative to *that* project's `.plumbline/`. An unregistered
path and a `../` escape both return `403`.

## Editing rules and documents

The **Rules & docs** tab reads and writes. A document opens in read mode with an
**Edit** button; editing gives a plain textarea, an explicit **Save to disk**,
and a **Cancel** that confirms before discarding.

Editing these is safe in a way editing `gates` is not: rule files are *read* by
agents, never executed. Two risks remain, and both are handled.

**Managed files warn before you start.** A file in `.plumbline/core/` is
replaced by the next `plumb upgrade`, so the banner appears in read mode rather
than after you have begun typing, and saving requires an explicit
acknowledgement. It is not refused outright — that would only push the edit
outside the tool, where nothing warns you at all — and `plumb check` still
reports the drift afterwards.

**A file may change under you.** Agents write to these directories constantly.
Every read hands back a hash; the save sends it back, and a mismatch returns
`409` with the advice to reload and reapply rather than silently overwriting
someone else's work.

Unsaved work is kept in a local draft as you type, because `beforeunload` is
only a prompt and is unreliable when a tab is backgrounded. Reopening the
document offers to restore it. The file itself changes only on an explicit save.

## Navigation

The sidebar has three parts, in this order:

1. **The project switcher** — every registered project, with a status dot and a
   badge counting anything awaiting you.
2. **A project-scoped group**, titled with the selected project's name:
   Overview, Runs, Configuration, Rules & docs. These always describe the
   selected project.
3. **A global group**: All projects, Updates.

Keeping global destinations out of the scoped list is what makes the switcher's
effect legible — otherwise "All projects" reads as one more page about the
current project.

The sidebar is sticky with its own scrollbar, so navigation stays put while a
long run list scrolls. Focused elements carry a scroll margin so the sticky
region can never hide what has keyboard focus (WCAG 2.2 SC 2.4.11).

## Editing settings

The Configuration tab is a form. Mode, watchdog, and the cost, time, unit, and
wind-down ceilings save directly to that project's `plumbline.config.json`.

Three deliberate limits:

| Limit | Why |
|---|---|
| Cross-origin writes refused | Any page open in your browser can reach loopback. The write path checks `Origin`/`Referer` and refuses when it is absent or foreign. |
| Values validated, not coerced | A bad value returns `400` with the problem listed, rather than being normalised onto disk where you would not see it. |
| `gates` never editable over HTTP | Gate commands are **executed** by `plumb check --gates`. A browser-reachable way to define an executed command is a code-execution path, so gates stay file-only. |

Fields Plumbline does not manage are preserved on save, and agents still only
ever read this file — the rule that agents never edit configuration is
unchanged. This is the owner editing their own switches.

## Glossary

Terms carry their definition on hover **and on keyboard focus**: `A0`/`A1`/`A2`,
`M0`/`M1`/`M2`, the run states (`active`, `parked`, `stopped`, `complete`,
`idle`), `agentic` and `regular` mode, watchdog, wind-down, resumes, gates, and
recorded spend.

They are real tooltips rather than the browser's native `title`, which waits
about a second, cannot be styled, and never appears for someone navigating by
keyboard. Marked terms carry a dashed underline, are focusable, and dismiss on
`Escape`.
