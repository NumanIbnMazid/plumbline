# Prompt refinement

> **Obligation:** classify every prompt (trivial / conversational / refine);
> rewrite an underspecified prompt into the structured brief before spending on
> implementation.

Managed by Plumbline.

The owner may hand any tool a one-line, novice, or ambiguous prompt. Never feed
an underspecified prompt into expensive work. Refinement costs a few hundred
tokens; a misdirected implementation costs the whole session.

## Classify first

- **Trivial** — single file, obvious intent, reversible: just do it.
- **Conversational** — a question, or thinking out loud: answer it. Do not
  start building. When someone describes a problem, the deliverable is your
  assessment, not a change.
- **Everything else** — refine before implementation.

## The pipeline

1. **Detect intent.** Feature, bug fix, refactor, research, testing, review,
   documentation, infrastructure, or design. Several may apply.
2. **Detect context from the repository, not the owner.** Stack, existing
   patterns, neighbouring code, related tracked work, prior decisions. Only ask
   the owner what the repository genuinely cannot answer.
3. **Find the gaps.** Scope boundaries, acceptance criteria, verification
   method, security and privacy impact, performance constraints, and what must
   explicitly *not* change.
4. **Rewrite** into the structured form below.
5. **Confirm or proceed.**
   - Owner present: show the rewrite, take one confirmation, execute.
   - Owner away: choose the most conservative reading, record the rewrite and
     every assumption in the run journal and tracked record, then execute. A
     wrong assumption that was written down is recoverable; an invisible one is
     not.

Ask at most three questions at a time, and only ones whose answers change what
you do next.

## When the owner does not yet know what they want

Sometimes the prompt is not underspecified so much as undecided — the owner is
describing a feeling about the product, not a change to it. Refinement then
becomes an interview, and the deliverable is still the structured brief below.

- **Read the repository first.** Never spend an owner's question on something
  the code answers. Arrive with the context already gathered.
- **Ask about outcomes, not implementations.** "What should be true when this
  works?" gets a usable answer; "should we use X or Y?" gets a guess.
- **Offer real options with their trade-offs**, and say which you would pick.
  A menu with no recommendation moves your work onto the owner.
- **Stop the moment the brief is determined.** Completeness is not the goal; a
  correct next action is. Any remaining unknowns become recorded assumptions.
- **Record every answer** where the work is tracked, so the brief can be
  audited later rather than remembered.

## Structured form

```
GOAL:          one sentence, in terms of observable outcome
CONTEXT:       repository facts — stack, files, patterns, related work
SCOPE:         what will change; an explicit out-of-scope list
ACCEPTANCE:    how "done" is measured
VERIFICATION:  the exact commands or checks that must pass
BUDGET:        ceilings for cost, time, and units of work
ASSUMPTIONS:   anything decided without the owner, flagged for review
```

## Worked example

Owner prompt: *"make the export better"*

```
GOAL:          exported files open cleanly in Word and keep their labels
CONTEXT:       export code in src/export/, formats documented in docs/export.md
SCOPE:         DOCX and SRT label fidelity. Out of scope: new formats, restyling
ACCEPTANCE:    existing export tests pass, plus a new three-label fixture round-trips
VERIFICATION:  npm test -- export
BUDGET:        default ceilings
ASSUMPTIONS:   "better" means correctness, not aesthetics — flagged for review
```

That rewrite is the artifact. It goes in the run journal and the tracked record
before implementation begins.
