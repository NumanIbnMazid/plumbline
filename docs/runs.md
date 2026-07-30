# Runs, checkpoints, and resume

This page covers the run directory layout, the checkpoint contract, the M0/M1/M2 operating modes, the budget ledger, the wind-down rule, the A0/A1/A2 attention protocol, and how `plumb watch` resumes a run end to end.

## Creating a run

```bash
plumb run new export-fix --goal "Exports keep their labels" --ticket ACME-412 --mode M1
```

- `<slug>` (here `export-fix`) must be lowercase kebab-case.
- `--goal` is required — an unnamed run can't be resumed by a stranger, so `plumb run new` refuses to create one without it.
- `--ticket` is optional, free text.
- `--mode` is `M0`, `M1`, or `M2`; **if you omit it, the run defaults to `M2`** (unattended) — pass it explicitly for a session where you're at the keyboard.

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
```

All plain files — any tool, or a person with a text editor, can read and resume a run another tool started. A few of these are populated only by the CLI itself; the rest are the agent's (or your) responsibility to keep current:

- `plumb run new` writes `manifest.json`, a starter `checkpoint.md`, the first `journal.md` line, and empty `budget.jsonl` / `verification.jsonl` files.
- `plumb watch` appends to `journal.md` for its own two events (clean exit, waiting out a usage limit) and writes `ATTENTION.md` entries when it gives up — see [How resume works](#how-resume-works-end-to-end).
- `plumb run gate <runId>` appends one line per gate result to `verification.jsonl`. Note that `plumb check --gates` runs the same gates but does **not** write to any run's ledger — it's a project-wide check, not tied to a run.
- Nothing in the CLI writes `budget.jsonl` entries, `checkpoint.md` updates, or `completion.json`. Those are the contract the agent fulfills while doing the work, per `.plumbline/core/50-runs-and-resume.md` and `40-budget.md` — `completion.json`'s presence is what flips a run's state to `complete` in `plumb status`, `plumb run show`, and the dashboard, and nothing creates it automatically.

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
3. **Launch.** The agent command runs with no shell. The resume prompt is written to its **stdin**, not passed as an argument — see [security](security.md) for why. Output is captured to `agent-output.log` and mirrored to the console; watchdog events go to `watchdog.log`.
4. **Clean exit (code 0):** logged, journaled, done.
5. **Usage limit detected** (the output matches a pattern like "usage limit," "rate limit," "quota exceeded," "resets at …") **and the watchdog is `on`:** `plumb watch` parses a reset time out of the message if one is present ("resets at 3pm," "resets 15:30," …); a time already past today rolls to tomorrow. It waits until 5 minutes past that reset (or 1 hour, if no reset time was parseable), plus up to 4 minutes of jitter, with a 30-second floor so a misparsed time can't turn into a hot retry loop. Then it relaunches with a fresh cold-start resume prompt. This repeats up to 5 times; exceeding that writes an `A2` ("hit usage limits 5 times — continue?") and stops.
6. **A non-limit crash, and the watchdog is `on`:** one relaunch, with a fresh resume prompt. A second non-limit failure writes an `A2` ("failed twice with a non-limit error — what should change?") and stops.
7. **Watchdog is `off`:** none of the above retries happen. Any non-zero exit — limit or crash — goes straight to the `A2` stop. The agent still runs once, under the same safety checks; it just doesn't auto-resume.

The resume prompt itself, piped over stdin at every launch:

> Resume run 20260730-export-fix. Read `.plumbline/runs/20260730-export-fix/checkpoint.md`, then re-read the rule surface in `.plumbline/core/` and `.plumbline/project/` from disk — assume nothing from an earlier session. Verify the working tree matches the checkpoint (git status, branches) and reconcile safely before continuing; if anything looks like the owner's own uncommitted work, stop and record an attention entry instead of touching it. Then continue from the "Resume here" section, keeping checkpoint.md, journal.md, and budget.jsonl current as you go.

Every relaunch — scheduled or crash-triggered — re-reads the checkpoint fresh rather than reusing anything from the dead process's memory, because nothing in that process's memory survived.

## Other run commands

```bash
plumb run show 20260730-export-fix   # the full run object as JSON: progress, budget, attention, gates
plumb run gate 20260730-export-fix   # run configured gates and record results into this run's verification.jsonl
plumb status                         # every run's state, progress, spend, and anything awaiting you
```
