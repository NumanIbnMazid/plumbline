# Budget and cost discipline

> **Obligation:** route models by task shape starting cheap; keep the ledger
> honest (unknown cost is never zero); stop spawning work at the wind-down
> threshold.

Managed by Plumbline. Ceilings live in `plumbline.config.json` under `budgets`.

## Model routing

Route by task shape, not by habit.

| Work | Model class | Examples |
|---|---|---|
| Planning, architecture, review, security reasoning | strongest available | design for a multi-file change, final review |
| Implementation | strong mid-tier | writing code a plan already specifies |
| Mechanical and bulk | cheapest capable | renames, formatting, changelog entries, summarising logs, search fan-out |
| Deterministic | **no model at all** | grep, formatters, codemods, schema validation |

The two most common budget mistakes are opposites: running mechanical work on
the strongest model, and letting the cheapest model make architectural
decisions. Guard both directions.

Two habits make that routing real rather than aspirational:

- **Classify before spending, not after.** Decide what class of work a request
  is before the first expensive call. A prompt whose shape is unclear is a
  prompt to refine (`20-prompt-refinement.md`), not a prompt to throw the
  strongest model at.
- **Start low and escalate on evidence.** Take the cheapest class that could
  plausibly do the job; if it fails a gate, produces something incoherent, or
  needs a second correction, escalate — and say in the journal what forced the
  escalation. Starting high "to be safe" spends the ceiling on work that never
  needed it, and a run that hits its ceiling early stops for the whole night.

The same ladder applies to reasoning effort where the tool exposes one. Effort
is a dial, not a personality: raise it for the decision, lower it for the
typing.

`plumb models` shows which tiers are mapped, audits what actually ran against
what the plan said each unit was, and measures the saving against this run's own
rates — what it would have cost with everything on the dearest tier it used. It
reports "not measurable" rather than a flattering number when the ledger cannot
support one, because a cost optimisation nobody can measure is a cost
optimisation nobody can trust. The audit runs both directions: mechanical work
on the strongest model, and design decisions on the cheapest.

Delegates route by **tier**, not by model name. Each role in `.plumbline/agents/`
declares `cheap`, `standard`, or `strong`, and `models` in
`plumbline.config.json` maps those to identifiers this owner actually has. A
tier left blank means "inherit the session's model" — Plumbline never guesses an
identifier, because a stale one does not degrade gracefully, it stops the agent
from starting.

## Context discipline

- Reference files by path instead of pasting them when the reader can open the
  path themselves.
- Compact at phase boundaries — after planning, after a completed unit — not at
  an arbitrary token count mid-thought.
- Keep prompt prefixes stable across iterations so provider caching applies:
  fixed instructions first, volatile state last.
- Workers return conclusions, not transcripts. A research worker that dumps raw
  file contents into the parent has failed its job.

## Ceilings and the ledger

Every unattended run declares ceilings for cost, wall-clock, and units of work.
As each unit completes, append one line to the run's `budget.jsonl`: timestamp,
unit, model class, tokens, cost, status. The ledger is the run's own record —
external usage meters are helpful to a human, but they are not evidence about
this run.

**Whoever knows, writes.** The agent that finished a unit knows more about what
it cost than anything watching from outside, so it appends the line itself. A
supervisor reading an agent's output can only supplement that, never replace it.

**Unknown is not zero.** A run whose ledger holds no cost has an *unrecorded*
cost, and every report of it says so. Printing `$0.00` for an unmetered run is
a lie that makes an expensive night look free.

That is also why the ceilings that always work are the ones that need no
ledger. Elapsed time and units attempted are known regardless of what any tool
reports, so a cost ceiling is never the only thing standing between a run and a
runaway.

A tier escalation (`cheap` → `standard` → `strong`) is itself a ledger line,
carrying the trigger that forced it — see the rotation rules in
`30-orchestration.md`.

## The wind-down rule

At **the configured wind-down threshold** (default 80% of any ceiling):

1. Stop spawning new workers.
2. Stop starting new units.
3. Finish or checkpoint whatever is in flight.
4. Write a wind-down note in the journal.

Reaching 100% must then be a non-event, because the run was already safe to
kill. This is the single most valuable budget rule: it converts a hard cut from
a catastrophe into an interruption.

It is checked in every mode, not only under the watchdog. Where the mode makes
wind-down mandatory — M2 — the completion guard refuses to let a turn end while
the run is past the threshold with units still open, and says what to do. Under
M0 and M1 it advises instead: blocking an attended session's every turn at 80%
would make the guard something people switch off, and a guard that is off
enforces nothing. Record what a unit cost with `plumb spend --unit <slug>
--cost <usd> --model <id>`; the model is what makes the routing rule auditable
afterwards.

## Cheapest wins, in order

1. Do not do the work — is it actually needed?
2. Do it deterministically, without a model.
3. Do it once, with a stable prefix so it caches.
4. Do it on the cheapest model that can do it correctly.
5. Only then reach for the strongest model.
