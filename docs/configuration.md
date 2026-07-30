# Configuration

This page documents every field in `plumbline.config.json`, the fail-safe behavior when the file is missing or malformed, the `mode` and `watchdog` switches, and why gate commands are argv arrays rather than shell strings.

`plumbline.config.json` is the only file that changes Plumbline's behavior. Every rule file tells the agent to read it and never edit it — the owner edits it by hand, or lets `plumb init`/`plumb upgrade` write defaults into a fresh one.

## Full shape

```json
{
  "plumbline": "0.1.0",
  "projectName": "acme-api",
  "mode": "agentic",
  "watchdog": "on",
  "budgets": { "maxCostUsd": 25, "maxHours": 8, "maxIterations": 40, "windDownPct": 80 },
  "gates": [{ "name": "tests", "command": ["npm", "test"] }],
  "tools": { "claude": true, "cursor": true, "codex": true, "gemini": false },
  "dashboard": { "port": 7317 }
}
```

## Fields

| Field | Type | Default | Effect |
|---|---|---|---|
| `plumbline` | string | current CLI version | Records which Plumbline version last wrote this file. Informational — nothing reads it to gate behavior; `.plumbline/installed.json` is what `plumb doctor` and the dashboard compare against the running CLI to decide whether an upgrade is available. |
| `projectName` | string | the repository's directory name | Shown in the session digest banner and `plumb status`. Falls back to `"unknown"` if blank or not a string. |
| `mode` | `"agentic"` \| `"regular"` | `"agentic"` | See [Mode](#mode). |
| `watchdog` | `"on"` \| `"off"` | `"on"` | See [Watchdog](#watchdog). |
| `budgets.maxCostUsd` | number ≥ 0 | `25` | Ceiling recorded into a new run's `manifest.json`. `plumb status`, `plumb run show`, and the dashboard compute a run's spend percentage as `spentUsd / maxCostUsd`, summed from that run's `budget.jsonl`. |
| `budgets.maxHours` | number ≥ 0 | `8` | Recorded into the run manifest as a declared wall-clock ceiling. Nothing in the CLI kills a process at this limit; it's the ceiling the agent is instructed to respect (`.plumbline/core/40-budget.md`). |
| `budgets.maxIterations` | number ≥ 0 | `40` | Recorded into the run manifest as a declared unit-count ceiling, for the same agent-enforced discipline as `maxHours`. |
| `budgets.windDownPct` | number 0–100 | `80` | The percentage of any ceiling at which a run should stop starting new work and checkpoint what's in flight. Recorded per-run as `windDownAtPct`. Values above 100 are clamped to 100, with a problem recorded (`windDownPct above 100 has no effect; clamped to 100`). |
| `gates` | array of `{ name: string, command: string[] }` | `[]` | Commands `plumb check --gates` and `plumb run gate` execute to prove "done" mechanically. See [Why gates are argv arrays](#why-gates-are-argv-arrays-not-shell-strings). |
| `tools.claude` | boolean | `true` | Whether `plumb init`/`plumb upgrade` write `CLAUDE.md` and wire the `.claude/settings.json` `SessionStart` hook. |
| `tools.cursor` | boolean | `true` | Whether `plumb init`/`plumb upgrade` write `.cursor/rules/plumbline.mdc`. |
| `tools.codex` | boolean | `true` | Present for status reporting (`plumb doctor`); does not gate any wiring step. `AGENTS.md`, which Codex CLI reads, is written unconditionally regardless of this switch. See [tool integration](tools.md). |
| `tools.gemini` | boolean | `false` | Whether `plumb init`/`plumb upgrade` write `.gemini/settings.json` (an `AGENTS.md` context pointer plus a `SessionStart` hook). Off by default. |
| `dashboard.port` | integer 1024–65535 | `7317` | Port `plumb dash` binds on `127.0.0.1`. Overridable per-invocation with `plumb dash --port N` without editing the file. |

There is no `tools.kimi` switch. Kimi, like Codex CLI, reads `AGENTS.md` natively and has no tool-specific file Plumbline could gate.

## Fail-safe behavior on malformed config

`readConfig` never unlocks the permissive path. There are two distinct failure shapes.

**The file is missing, unreadable, or not valid JSON at all.** Plumbline falls all the way back to the default config — `projectName: "unknown"`, `mode: "agentic"`, `watchdog: "on"`, no gates, default tools and dashboard port — and marks the config `degraded` with one problem describing what was wrong (`config file missing`, or `config is not valid JSON: <parser error>`). Every command still runs, under the strictest defaults.

**The file parses as JSON but has bad values.** Each field is validated independently. An invalid field — an unknown `mode`, a negative budget, a gate missing a `command` array, a non-boolean `tools.claude` — falls back to its own default and is recorded as a problem; every other, valid field in the same file is kept as written. The config is marked `degraded` only if at least one field needed a fallback.

Either way, the problems are surfaced, not swallowed: they show up in the session digest under `CONFIG PROBLEMS`, and in `plumb check` as warnings naming the fix. They are never written back into the file — `problems` and `degraded` are computed at read time only.

## Mode

- **`agentic`** (default) — the workflow manual (`.plumbline/WORKFLOW.md`) governs every session: prompt refinement, checkpoint discipline, and the rest of the rule surface apply throughout.
- **`regular`** — the rule surface (`core/` and `project/`) is still mandatory in full, but the autonomous machinery — formal prompt refinement, run directories, budget ceilings — only applies when the owner explicitly asks for an autonomous run. This is for using the same governed repository with a tool in its ordinary, conversational mode.

An unrecognized `mode` value falls back to `agentic` — the stricter setting.

## Watchdog

- **`on`** (default) — `plumb watch` auto-resumes an unattended run after a usage-limit refusal: it parses the reset time, waits past it with jitter, and relaunches with a cold-start resume prompt. It also retries once after a non-limit crash before escalating.
- **`off`** — `plumb watch` still launches the agent once, but any non-zero exit — limit or crash — stops the run immediately and writes an `A2` attention entry instead of retrying. A cut waits for a human to relaunch it.

An unrecognized `watchdog` value falls back to `on`. Full detail on what each setting changes about a run is in [runs](runs.md).

## Why gates are argv arrays, not shell strings

A gate's `command` is an array of literal strings — `["npm", "test"]`, not `"npm test"`. `plumb check --gates` and `plumb run gate` run it with Node's `execFile` and `shell: false`, so no shell ever parses the command: nothing gives `;`, `|`, `&&`, backticks, `$()`, or a glob any special meaning. Every argument reaches the program exactly as written.

Config loading rejects a gate anyway if its first token is `sh`, `bash`, `zsh`, `fish`, `env`, or `eval` — not because `execFile` is exploitable, but because a gate like `["bash", "-c", "npm test && curl attacker"]` would reintroduce, inside the array itself, exactly the shell interpretation the array form exists to prevent. The rejected gate is dropped with a problem message; it does not fail config loading as a whole.

See [security](security.md) for how the same no-shell principle applies to `plumb watch`.
