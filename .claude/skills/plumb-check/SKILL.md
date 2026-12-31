---
name: plumb-check
description: Verify the governance surface and run the project's gates
---

Verify this project honestly.

```bash
plumb check --gates
```

That does two separate things, and I want both reported separately:

1. **Is this project actually governed?** Rule surface intact, bridges present,
   session hook wired, no hand-edited managed rules. Every finding comes with
   the exact repair — repeat it rather than paraphrasing.

2. **Do the project's own gates pass?** These are the commands in
   `plumbline.config.json` that decide whether work is done.

Then report per `.plumbline/core/70-verification.md`:

- What ran, and what passed.
- What **failed**, with the decisive output lines — not a summary of them.
- What you did **not** run, and why. A summary that omits a skipped gate is a
  false summary.

If a gate fails for a reason unrelated to recent work, say so explicitly and
show the evidence for that claim. Never let a real failure hide inside
"pre-existing".

If no gates are configured, say that "done" cannot currently be proven
mechanically here, and suggest the smallest useful gate for this project based
on what you can see in it.
