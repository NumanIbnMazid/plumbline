# Dashboard

This page covers what `plumb dash` serves, why it is loopback-only, what it may and may not write, what it shows, its theming, and its API.

## Starting it

```bash
plumb dash
plumb dash --port 8080
```

`plumb dash` refuses to start if `plumbline.config.json` doesn't exist yet: `no governance installed here yet — run "plumb init" first`. Otherwise it binds to `127.0.0.1` on the configured port (`dashboard.port` in `plumbline.config.json`, default `7317`; see [configuration](configuration.md)) or the `--port` override, serves the page and its modules plus a small JSON/SSE API, prints the URL, and runs until stopped:

```
Plumbline dashboard: http://127.0.0.1:7317
Loopback only. Edits land on disk; gate commands stay file-only. Ctrl+C to stop.
```

Starting it doesn't require any tool wiring — it only needs `plumbline.config.json` to exist, so it works even with every `tools.*` switch off.

## Stopping it

Ctrl+C (SIGINT) or SIGTERM both trigger the same shutdown: every filesystem watcher is closed, every open `/api/stream` connection is ended, and the HTTP server itself is closed.

## Loopback-only

The server always binds to `127.0.0.1` (and mirrors on `::1` when available).
There is no `--host` flag and no config field that widens it: a plain
`plumb dash` is never reachable from another machine on the network, only from
the machine running it. Every request also requires a loopback `Host` value
(`127.0.0.1`, `localhost`, or `[::1]` on the dashboard port). This closes the
DNS-rebinding case where an attacker-controlled hostname resolves to loopback
and makes read endpoints same-origin to hostile browser code.

## What it may write

The dashboard reads freely and writes narrowly. Four `POST` endpoints exist,
and everything else is `GET`; any other method gets a `405`.

It **may** write:

- rule and workflow documents under `.plumbline/`, resolved so a path cannot escape that directory, and only ending in `.md`;
- the inert half of `plumbline.config.json` — `mode`, `watchdog`, `guard`, `budgets`, `tracker`, `dashboard`;
- one recorded lesson promoted into the owner-managed project rule layer;
- the closed run-control vocabulary: answer, pause, resume, and stop.

It **may not** write:

- `gates`. A gate is a command that `plumb check --gates` executes, so a browser-reachable way to define one is a code-execution path. The field is refused with `403` and shown read-only in the interface, so its absence is visible rather than mysterious.
- a command, gate, program, argument vector, shell, path, filename, agent launch, or arbitrary control action. Pause and stop are inert run files the supervisor reads; the browser never chooses a process.
- anything outside `.plumbline/` and the fields listed above.

Every write also checks the request's own origin, because a page on any other origin in the same browser can reach loopback. A missing `Origin`/`Referer` is refused rather than assumed friendly.

Two guards protect edits from surprise:

- **Managed files need an acknowledgement.** Everything directly under `.plumbline/core/`, and `.plumbline/WORKFLOW.md`, is replaced by `plumb upgrade`. Saving one returns `409` with `managed: true` until the request repeats with `acknowledgeManaged: true`, so the interface can say what will happen instead of creating silent drift.
- **A stale edit is a conflict, not an overwrite.** The load returns a content hash; the save sends it back as `baseHash`. If the file changed on disk in between — agents write to these directories constantly — the save returns `409` rather than discarding the other writer's work.

## The page itself

The interface is a small [Preact](https://preactjs.com/) application served as ES modules from `dash/app/`, with the view layer vendored at `dash/vendor/preact.js` — Preact, its hooks, and `htm` in one prebuilt bundle. It is committed rather than installed so that cloning the repository and running `npm install` still yields a working dashboard with no build step and no runtime dependency to resolve.

That bundle contains no `eval` and no `new Function`, which is what lets the page ship a genuinely strict policy:

```
default-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self';
img-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'
```

`script-src 'self'` replaced `'unsafe-inline'` when the page stopped carrying inline script. `style-src` keeps `'unsafe-inline'` because the view layer sets style attributes for things like a progress width; no author string is ever parsed as script.

Static routes are served from an allowlist built by listing `dash/app/` and `dash/vendor/` at startup, restricted to `.js` and `.css`. A path that is not in that list is a `404` — there is no directory resolution to walk out of.

## Endpoints

| Endpoint | Method | Query | Returns |
|---|---|---|---|
| `/` and `/index.html` | GET | — | the dashboard page (`text/html`) |
| `/app/*.js`, `/app/*.css`, `/vendor/*.js` | GET | — | the application modules and the vendored view layer |
| `/api/state` | GET | — | one JSON snapshot: version, config, runs, stats, docs, agents, projects |
| `/api/doc` | GET | `path` (required), `project` | `{"path", "markdown", "hash", "managed"}` for one file inside `.plumbline/` |
| `/api/doc` | POST | — | write that file back; same-origin, hash-checked, managed files gated |
| `/api/config` | POST | — | write the inert config fields; same-origin, validated, `gates` refused |
| `/api/lesson` | POST | — | promote one existing run lesson into the owner-managed project rule layer |
| `/api/control` | POST | — | answer an exact current attention entry, or pause, resume, or stop one run through the closed inert-field dispatcher |
| `/api/diff` | GET | `runId`, `project`, optional `file` | the run diff index or one bounded patch |
| `/api/summary` | GET | `runId`, `project`, optional `since` | the deterministic session-summary schema assembled from run files |
| `/api/finding` | GET | `runId`, `project`, `name` | one finding body already listed for that run; metadata is removed and symlinks are refused |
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
  "docs": [ { "path": ".plumbline/WORKFLOW.md", "title": "Workflow manual" }, { "path": ".plumbline/core/00-golden-rules.md", "title": "Golden rules" } ],
  "agents": [ { "name": "reviewer", "description": "Reviews a change it did not write…", "tools": ["Read", "Grep", "Glob", "Bash"], "writes": false } ]
}
```

`version.upgradeAvailable` compares the semantically validated private
per-worktree manifest's version against the running CLI, using the same source as
`plumb doctor`. Missing, invalid, or tracked-legacy state is not accepted as a
version claim. In Git the manifest lives below the common metadata directory;
outside Git it lives under `.plumbline/private/`. `stats.runs7d`, `spendUsd7d`,
and `gatePassRate` are windowed to the last 7 days; `attentionOpen` counts open
owner attention across all runs.

`docs` titles are derived mechanically from filenames: the numeric prefix and `.md` extension are stripped, dashes become spaces, and the first letter is capitalized; project rule titles get a "Project — " prefix.

| Filename | Title shown |
|---|---|
| `00-golden-rules.md` (core) | Golden rules |
| `20-prompt-refinement.md` (core) | Prompt refinement |
| `50-runs-and-resume.md` (core) | Runs and resume |
| `10-stack-and-commands.md` (project) | Project — Stack and commands |

In README terms, this is what lets the page show live run progress, budget meters against the wind-down threshold, anything awaiting you, the configuration in force, your rule documents, statistics, and whether an upgrade is available.

Each public run also carries `unitProgress`, `agents`, and `ledger`. Unit
progress joins `plan.json`, `checkpoint.md`, `queue.jsonl`, and finding
metadata. A gate or commit is attached only when a queue record names that
exact unit; a later run-wide pass is never presented as unit evidence. Agent
health and icons come from the same `liveAgents()` fold as `plumb hud`. The
ledger preserves every `budget.jsonl` entry and keeps missing cost, model,
role, tool, skill, or agent attribution explicitly unrecorded.

### `/api/doc`

```
GET /api/doc?path=.plumbline/core/00-golden-rules.md
→ { "path": ".plumbline/core/00-golden-rules.md", "markdown": "# Golden rules\n..." }
```

Only markdown files that resolve inside `.plumbline/` can be read this way — not `plumbline.config.json`, not source code, not anything outside the governance directory. See [security](security.md) for exactly how that's enforced and what a rejected request looks like.

### `/api/stream`

A Server-Sent Events connection. On connect it sends a retry hint and keeps the connection open; a recursive filesystem watch on `.plumbline/runs/` and `.plumbline/` triggers a debounced (250ms) `data: {"type":"state","state":...}` push whenever something changes there, carrying the updated state snapshot directly so the page does not need a second request. A 25-second keep-alive ping (`: ping`) keeps the connection from being treated as idle. Recursive watching isn't available on every platform; where it isn't, the stream stays quiet and the page falls back to polling.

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

data: {"type":"state","state":{...}}
```

The connection opens with the retry hint, then sends nothing until something changes under `.plumbline/`; a `: ping` comment line arrives every 25 seconds regardless, purely to keep the connection alive. Each `state` frame carries the fresh `/api/state` payload directly; if the server could not build one inline, it omits `state` and the page falls back to fetching `/api/state`.

## A run's dashboard state, minute by minute

For an `M2` run started with `plumb watch`: `state` starts `active` with an empty `attention` array and `budget.pct` at `0`. As `budget.jsonl` gains entries, `spentUsd` and `pct` climb on every `/api/state` poll or pushed refresh. Pause creates the run's single regular `pause` marker and exposes `paused: true`; before another launch the watchdog re-reads pause and A2 state while holding the run's transition fence through the actual spawn syscall, then waits without incrementing its attempt counter. A simultaneous dashboard action receives `409` and retries instead of reporting success across that boundary. The fence carries a random holder identity and is reclaimed only when its same-host process is proven gone; an unreadable or foreign-host fence stays fail-closed for inspection. Every current attention append and answer uses the same recoverable fence, and already-fenced dashboard/watchdog paths pass their exact holder through instead of acquiring recursively. Horizon, time, iteration, and recorded-cost ceilings still apply while paused. Resume removes only a valid marker; an unexpected link or file shape fails closed for inspection instead of being followed or silently removed. The run-store anchor and journal, event, and attention evidence paths are also no-follow boundaries. If the agent hits something it can't decide alone, an `A1` entry appears in `attention` and `state` becomes `parked` — the run keeps going on independent work, but the dashboard now shows the open question. Each answer appends an exact identity-keyed record instead of replacing the ledger, so duplicate cards remain distinct, a stale form cannot answer a later similar question, and even a direct or older appender's concurrent A2 remains reachable. A reasoned dashboard stop writes an owner-attributed `A2`; `state` becomes `stopped` and the watchdog refuses another launch. Open A1/A2 attention outranks a contradictory completion record, so the least safe state is never hidden as complete.

## The full document index for a managed install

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

(truncated here for space — a real install returns every core entry plus every file under `project/`, in the order [rules](rules.md) documents). Every one of these is fetchable individually through `/api/doc?path=...`.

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
| `GET /api/stream` | Server-Sent Events; pushes updated state snapshots directly and falls back to polling |
| `POST /api/config` | the owner's settings save — same-origin only, validated, `gates` refused |
| `POST /api/control` | answer an exact current entry, or pause, resume, or stop a named run; same-origin, exact-field, and no-follow run scope only |

Any other method returns `405`.

### Reading another project's documents

`/api/doc` takes an optional `project`. A request is served only when that path
is in the registry **and** still has an install, and then the usual traversal
guard is applied relative to *that* project's `.plumbline/`. An unregistered
path and a `../` escape both return `403`.

## Editing rules and documents

The **Rules & docs** tab reads and writes. Selecting a document opens it in a
plain textarea editor with explicit **Save** and **Discard** controls.

Editing these is safe in a way editing `gates` is not: rule files are *read* by
agents, never executed. Two risks remain, and both are handled.

**Managed files warn before you save.** A file in `.plumbline/core/` (or
`.plumbline/WORKFLOW.md`) is replaced by the next `plumb upgrade`, so a warning
banner appears at the top of the editor and saving requires an explicit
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

The sidebar has two groups, and which group a destination sits in is the
whole point:

1. **Everything** — Overview and All runs. These span every registered project.
   Overview answers one question before it answers any other: is anything
   waiting on me? The attention queue is the first thing on the page, above the
   statistics and above the board, and it is drawn from all projects, because a
   run stopped on an A2 in another repository is exactly what a project-scoped
   view would hide.
2. **Project** — the project switcher, then Runs, Observatory, Decisions,
   Ledger, Rules & docs, Agents, and Settings. These always describe the
   selected project.

Keeping the global destinations out of the scoped group is what makes the
switcher's effect legible — otherwise "All runs" reads as one more page about
the current project.

The sidebar is sticky with its own scrollbar, so navigation stays put while a
long run list scrolls. Focused elements carry a scroll margin so the sticky
region can never hide what has keyboard focus (WCAG 2.2 SC 2.4.11).

The view, selected project, open document, and open run live in the URL fragment — `#/runs?run=…&runProject=…`, `#/docs?project=…&doc=…` — so clicking a run from Overview opens that exact run (even when two projects share a run ID), reloading lands where you were, and links stay exact. On narrow screens, navigation collapses into a compact top bar and slide-over drawer.

## Runs: board and table

Runs appear in three columns — **Needs you**, **In progress**, **Complete** —
and a run lands in the first column that matches, so anything with an open
question is never buried under work that is merely running. Each card carries
the run's slug, its goal, a backlog bar, the worst open attention level, and
when it last did anything.

The **Table** toggle is the same data at higher density: one row per run with
backlog, recorded spend, gate results, and last activity. Use the board to see
shape, the table to compare many runs at once.

Selecting a run opens its detail with the goal kept above the unit table. The
page shows the evidence-derived session summary; unit state, owner role, exact
gate, findings, and landed commit; findings that open in place; the run diff;
full attention entries and recommendations; verification log; supervisor
heartbeat; owner controls; and the command that resumes it. Answer forms appear
with attention both here and on the global Overview. Pause takes effect before
the next launch and consumes no attempt; resume removes only the pause marker;
stop requires a reason and records an owner-raised A2. Missing historical evidence says
“not recorded” instead of being inferred.

## Observatory, decisions, and ledger

The **Observatory** is one row per agent recorded in `events.jsonl`: shared
health icon, role, run and goal, current object, elapsed time, event count,
tokens, cost, slowest tool, and last event. Older or barely-started runs with no
events get an explicit empty state; the page never invents activity.

**Decisions** renders every `decisions.jsonl` field needed to audit an
autonomous judgement: question, choice, reason, evidence, alternatives,
capability, confidence, reversibility, actor, and timestamp. Low-confidence,
expensive-to-reverse records retain their escalation-boundary warning.

**Ledger** renders every individual budget entry as well as its run total. Its
columns preserve tier/model, role/agent, tool/skill, tokens, cost, duration,
and outcome. An absent cost is “not recorded”, never `$0.00`.

## Agents

The Agents tab follows the selected project in the sidebar. It lists the built-in roles, any owner-authored roles in `.plumbline/agents/`, and any host-available roles discovered for that project, along with that project's enabled tool directories. Five of the shipped worker roles have no write tools where the host enforces tool limits, and `orchestrator` is never installed as a spawnable worker. See [tools](tools.md) for where each tool's copy is installed.

## Editing settings

The Settings tab is a form. Mode, watchdog, and the cost, time, unit, and
wind-down ceilings save directly to that project's `plumbline.config.json`.

Three deliberate limits:

| Limit | Why |
|---|---|
| Cross-origin writes refused | Any page open in your browser can reach loopback. The write path checks `Origin`/`Referer` and refuses when it is absent or foreign. |
| Values validated, not coerced | A bad value returns `400` with the problem listed, rather than being normalised onto disk where you would not see it. |
| `gates` never editable over HTTP | Gate commands are **executed** by `plumb check --gates`. A browser-reachable way to define an executed command is a code-execution path, so gates stay file-only. |
| Run controls have a closed surface | `/api/control` accepts only `action`, `project`, `runId`, and the exact inert fields for that action; answers also require the current stable entry identity. Its 16 KiB body cap, per-field caps, fail-closed Origin/Referer parsing, no-follow run-store/evidence boundaries, shared attention/launch-transition fence, and append-only answer records apply before any run file changes. A transient fence collision is `409`, never false success. |

Fields Plumbline does not manage are preserved on save, and agents still only
ever read this file — the rule that agents never edit configuration is
unchanged. This is the owner editing their own switches.

## Glossary

Terms carry their definition on hover **and on keyboard focus**: `A0`/`A1`/`A2`,
`M0`/`M1`/`M2`, the run states (`active`, `paused`, `parked`, `stopped`, `complete`,
`idle`), `agentic` and `regular` mode, watchdog, wind-down, resumes, gates, and
recorded spend.

They are real tooltips rather than the browser's native `title`, which waits
about a second, cannot be styled, and never appears for someone navigating by
keyboard. Marked terms carry a dashed underline, are focusable, and dismiss on
`Escape`.
