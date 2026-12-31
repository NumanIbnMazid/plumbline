---
name: plumb-status
description: Report every run, what it cost, and anything waiting on me
---

Report the state of Plumbline work in this project, in plain language.

Gather the facts first:

```bash
plumb inbox --project
plumb status
plumb doctor
```

Then tell me, outcome first:

- **Anything waiting on me** in this project, before anything else. For each:
  the question, why it matters, your recommendation, and what is parked versus
  still moving. An A2 means a run has stopped and needs a decision now.
- **What is actually running**, if anything — including a supervisor waiting out
  a usage limit, and when it expects to resume.
- **What finished** since it last mattered, and whether its gates passed.
- **What it cost.** If nothing recorded spend, say that plainly rather than
  reporting `$0`, which would imply the work was free.
- **Anything wrong with the harness itself** that `plumb doctor` reported —
  an unwired hook, a hand-edited managed rule, missing gates.

Do not pad this. If there are no runs and nothing is wrong, say so in a
sentence and tell me the command to start one.
