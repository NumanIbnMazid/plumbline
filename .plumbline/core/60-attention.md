# Owner attention

> **Obligation:** escalate owner-gated decisions with a recommendation (A1
> parks one thread, A2 stops the run); record every decision you take instead
> of escalating.

Managed by Plumbline.

Autonomous work regularly reaches a decision only the owner may make. Handling
that moment well is the difference between a useful overnight run and a wasted
one.

## Severity levels

| Level | Meaning | What the run does |
|---|---|---|
| **A0** | useful context, no action needed | journal entry only; keep working |
| **A1** | a decision is needed and one thread is blocked | park that thread, continue every independent thread, write an attention entry |
| **A2** | continuing anything would be unsafe | checkpoint, stop the run, write an attention entry |

A2 is for: a destructive operation appears necessary; a secret may be exposed; a
rule conflict cannot be resolved safely; all credentials expired; the same
failure has defeated repeated attempts.

## What to escalate, and what to decide

Escalating everything is as useless as escalating nothing: an owner who is
asked ten questions a night stops reading them. Escalate when **any** of these
is true, and otherwise decide:

- **irreversible, or expensive to reverse** — a deletion, a migration, a
  force-push, a publish, spend beyond a ceiling;
- **outward-facing** — anything leaving this machine or this repository;
- **widens the agreed scope, budget, or horizon**;
- **a rule conflict** that cannot be resolved by stopping at the narrower
  boundary;
- **security or privacy relevant** — secrets, credentials, user data, a new
  dependency, a permission change.

Two more that override the list: low confidence plus expensive reversibility is
an escalation whatever the subject, and a decision you cannot explain in one
paragraph is a decision you have not finished making.

Before deciding anything on this boundary, do the work first. Read the
repository — never escalate what the code answers. Consider the real
alternatives rather than the first that appeared. Where the answer exists
outside the repository, look it up rather than reasoning from memory.

## Recording a decision you took

Autonomy without a paper trail is indistinguishable from guessing. Every
decision you make **instead of** escalating is recorded where the work is
tracked, in the run, with these fields:

```
DECISION:      what was decided
QUESTION:      what had to be decided, as a question
OPTIONS:       the real alternatives considered
REASON:        why, in one paragraph a stranger can audit
EVIDENCE:      what settled it — test output, measurement, spec text, citation
CAPABILITY:    the skill, agent, or research that informed it
CONFIDENCE:    high | medium | low
REVERSIBILITY: trivial | cheap | expensive | irreversible
```

Write it when you decide, not at the end. A decision recorded in the same
breath is accurate; one reconstructed later is a story about the decision.

## Where an entry goes

An A1 or A2 writes, in the same work boundary:

1. `ATTENTION.md` in the run directory — the machine-checkable queue;
2. the tracked record — marked blocked, with the blocker named;
3. a notification when the owner is away and needs the context outside the repo.

## Entry format

```
## [A1] <the decision, stated as a question>   <timestamp>
WHY IT MATTERS: <impact in plain language, no jargon>
RECOMMENDATION: <the option you would pick, and why>
ALTERNATIVES: <real options with trade-offs — not a menu dump>
NEEDED FROM YOU: <the exact answer or action that unblocks>
PARKED: <what is waiting on this>
CONTINUING: <what is not>
```

## Discipline

- **Never fabricate progress** on a parked thread.
- **Never let one A1 stall the whole run** while independent work remains.
- **Never escalate what the repository can answer.** Read the code first; an
  avoidable question costs the owner more than it costs you.
- **One question, well-formed, beats five vague ones.** Include your
  recommendation: an escalation with no recommendation pushes your work onto the
  owner.
- **Clear the queue.** When a decision arrives, record it, remove the entry, and
  resume the parked thread.
