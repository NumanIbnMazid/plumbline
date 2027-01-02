# Runs, checkpoints, and resume

> **Obligation:** give multi-file or multi-sitting work a run; keep
> `checkpoint.md` resumable by a stranger at all times; stop only for a named
> stop condition.

Managed by Plumbline.

## Operating modes

Pick one at session start; it sets the defaults for everything else.

| | M0 interactive | M1 supervised | M2 unattended |
|---|---|---|---|
| Owner | present, replies in minutes | reachable, replies in hours | away — overnight or days |
| Questions | decide and record; ask only what `60-attention.md` lists | the same | the same, and **never wait** for the answer |
| Checkpoint cadence | at phase ends | after each unit | after each unit **and** at least every 30 minutes |
| Budget | session judgment | declared up front | ceilings enforced, wind-down mandatory |
| Worker fan-out | as needed | practical ceiling 5, hard cap 6 | practical ceiling 5, hard cap 10; none after wind-down |
| Escalation | say it in chat, and `plumb ask` | `plumb ask` plus tracked record | `plumb ask` plus tracked record |
| Watchdog | no | optional | required unless the owner turned it off |

Every mode works on its own by default. The owner being present is not a reason
to ask: it only means an answer comes sooner. `questions: ask` in
`plumbline.config.json` is how an owner says they want to be consulted.

M2 exists because the failure profile changes when nobody is watching:
questions become deadlocks, small errors compound for hours, and usage limits
arrive mid-flight.

Two of those rows are checked mechanically rather than trusted. An M2 run whose
checkpoint is older than thirty minutes is reported by `plumb check`, `plumb
status`, and `plumb doctor`, and so is an M2 run with no supervisor recorded —
the two states that look identical from outside and mean opposite things. The
rest are obligations on you: no tool can tell whether you waited for an answer
you should have assumed. `plumb run mode <runId> <M0|M1|M2>` prints what the
mode currently enforces, and changes it when the owner goes to bed.

## Who starts a run

**The agent does, from an ordinary prompt.** The owner should never have to
learn CLI syntax to get governed work: they describe what they want, in
whatever tool they are using, and the agent creates the run before
implementing anything.

```bash
plumb run new <slug> --goal "<what finished work looks like>" [--ticket <id>]
```

The session digest prints the exact invocation that resolves in this project,
because `plumb` is not always on `PATH`.

Judge honestly whether a run is warranted. A typo fix or a one-line change does
not need one, and neither does a question. Prefer a run whenever the work spans
more than one file, more than one sitting, or anything you would be unhappy to
lose to a crash. When in doubt, create it — an unnecessary run costs a
directory; a missing one costs the work.

Slash commands (`/plumb-run`, `/plumb-resume`, and the rest) do the same thing
with less typing where the tool supports them. They are a convenience, not the
mechanism: the rule above holds even in a tool that has no commands at all.

## The run directory

Every M1 and M2 run owns one directory under `.plumbline/runs/<date>-<slug>/`:

```
manifest.json      mode, goal, tracked item, ceilings, model routing
checkpoint.md      THE resume file — always current
journal.md         append-only: decisions, assumptions, wind-downs
findings/          one file per worker: what it found, written before it returned
budget.jsonl       one line per completed unit
verification.jsonl one line per gate execution
ATTENTION.md       present only when the owner is needed
completion.json    present only when done is proven
```

Plain files, deliberately. Any tool — or the owner with a text editor — can read
and resume a run another tool started. Create one with `plumb run new`.

## Handing off between tools and sessions

Changing tool mid-run — Claude Code to Codex, a laptop to a server — must change
nothing about the work. Three rules make that true rather than hopeful:

- **No tool-specific state in a run directory.** Ever. A run written by one tool
  contains nothing another tool cannot read. Tool-specific settings belong in
  that tool's own directory, never here.
- **Restate the goal on arrival.** Every resume begins by re-reading the goal in
  `manifest.json` and the "Resume here" line, out loud, in the first thing you
  write. Drift happens when a series of locally sensible steps quietly stops
  pointing at the original target, and re-reading the target is what catches it.
- **Print one brief when switching tools.** `plumb handoff [runId]` assembles
  the goal, completed work, current work, remaining work, open decisions,
  active claims, assumptions, and tree status from disk into one portable brief.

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

## Continuous operation, and knowing when to stop

An unattended run keeps working while there is scope left and nothing is
blocking it. Length is an outcome, not a target: a run that finishes in two
hours should finish in two hours, and one with three days of real backlog
should still be going on Wednesday. `plumb watch` supervises that from outside
the agent, relaunching after usage limits and crashes, because the agent
cannot restart itself once its tool refuses to run.

**Keep going when** the checkpoint still lists work not started, a unit is in
flight, or the only interruption was a usage limit or a recoverable crash. A
clean exit is not the end of the run — an agent that finishes a stretch of work
and exits has finished a stretch of work, nothing more.

**Stop, and say why, when any of these is true:**

| Stop condition | What it means | What happens |
|---|---|---|
| Completion signalled | the backlog is empty, gates pass, and `completion.json` records the evidence | the run ends successfully |
| Backlog empty, no signal | nothing left and nothing in flight, but the agent forgot to signal | completion is recorded as **inferred**, so the evidence stays honest |
| **A2 raised** | continuing would be unsafe | the run stops immediately and waits for the owner |
| Budget ceiling reached | the recorded ledger hit its limit | stops and asks whether to raise it |
| Repeated unexplained failure | the same fault survives several retries | stops rather than burning the night on a loop |
| Horizon reached | the configured `autonomy.maxDays` safety cap | stops with the checkpoint current and asks whether to extend |

The horizon is a backstop against a run drifting forever, not a duration to
fill. An A1 does **not** stop the run: it parks one thread while every
independent thread keeps moving.

Because each relaunch is a cold start, the checkpoint is what carries the work
forward. A run that keeps its checkpoint current can be interrupted any number
of times and lose nothing; a run that does not is one crash away from starting
over.

## Usage-limit exhaustion

The defining unattended scenario: the quota runs out at 3am with ten workers in
flight.

**What actually happens.** Every in-flight context is lost mid-thought. Nothing
in context survives. Only files and commits survive. That is the entire reason
for the rules above — and for the wind-down rule in `40-budget.md`, which means a
hard cut at 100% loses at most one unit's uncommitted progress, and the
checkpoint says exactly which unit that was.

**One supervisor, always.** `plumb watch` takes a lock on the run. A second
supervisor — another terminal, or a service installed beside a running one —
is refused, because two of them do the same units twice and both append to the
same ledger, so the cost ceiling trips at half the real spend while the budget
looks fine. A holder whose process is gone, or whose heartbeat has stopped, is
not live and does not block; `--takeover` covers the case where you know it is
gone and the lock says otherwise.

**Resume is external.** An agent cannot reschedule itself once its tool refuses
to run. A watchdog outside the agent detects the limit message, parses the reset
time, waits past it with jitter, and relaunches with a cold-start prompt that
re-reads the rules and the checkpoint. `plumb watch <runId> -- <agent command>`
does this.

**Verify before trusting on resume.** If the working tree disagrees with the
checkpoint, reconcile carefully or escalate. Never bulldoze a tree that someone —
possibly the owner — touched while the run was down.

You are not asked to work this out unaided. Each attempt records what it left
behind, and `plumb resume check` classifies the tree against that record as
`clean`, `run-leftovers` (yours, unchanged since you recorded them), or
`foreign` (anything else). The supervisor runs it before relaunching and hands
you the verdict. It is conservative on purpose — a wrong `foreign` costs the
owner a glance, a wrong `run-leftovers` costs them their work — and `foreign`
raises an A1 naming the paths rather than touching them.

**Prevention beats recovery.** Check the quota window before starting a long
run; starting a six-hour run twenty minutes before a reset boundary is
self-sabotage. Prefer more, smaller units: they shrink the blast radius of a cut.

## Lessons — leave the project better than the run found it

Some of what a run discovers is not about the change at all: these tests need a
running database, this directory is generated, that approach was tried and
abandoned for a reason. Today it dies with the run, and the next one pays to
learn it again.

When you learn something a future session would want, record it:

```bash
plumb run lesson <runId> --note "what to remember" --why "what it cost to learn"
```

Record it when you hit it, not at the end — by then you have forgotten the ones
that cost you the least and mattered the most.

What belongs here: environment facts, non-obvious constraints, approaches that
failed and why, and anything you had to discover by reading rather than being
told. What does not: a summary of the change (the journal has it), anything the
code already states plainly, or advice you have not actually tested.

A lesson is a **candidate, not a rule.** It sits in the run until the owner
promotes it into `.plumbline/project/` from the dashboard. Never write to the
project rule layer yourself — an agent that edits its own rules accumulates
noise, and one wrong lesson becomes permanent policy every future session obeys.
