# Budget and cost discipline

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

## The wind-down rule

At **the configured wind-down threshold** (default 80% of any ceiling):

1. Stop spawning new workers.
2. Stop starting new units.
3. Finish or checkpoint whatever is in flight.
4. Write a wind-down note in the journal.

Reaching 100% must then be a non-event, because the run was already safe to
kill. This is the single most valuable budget rule: it converts a hard cut from
a catastrophe into an interruption.

## Cheapest wins, in order

1. Do not do the work — is it actually needed?
2. Do it deterministically, without a model.
3. Do it once, with a stable prefix so it caches.
4. Do it on the cheapest model that can do it correctly.
5. Only then reach for the strongest model.
