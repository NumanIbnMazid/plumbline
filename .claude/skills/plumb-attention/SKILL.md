---
name: plumb-attention
description: Escalate a decision to me properly instead of guessing
---

Raise an owner-attention entry about:

(what the owner wrote along with this skill)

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

Then put it in my inbox. This records it and shows me a notification:

```bash
plumb ask "<the decision, as a question>" \
  --why "<what it affects, in plain language>" \
  --recommend "<the option you would pick, and why>" \
  --alternatives "<real options with trade-offs>" \
  --needed "<the exact answer or action that unblocks>"
```

Add `--stop` for an A2.

An escalation without a recommendation just moves your work onto me. Include
one, even when you are unsure — say what you would do and how confident you
are.

Then update the tracked item to blocked with the blocker named, and tell me the
same thing here, outcome first.
