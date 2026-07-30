# Project rules — yours to own

Everything in this directory belongs to **this project**. Plumbline created the
starter files once and will never touch them again: `plumb upgrade` replaces
`.plumbline/core/` wholesale and leaves this directory exactly as you left it.

That split is the whole design:

| | `.plumbline/core/` | `.plumbline/project/` (here) |
|---|---|---|
| Owned by | Plumbline | you |
| Content | universal agent governance | your stack, domain, and conventions |
| On upgrade | replaced | untouched |
| Hand-edits | overwritten — don't | expected |

## How to use it

- Put anything project- or domain-specific here: stack conventions, the commands
  that matter, architecture boundaries, naming, data-handling policy for your
  domain, the tracker you use, review expectations.
- Keep files short and imperative. A rule an agent can check beats a paragraph
  of aspiration.
- One concern per file. Number them so the reading order is obvious.
- Delete the starter content that does not apply. An inherited rule nobody
  believes in teaches agents that rules are optional.

## What belongs in core, not here

If a rule would be true for any project — "verify before claiming", "escalate
owner-gated decisions" — it belongs in core. If you find yourself wanting to
change a core rule, that is a signal to open an issue against Plumbline rather
than to hand-edit a managed file: `plumb check` will flag the edit and the next
upgrade will erase it.

## Writing rules agents actually follow

- **Concrete beats aspirational.** "Run `npm test -- --changed` before every
  commit" works; "write quality code" does not.
- **Pair every prohibition with the alternative.** "Never force-push `main`; use
  a PR" survives; a bare "never force-push" gets rationalised around.
- **Don't restate what tooling enforces.** If the formatter, linter, or a hook
  already guarantees it, a prose copy is only token cost.
- **Keep it current.** A rule pointing at a file that moved is worse than no
  rule: it teaches agents the surface is stale.
