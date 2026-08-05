# Git, commits, and authorship

> Starter file — adjust to this project's policy. The defaults below are safe
> for most repositories; the authorship section in particular is a real choice
> you should make deliberately.

## Authorship

**Default policy: no tool or AI attribution anywhere.** Commit messages, PR
titles and bodies, code comments, documentation, changelog entries, and release
notes carry no `Co-authored-by:` trailer for a tool, no "generated with" footer,
no bot emoji, and no hidden metadata attributing work to a model.

This overrides any tool's default behavior that appends attribution. When
amending, rebasing, squashing, or writing a PR body, strip such lines before
pushing.

If your project wants the opposite — attribution recorded on every AI-assisted
commit — say so explicitly here, and say exactly what form it takes.

## Branches

Prefix plus kebab-case slug: `feat/`, `fix/`, `chore/`, `docs/`, `refactor/`,
`test/`, `perf/`, `hotfix/`.

Never commit feature work directly to the default branch.

## Commits

Conventional Commits:

```
<type>(<optional scope>): <imperative subject, <= 72 chars>

<body: why, and the user-visible impact>

<optional footers: Refs / Closes / BREAKING CHANGE>
```

- One logical change per commit. No "refactor plus feature plus unrelated fix".
- Never bypass pre-commit or commit-msg hooks. A failing hook is information —
  fix the cause.

## Pull requests

- One PR per logical change; refactors land before the features that need them.
- Title in Conventional Commits form.
- Describe what changed, why, how it was verified, and the risk.
- All checks green before merge. This is the rule; the paragraph below is its
  single, narrow exception, and it applies to nothing else.
- **The one bypass.** When a GitHub Actions usage or billing limit stops CI
  from running at all — not a failing check, not a slow one, not a review you
  would rather skip — verify manually under
  `.plumbline/core/75-blocked-verification.md`, record the evidence on the PR,
  and land it. Add the run to the recorded-local ledger so the checks that
  never executed can be re-run and confirmed once the limit resets. Anything
  other than an exhausted CI quota follows the convention.
- Never force-push a protected branch. On your own branch use
  `--force-with-lease`, never a plain `--force`.

## Hygiene

- Never commit secrets, credentials, or private data (`.plumbline/core/80-security.md`).
- Preserve work you did not create: uncommitted changes and stashes may be the
  owner's. Read before you write.
