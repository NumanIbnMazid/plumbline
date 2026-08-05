# Verification

> **Obligation:** report a check as passing only if its command ran in this
> tree and succeeded; review independently of the author; de-sloppify in a
> separate pass.

Managed by Plumbline. Your gate commands live in `plumbline.config.json`.

## Evidence, not assertion

A check has passed only if its command ran in this working tree and exited
successfully. Not "should pass". Not "passed earlier". Not "passes locally for
me". If you did not run it, say you did not run it.

When a gate fails for a reason unrelated to your change, record the exact
command and the exact failure, and say plainly that it is pre-existing. Never
let a real failure hide inside that claim.

## Order of operations

1. **Narrowest first.** Run the specific test for the thing you changed.
2. **Then the package or app gate.** Whatever the project defines for that area.
3. **Then the repository gate** when the blast radius or the request justifies it.

Run `plumb check --gates` to execute the configured gates and record the results
in the run's `verification.jsonl`.

## New behavior needs a test at the narrowest useful layer

A bug fix gets a test that fails before the fix and passes after. A feature gets
tests for its contract, not for the language or the framework.

## The de-sloppify pass

After implementation, run a **separate** pass that removes slop:

- tests that verify language or framework behavior rather than your logic;
- defensive checks for states the type system already forbids;
- commented-out code, debug prints, dead helpers;
- comments that narrate what the next line does, or explain the change to a
  reviewer rather than the next reader.

Deliberately a separate pass, not a constraint in the implementer's prompt.
Telling an implementer "don't write unnecessary tests" makes it write fewer
necessary ones; letting it be thorough and then cleaning up preserves coverage.

## Review independence

The reviewer must not be the author. Use a fresh context or a delegated
reviewer. Self-review reliably misses the same things the author missed the
first time, because it shares the author's assumptions.

For risky changes, use more than one lens — correctness, security, and
"does this actually reproduce the reported problem" find different defects.

## Adversarial verification

For a finding that would be expensive to act on wrongly, try to refute it before
reporting it. Ask: what would have to be true for this to be a false positive?
Default to "not confirmed" when the evidence is ambiguous. A confident wrong
finding costs more than a hedged right one.

## Reporting

State what ran, what passed, what failed, and what you did not run. A summary
that omits the skipped gate is a false summary.

## The completion guard

`guard` in `plumbline.config.json` is **off by default**. Switched on, Plumbline
installs a `Stop` hook that refuses to let a turn end while a run records
completion and its verification log holds no passing gate.

It reads files and never runs your gates — a full suite on every turn end would
cost minutes and fire on ordinary conversation. It blocks on one thing only: a
contradiction the run itself recorded. There are two honest ways out, and no
third:

1. Run the gates and record the result — `plumb run gate <runId>`.
2. Remove the completion record, because the run is not finished.

Editing a gate, a threshold, or a test to make the check pass is not one of
them. If the gate is wrong, say so and escalate.
