# Runs, checkpoints, and resume

This page covers the run directory layout, the checkpoint contract, the M0/M1/M2 operating modes, the budget ledger, the wind-down rule, the A0/A1/A2 attention protocol, and how `plumb watch` resumes a run end to end.

## Creating a run

```bash
plumb run new export-fix --goal "Exports keep their labels" --ticket ACME-412 --mode M1
```

- `<slug>` (here `export-fix`) must be lowercase kebab-case.
- `--goal` is required — an unnamed run can't be resumed by a stranger, so `plumb run new` refuses to create one without it.
- `--ticket` is optional, free text.
- `--mode` is `M0`, `M1`, or `M2`; **if you omit it, the run defaults to `M0`** (attended). `plumb watch` promotes the run to `M2` when unattended supervision starts.

The run gets an ID of `<today's date>-<slug>`, for example `20260730-export-fix`, and a fresh directory at `.plumbline/runs/20260730-export-fix/`. Its budget ceilings are copied from `plumbline.config.json`'s `budgets` at creation time, so later config edits don't retroactively change a run already in flight.

## The run directory

```
.plumbline/runs/<date>-<slug>/
  manifest.json         mode, goal, ticket, started, ceilings, model routing — written once, at creation
  checkpoint.md          THE resume file — kept current by whoever is doing the work
  journal.md             append-only: creation line, then decisions/assumptions/wind-downs as they happen
  budget.jsonl            one JSON line per completed unit
  verification.jsonl      one JSON line per gate execution
  ATTENTION.md            present only once an A1 or A2 has been raised
  completion.json         present only once "done" is actually proven
  agents/                 present only once a run-scoped specialist was created
```

All plain files — any tool, or a person with a text editor, can read and resume a run another tool started. A few of these are populated only by the CLI itself; the rest are the agent's (or your) responsibility to keep current:

- `plumb run new` writes `manifest.json`, a starter `checkpoint.md`, the first `journal.md` line, and empty `budget.jsonl` / `verification.jsonl` files.
- `plumb watch` appends to `journal.md` for its own two events (clean exit, waiting out a usage limit) and writes `ATTENTION.md` entries when it gives up — see [How resume works](#how-resume-works-end-to-end).
- `plumb run gate <runId>` appends one line per gate result to `verification.jsonl`. Note that `plumb check --gates` runs the same gates but does **not** write to any run's ledger — it's a project-wide check, not tied to a run.
- `plumb spend` appends attributed `budget.jsonl` entries. The agent still owns
  checkpoint updates because it knows the work state. `plumb run close` is the
  only supported completion writer: it refuses open work, runs or validates
  recent gate evidence, writes `completion.json`, clears the heartbeat, and
  releases the supervisor lock.

## Specialists that exist for one run

When nothing in the catalog fits a unit — not a role the host already exposes, not one Plumbline ships, not one you wrote — the orchestrator can write a role for this assignment only:

```bash
plumb agent new schema-migrator --run <runId> --why "no built-in role covers a destructive migration: implementer has no rollback contract and verifier never writes"
```

`--why` is required, and it is not documentation. It is the evidence that the existing roles genuinely lack something, recorded before anything is written, because an orchestrator that can mint a specialist for free will mint one instead of reading the catalog it already has. A name any built-in or owner role already claims is refused outright: a run specialist never shadows a role that outlives the run.

Two files result. The canonical definition lands in `<run>/agents/<name>.md` and stays there as part of the run's evidence. What your tool actually reads is a **generated view** in `.claude/agents/` (and `.cursor/agents/`), carrying a provenance marker and a digest of its body.

`plumb run close` removes that view — but only when the marker, run id, digest, and body all still match what Plumbline wrote. Anything else is kept and reported in the journal:

| What close finds | What it does |
|---|---|
| the view exactly as Plumbline wrote it | removes it |
| a view you edited | keeps it, and says why |
| a file with no Plumbline provenance | keeps it — it was never ours |
| a view belonging to a different run | keeps it |

Deleting any of those on the strength of a filename would be the automated damage this project exists to refuse. The canonical definitions survive the close regardless: retiring a view is not erasing what the run did.

A run specialist never becomes permanent on its own. Promoting one into `.plumbline/agents/` is your explicit action.

`plumb agent list --run <runId>` shows what a run created.

## The checkpoint contract

Every `checkpoint.md` starts as:

```markdown
## Goal
<one line, plus the tracked item>

## Done

## In flight

## Not started
- (fill in during planning)

## Assumptions

## Resume here
Read the rule surface from disk, then take the first "Not started" item.
```

Six sections, always the same six:

| Section | Holds |
|---|---|
| Goal | one line, plus the ticket |
| Done | finished units, each with its commit or branch |
| In flight | unit → exact state: branch, failing test, next command |
| Not started | the ordered backlog |
| Assumptions | decisions made without the owner, so they're visible for review |
| Resume here | the exact next action, written for a stranger |

The test of a good checkpoint: a brand-new session with zero conversation history can continue from this file alone. It's updated after every completed unit, before any risky operation, and — for an `M2` run — at least every 30 minutes, not only "at the end."

`plumb status` and the session digest derive progress (for example `3 done / 4 left`) by counting list items under the `Done`, `In flight`, and `Not started` headings; a placeholder line like `(fill in during planning)` doesn't count.

Three durability rules make the checkpoint trustworthy rather than aspirational: a unit's changes are committed the moment its gate passes, never held only in context across a unit boundary; workers write their conclusions to files before returning, so a parent's death doesn't orphan their findings; and no unit is ever half-landed — either its gate passed and it's committed, or the checkpoint says exactly what state it's in.

## One-page session summary

```bash
plumb summary 20260730-export-fix
plumb summary 20260730-export-fix --since "2026-07-30 23:00:00"
plumb summary 20260730-export-fix --json
```

This assembles one outcome-first model from the run directory and its recorded
`manifest.json` Git baseline. It always includes finished work, changed files
and commits, passing and failing gates, durable findings, decisions, lessons,
open owner attention, remaining work, and cost. Empty sections remain present
and unknown cost remains `unrecorded`. Text output names a source on every line;
JSON uses the same versioned shape as `/api/summary` in the local dashboard, so
later notification transports do not invent a competing summary.

`--since` accepts a real Plumbline local `YYYY-MM-DD HH:MM:SS` stamp; impossible
calendar values and local clock gaps are rejected rather than normalized.
Timestamped JSONL records, finding mtimes, and Git commits are filtered, and the
text page prints the active window. Open attention is never filtered because it
is already the current unresolved queue. Checkpoint bullets have no honest
per-item timestamp, so finished and remaining sections remain the current
checkpoint snapshot and say so instead of inventing dates.

Runs created before `baseCommit` was recorded report Git changes unavailable.
They never substitute the current dirty tree and call it run-owned work.

## Operating modes

Chosen with `--mode` at `plumb run new` time; it sets the defaults for everything else in the run.

| | M0 interactive | M1 supervised | M2 unattended |
|---|---|---|---|
| Owner | present, replies in minutes | reachable, replies in hours | away — overnight or days |
| Questions | ask freely | ask, keep working on independent items | never wait: assume conservatively and record it |
| Checkpoint cadence | at phase ends | after each unit | after each unit **and** at least every 30 minutes |
| Budget | session judgment | declared up front | ceilings enforced, wind-down mandatory |
| Worker fan-out | as needed | ≤ 6 concurrent | ≤ 10, none after wind-down |
| Escalation | just ask | attention file plus tracked record | attention file, tracked record, and a notification |
| Watchdog | no | optional | required unless the owner turned it off |

`M2` exists because the failure profile changes when nobody is watching: a question becomes a deadlock instead of a five-minute wait, small errors compound for hours before anyone notices, and usage limits arrive mid-flight with no one there to restart the tool.

## The budget ledger

`budget.jsonl` is one JSON object per line, one line per completed unit. The fields the CLI actually consumes are `costUsd` and `tokens` — `plumb status`, `plumb run show`, and the dashboard sum both across every line to get a run's total spend and the percentage against `manifest.ceilings.maxCostUsd`:

```json
{"ts":"2026-07-30 09:14:02","unit":"export-fix-1","model":"mid","tokens":18400,"costUsd":0.42,"status":"done"}
```

Each line is timestamped automatically the moment it's appended.

**Who writes it.** Two sources, and the second is what makes the ceilings trustworthy:

- **The agent**, after each completed unit of work — the accurate source, because only the agent knows what a unit cost.
- **The supervisor**, automatically, after every attempt. It records the outcome (`clean`, `usage-limit`, `failed`) and elapsed milliseconds, and opportunistically parses token and cost figures out of the agent's own output when the tool prints them. When it finds none, `costUsd` is `null` and `costRecorded` is `false`.

That distinction is deliberate. A run with no recorded spend reports **"no spend recorded yet"** rather than `$0` — reporting an unrecorded ledger as zero would quietly imply the run was free. It also means the cost ceiling is the *least* reliable of the three, which is why time and iteration ceilings exist and are always enforced.

## The wind-down rule

At a run's configured wind-down threshold (`windDownAtPct` in the manifest, taken from `budgets.windDownPct`, default 80%):

1. Stop spawning new workers.
2. Stop starting new units.
3. Finish or checkpoint whatever is already in flight.
4. Write a wind-down note in the journal.

The point is that reaching 100% then costs at most one unit of uncommitted progress instead of a night's work, because the run was already in a state safe to kill. See [configuration](configuration.md) for the `windDownPct` field itself.

## Attention protocol (A0 / A1 / A2)

| Level | Meaning | What the run does |
|---|---|---|
| **A0** | useful context, no action needed | a `journal.md` line only — `ATTENTION.md` isn't touched, and work continues |
| **A1** | a decision is needed and one thread is blocked | park that thread, keep every independent thread moving, write an `ATTENTION.md` entry |
| **A2** | continuing anything would be unsafe | checkpoint, stop the run, write an `ATTENTION.md` entry |

An entry follows a fixed format:

```
## [A1] <the decision, stated as a question>   <timestamp>
WHY IT MATTERS: <impact in plain language>
RECOMMENDATION: <the option you'd pick, and why>
ALTERNATIVES: <real options with trade-offs>
NEEDED FROM YOU: <the exact answer or action that unblocks>
PARKED: <what is waiting on this>
CONTINUING: <what is not>
```

`plumb status`, `plumb run show`, and the dashboard surface each entry's level, question, "why it matters," and recommendation; open `ATTENTION.md` itself to read the alternatives and the parked/continuing detail. A run's overall state follows directly from what's in this file: `complete` if `completion.json` exists, else `stopped` if any entry is `A2`, else `parked` if any entry exists at all, else `active`.

`plumb watch` writes `A2` entries itself in two situations — see below.

## How resume works end to end

```bash
plumb watch 20260730-export-fix -- codex exec
```

1. **Validation, once, before anything launches.** The command after `--` is checked: it must be a real program and arguments, not a shell wrapper (`sh`, `bash`, `zsh`, `fish`, `env`, `eval`, `nohup`, `xargs` are all refused), and no argument may contain a permission-bypass flag. See [security](security.md) for the exact list.
2. **Already finished or already stopped?** If the run has a `completion.json`, `plumb watch` logs that and exits immediately — nothing to do. If the run already has an `A2` entry in `ATTENTION.md`, it refuses to launch at all until that's resolved.
3. **Launch.** The agent command runs with no shell. The resume prompt is written to its **stdin**, not passed as an argument — see [security](security.md) for why. Output is captured to `agent-output.log` **and mirrored live to your terminal** at the tool's own fidelity (`--quiet` keeps only the supervisor lines); watchdog events go to `watchdog.log`. When the agent's stream reports a native session id (`claude -p --output-format stream-json`, `codex exec --json`), the next relaunch resumes that session warm — `claude … --resume <id>` / `codex exec resume <id>` — and falls back to the cold checkpoint start after two failed warm resumes or for any unrecognised agent command.
4. **Clean exit (code 0):** *not* the end of the run. An agent that finishes a stretch of work and exits has finished a stretch of work, nothing more, so the supervisor relaunches from the checkpoint. The run ends here only if the agent wrote `completion.json`, or if the checkpoint backlog is empty with nothing in flight — in which case completion is recorded with `"inferred": true`, so the evidence never claims a signal that was never given.
5. **Usage limit detected** (the output matches a pattern like "usage limit," "rate limit," "quota exceeded," "resets at …") **and the watchdog is `on`:** `plumb watch` parses a reset time out of the message if one is present ("resets at 3pm," "resets 15:30," …); a time already past today rolls to tomorrow. It waits until 5 minutes past that reset (or 1 hour, if no reset time was parseable), plus up to 4 minutes of jitter, with a 30-second floor so a misparsed time can't turn into a hot retry loop. Then it relaunches with a fresh cold-start resume prompt. This repeats for as long as the run has scope: across a multi-day run a usage limit is normal operation, not a fault, so limit waits are **unbounded** and cost only time.
6. **A non-limit crash, and the watchdog is `on`:** relaunched with a fresh resume prompt after a backoff that doubles from 30 seconds (capped at 30 minutes), so a fast crash loop cannot burn the night. The counter resets on any attempt that does not crash. After `autonomy.maxConsecutiveFailures` in a row (default 5) it writes an `A2` and stops — a fault that survives five attempts needs a person, not a sixth.
7. **Watchdog is `off`:** none of the above retries happen. Any non-zero exit — limit or crash — goes straight to the `A2` stop. The agent still runs once, under the same safety checks; it just doesn't auto-resume.

The resume prompt itself, piped over stdin at every launch:

> Resume run 20260730-export-fix. Read `.plumbline/runs/20260730-export-fix/checkpoint.md`, then re-read the rule surface in `.plumbline/core/` and `.plumbline/project/` from disk — assume nothing from an earlier session. Verify the working tree matches the checkpoint (git status, branches) and reconcile safely before continuing; if anything looks like the owner's own uncommitted work, stop and record an attention entry instead of touching it. Then continue from the "Resume here" section, keeping checkpoint.md, journal.md, and budget.jsonl current as you go.

Every relaunch — scheduled or crash-triggered — re-reads the checkpoint fresh rather than reusing anything from the dead process's memory, because nothing in that process's memory survived.

## When the run stops

The supervisor keeps working while there is scope left and nothing is blocking. Length is an outcome, not a target — a run with two hours of work should take two hours. It stops for exactly these reasons, and says which one:

| Stop condition | Meaning | Exit |
|---|---|---|
| `completion.json` written | the agent signalled done, with gate evidence | 0 |
| Backlog empty, no signal | nothing left, nothing in flight — recorded as `inferred` | 0 |
| **A2 raised** | continuing would be unsafe; checked from disk after every attempt | 2 |
| Time ceiling | `budgets.maxHours` of wall clock elapsed | 2 |
| Iteration ceiling | `budgets.maxIterations` attempts made | 2 |
| Cost ceiling | `budgets.maxCostUsd` reached in the recorded ledger | 2 |
| Horizon | `autonomy.maxDays` (default 3) — a backstop against drift | 2 |
| Repeated failure | `autonomy.maxConsecutiveFailures` crashes in a row | 3 |

Every ceiling stop writes an `A1` naming which ceiling and what it would take to continue. An `A1` never stops the run by itself: it parks one thread while independent work keeps moving.

The time and iteration ceilings are always enforceable because elapsed time and attempt count are always known. The cost ceiling depends on the ledger below, which is why it is never the only thing between a run and a runaway.

## The heartbeat

After every attempt the supervisor rewrites `heartbeat.json`:

```json
{
  "state": "waiting-for-quota",
  "attempt": 7,
  "resumes": 3,
  "resumeAt": "2026-07-30 18:05:11",
  "updated": "2026-07-30 15:02:44"
}
```

`state` is `running`, `waiting-for-quota`, `complete`, or `stopped`. The dashboard reads it to distinguish a run working right now from one that stopped hours ago with work outstanding — the distinction an owner cares about most. A heartbeat write that fails is swallowed: telemetry never ends a run.

## Surviving reboots

`plumb watch` survives usage limits and crashes, but it dies with its terminal. For a run measured in days:

```bash
plumb service install 20260730-export-fix -- codex exec
plumb service list
plumb service uninstall 20260730-export-fix
```

This registers the supervisor with launchd (macOS) or systemd `--user` (Linux) so it starts at login and restarts if it crashes. Add `--dry-run` to print the unit file without installing it.

It is an explicit command and never something `init` does, because installing a background service is a persistent change to your machine. A run that finished or stopped for you ends cleanly, on both systems, so the service manager leaves it alone. That includes reaching a limit you set: answer its question in `plumb inbox`, then install the service again. The supervisor writes to the run's `watchdog.log`; `service.log` only gets what goes wrong before that.

## Clearing old logs

`plumb prune` deletes the raw output logs of finished runs once nothing has
written to them for 14 days. Checkpoints, decisions, journals and findings
stay, and so does every log of a run that is still open, waiting on you, or
without a readable completion record.
Use `--dry-run` to see the list first, or `--days N` to change the age.

## Other run commands

```bash
plumb run show 20260730-export-fix   # the full run object as JSON: progress, budget, attention, gates
plumb run gate 20260730-export-fix   # run configured gates and record results into this run's verification.jsonl
plumb run close 20260730-export-fix  # prove, close, and print the shared session summary
plumb handoff 20260730-export-fix    # print a portable brief for switching tools or sessions
plumb summary 20260730-export-fix    # read the same evidence-derived page without closing
plumb status                         # every run's state, progress, spend, and anything awaiting you
```
