# Runs, checkpoints, and resume

Managed by Plumbline.

## Operating modes

Pick one at session start; it sets the defaults for everything else.

| | M0 interactive | M1 supervised | M2 unattended |
|---|---|---|---|
| Owner | present, replies in minutes | reachable, replies in hours | away — overnight or days |
| Questions | ask freely | ask, keep working on independent items | **never wait**: assume conservatively and record it |
| Checkpoint cadence | at phase ends | after each unit | after each unit **and** at least every 30 minutes |
| Budget | session judgment | declared up front | ceilings enforced, wind-down mandatory |
| Worker fan-out | as needed | ≤ 6 concurrent | ≤ 10, and none after wind-down |
| Escalation | just ask | attention file plus tracked record | attention file, tracked record, and a notification |
| Watchdog | no | optional | required unless the owner turned it off |

M2 exists because the failure profile changes when nobody is watching:
questions become deadlocks, small errors compound for hours, and usage limits
arrive mid-flight.

## The run directory

Every M1 and M2 run owns one directory under `.plumbline/runs/<date>-<slug>/`:

```
manifest.json      mode, goal, tracked item, ceilings, model routing
checkpoint.md      THE resume file — always current
journal.md         append-only: decisions, assumptions, wind-downs
budget.jsonl       one line per completed unit
verification.jsonl one line per gate execution
ATTENTION.md       present only when the owner is needed
completion.json    present only when done is proven
```

Plain files, deliberately. Any tool — or the owner with a text editor — can read
and resume a run another tool started. Create one with `plumb run new`.

## The checkpoint contract

```
## Goal            one line, plus the tracked item
## Done            finished units, each with its commit or branch
## In flight       unit → exact state: branch, failing test, next command
## Not started     ordered backlog
## Assumptions     decisions made without the owner
## Resume here     the exact next action, written for a stranger
```

Update it after every completed unit, before any risky operation, and on the
cadence your mode requires. The test of a good checkpoint: **a brand-new session
with zero conversation history can continue from this file alone.** Write it for
that stranger, because that stranger is who will arrive.

## Durability rules

- A unit's changes live on its own branch and are committed the moment its gate
  passes — never held only in an agent's context across a unit boundary.
- Workers write their conclusions to files before returning, so the parent's
  death does not orphan their findings.
- The parent updates the checkpoint as results arrive, not at the end.
- No unit is ever half-landed: either its gate passed and it is committed, or
  the checkpoint records it as in flight with its exact state.

## Usage-limit exhaustion

The defining unattended scenario: the quota runs out at 3am with ten workers in
flight.

**What actually happens.** Every in-flight context is lost mid-thought. Nothing
in context survives. Only files and commits survive. That is the entire reason
for the rules above — and for the wind-down rule in `40-budget.md`, which means a
hard cut at 100% loses at most one unit's uncommitted progress, and the
checkpoint says exactly which unit that was.

**Resume is external.** An agent cannot reschedule itself once its tool refuses
to run. A watchdog outside the agent detects the limit message, parses the reset
time, waits past it with jitter, and relaunches with a cold-start prompt that
re-reads the rules and the checkpoint. `plumb watch <runId> -- <agent command>`
does this.

**Verify before trusting on resume.** If the working tree disagrees with the
checkpoint, reconcile carefully or escalate. Never bulldoze a tree that someone —
possibly the owner — touched while the run was down.

**Prevention beats recovery.** Check the quota window before starting a long
run; starting a six-hour run twenty minutes before a reset boundary is
self-sabotage. Prefer more, smaller units: they shrink the blast radius of a cut.
