---
description: Escalate a decision to me properly instead of guessing
---

Raise an owner-attention entry about:

$ARGUMENTS

First read `.plumbline/core/60-attention.md` and pick the level honestly:

- **A0** — useful context, no decision needed. A journal line, not an
  escalation. Keep working.
- **A1** — one thread is blocked on a decision only I can make. Park that
  thread, keep every independent thread moving.
- **A2** — continuing anything would be unsafe: a destructive operation looks
  necessary, a secret may be exposed, a rule conflict cannot be resolved
  safely, or the same failure has defeated repeated attempts. Checkpoint and
  stop.

Before escalating, check whether the repository already answers it. An
avoidable question costs me more than it costs you.

Then append the entry to the run's `ATTENTION.md` in exactly this shape:

```
## [A1] <the decision, stated as a question>   <timestamp>
WHY IT MATTERS: <impact in plain language, no jargon>
RECOMMENDATION: <the option you would pick, and why>
ALTERNATIVES: <real options with trade-offs — not a menu dump>
NEEDED FROM YOU: <the exact answer or action that unblocks>
PARKED: <what is waiting on this>
CONTINUING: <what is not>
```

An escalation without a recommendation just moves your work onto me. Include
one, even when you are unsure — say what you would do and how confident you
are.

Then update the tracked item to blocked with the blocker named, and tell me the
same thing here, outcome first.
