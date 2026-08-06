# Stack and commands

## What this project is

Plumbline is a governance harness for autonomous AI coding agents. It installs a
two-layer rule surface, run directories a stranger can resume from, verification
gates, a supervising watchdog, and a local dashboard — into somebody else's
repository, without owning their files. "Working" means: an agent opening a
governed repository is governed before it does anything, a run survives a usage
limit or a crash without losing work, and no claim of completion outlives the
evidence for it.

The owner's canonical direction is `VISION.md` at the repository root. Every
non-trivial change names what in that document it serves. A change that cannot
name anything is scope creep.

Three things count, because `VISION.md` itself uses all three:

- a decision, `D1` through `D17`, or a vision commitment, `V1` through `V28`;
- one of the named non-commitment sources its second table already cites —
  **Product model** and **Product boundary** — for work that is broader than
  any single `V` row;
- **correctness**, for a defect that restores behaviour the document already
  claims. A world-writable settings file is not a vision item; it is a bug in
  something `VISION.md` already promises, and inventing a commitment to hang it
  on would make the traceability table assert a relationship nobody chose.

The last one is the exception that keeps the first two honest. A scheme with no
room for "this was simply broken" gets one of two things instead: defects filed
under a commitment they do not really serve, or defects not filed at all.

## Layout

- `bin/plumb.mjs` — the entry point; eleven lines, delegates to `src/cli/`.
- `src/cli/main.mjs` — argument parsing and command dispatch. No logic.
- `src/lib/` — one module per concern: `config`, `rules`, `runs`, `install`,
  `bridges`, `check`, `guard`, `watchdog`, `service`, `dash`, `doctor`,
  `registry`, `selfupdate`, `paths`, `context`.
- `src/templates/` — **everything Plumbline writes into another repository**:
  `core/` rules, `project/` starters, `agents/` roles, `commands/` prompts,
  `WORKFLOW.md`.
- `dash/` — the dashboard: `index.html`, ES modules under `app/`, and a vendored
  view layer under `vendor/` with its provenance recorded.
- `test/harness.test.mjs` — the whole suite, `node:test`.
- `.plumbline/` — **generated**: this project's own install of itself. Managed
  files under `core/` come from `src/templates/core/`; edit the template, then
  run `plumb upgrade`. Never hand-edit `.plumbline/core/`.

## Commands that matter

| Purpose | Command |
|---|---|
| install deps | `npm install` (there are none — Node 20.11+ only) |
| test (all) | `npm test` |
| test (focused) | `node --test --test-name-pattern "<pattern>" test/harness.test.mjs` |
| self-check | `node bin/plumb.mjs check` |
| self-check + gates | `node bin/plumb.mjs check --gates` |
| both gates | `npm run verify` |
| diagnose | `node bin/plumb.mjs doctor` |
| run locally | `node bin/plumb.mjs <command>` |
| dashboard | `node bin/plumb.mjs dash --project` |
| sync own rules after a template edit | `node bin/plumb.mjs upgrade` |

Use `node bin/plumb.mjs`, not `plumb`. A second clone on `PATH` has caused a
real incident here: `plumb` resolved to a stale checkout with no agent
templates, so an upgrade silently installed nothing. `plumb doctor` prints the
executing package root for exactly this reason.

## Conventions

- **Zero runtime dependencies.** Node standard library only. Browser code is
  vendored with its checksum and provenance in `dash/vendor/README.md`, never
  fetched at runtime. A new dependency is an owner decision.
- **ES modules, `.mjs`, Node 20.11+.** No build step, no transpiler, no bundler.
- **No shell.** Every child process uses `execFile`/`spawn` with an argv array
  and `shell: false`. A gate command that names a shell is rejected by config
  validation.
- **Comments explain why, never what.** The existing files are the standard: a
  comment earns its place by recording a decision, a failure that motivated the
  code, or a constraint the next reader would otherwise violate.
- **Templates are the product.** A rule change means editing
  `src/templates/core/`, then `plumb upgrade` to refresh `.plumbline/core/`.
  Editing `.plumbline/core/` directly is drift that `plumb check` reports and
  the next upgrade erases.
- **Fail safe, not open.** Malformed config falls back to the stricter setting.
  The one exception is `guard`, which falls back to `off` — a malformed value
  must never start blocking an agent from ending its turn.
- **Never claim a check ran.** This project's whole thesis. Run it, or say you
  did not.

## Boundaries

- `plumbline.config.json` belongs to the owner. Agents read it, never write it.
- `.plumbline/core/` and `.plumbline/WORKFLOW.md` are generated. Change the
  template.
- `.plumbline/project/` and `VISION.md` are the owner's. Propose, do not edit —
  except where the owner asked for the edit in this session.
- The dashboard's write surface is deliberately narrow: inert data only. Gate
  commands are executed, so they are never writable over HTTP. Widening
  `EDITABLE` in `src/lib/dash.mjs` is a security decision, not a feature.
- A user-level tool directory (`~/.claude/agents/`, and its equivalents) is the
  owner's. Install writes project-level directories only.

## Gates

`npm test` and `node bin/plumb.mjs check`, both configured in
`plumbline.config.json`.

**Budget: under three minutes for both, together.** Measured 2026-08-06 —
`npm test` 133–142s across 380 tests, `check` under half a second. The eleven
seconds this file used to claim was true before the private-runtime, symlink,
concurrent-edit, tracking-transition, and cleanup-authentication coverage
existed, and a stale number is worse than a slow gate: it teaches the next
agent to read an honest run as a regression and go looking for a weaker test
seam.

One budget, not a fast tier and a full tier. A tiered contract is more
convenient and has a failure mode this project cannot afford — the fast tier
becomes the only one anybody runs, and then "the gates pass" means something
different depending on who said it. One gate that everyone runs is the smallest
machinery that keeps the claim meaning one thing.

If the budget is exceeded, the fix is to find the redundant cost, not to delete
the coverage. Adversarial security tests are the reason the number moved and
are not what should give.

Every behavioural claim in `VISION.md` or the documentation needs a test in
`test/harness.test.mjs`. A test that asserts a shape nothing in production
writes is worse than no test — it reports green while the real path is broken.
