# Getting started

This page covers installing Plumbline into a repository — new or existing — what each installed path is for, a first-15-minutes checklist, and how to confirm the session hook actually fired.

## Requirements

Node.js 20.11 or newer. No runtime dependencies, no daemon, no account.

## Install

```bash
plumb init
```

`plumb init` finds the project root by walking up from the current directory: the nearest ancestor holding `plumbline.config.json` if this is already a Plumbline project, otherwise the nearest `.git` directory, otherwise the directory you ran it from. Run it from anywhere inside a repository — including a subpackage of a monorepo — and it installs once, at the repository root, not wherever your shell happened to be.

### Into a new repository

If nothing is installed yet, `plumb init` creates `plumbline.config.json`, the `.plumbline/` tree, and the tool bridge files described below, all from scratch.

### Into an existing repository

If your repository already has an `AGENTS.md`, a `CLAUDE.md`, or tool settings files, `plumb init` never overwrites them. Markdown files (`AGENTS.md`, `CLAUDE.md`) are edited only between a pair of markers:

```
<!-- plumbline:begin — managed block, edits here are overwritten -->
...
<!-- plumbline:end -->
```

The first run appends this block (creating the file if it doesn't exist); later runs replace only the text between the markers, leaving everything else in the file exactly as it was. JSON settings use a narrower lifecycle: Plumbline creates a complete `.claude/settings.local.json` or `.gemini/settings.json` only when that path is missing and Git confirms it is untracked. Every existing settings file is byte-preserved, including malformed JSON, unusual hook shapes, empty containers, foreign entries, and old Plumbline commands. The action and health output report a manual refresh instead of claiming a migration or removal.

Re-running `plumb init` on an already-installed project is a repair operation: `plumbline.config.json` is left alone (reported as `kept (yours)`), and anything already correctly wired reports `unchanged`. Pass `--force` to reset `plumbline.config.json` back to its defaults.

## Seeing what it will do first

`init` writes to files you may care about — your root `AGENTS.md`, your tool settings — so it can show the plan instead of asking for trust:

```bash
plumb init --dry-run
```

It reports every path it would create, update, or leave alone, including the exact
Git-common or non-Git private root, runtime create/reuse/quarantine disposition,
per-worktree manifest disposition, Claude local settings and exclude action,
read-only shared-settings state, and Gemini create-or-manual-refresh decision. The plan
contains the same resolved decisions apply consumes. Computing it creates no
directory or temporary file, changes no exclude/settings/manifest, and leaves
all mtimes alone.

## What each created path is

```
plumbline.config.json        the switches — yours, never edited by Plumbline itself
.plumbline/
  core/                      managed rule files — replaced on upgrade
  project/                   starter rule files — created once, yours forever
  WORKFLOW.md                the workflow manual, managed like core/
  runs/                      one directory per run (created empty)
  private/                   non-Git-only private runtime/state fallback
AGENTS.md                    bridge block for any tool that reads AGENTS.md
CLAUDE.md                    bridge block for Claude Code (if tools.claude)
.claude/settings.local.json  local SessionStart + status-line commands (if tools.claude)
.cursor/rules/plumbline.mdc  alwaysApply rule bridge for Cursor (if tools.cursor)
.gemini/settings.json        local AGENTS.md pointer + hook, or tracked/degraded (if tools.gemini)
```

In Git repositories, the automatic runtime is outside the worktree at
`<git-common-dir>/plumbline/runtime/<sha256>/`; fresh invocation copies use
`<git-common-dir>/plumbline/exec/`, and exact ownership is recorded per
canonical worktree under `installs/<worktree-hash>/installed.json`. Linked
worktrees share content objects without sharing ownership records.

See [configuration](configuration.md) for what each `tools.*` switch controls, and [tool integration](tools.md) for what each tool actually does with its file.

`.plumbline/core/` ships managed files covering golden rules, work process and capability discovery, prompt refinement, orchestration, governed-turn activity, budget, runs and resume, owner attention, verification, what to do when hosted CI itself is unavailable, security, and the failure playbook — see [rules](rules.md) for what's in each. `.plumbline/project/` starts with four files (an overlay README, a stack-and-commands placeholder, a git/authorship policy, and a work-tracker policy shipped configured for GitHub Projects) that you're expected to edit or replace with your own.

## The first 15 minutes

1. **Install.**

   ```bash
   plumb init
   ```

2. **Fill in your project's own rules.** Everything in `.plumbline/project/` is yours from the moment it's created — `plumb upgrade` will never touch it again. Open `.plumbline/project/10-stack-and-commands.md` and `.plumbline/project/20-git-and-authorship.md` and replace the placeholders with what's actually true here: the commands that build, test, and lint this project, the directories that need care, and your commit/branch/authorship policy. Delete anything that doesn't apply — an inherited rule nobody follows teaches agents that rules are optional. Full guidance in [rules](rules.md).

3. **Add verification gates.** `plumbline.config.json` starts with an empty `gates` array, which means "done" can't be proven mechanically yet. Add real commands as argv arrays:

   ```json
   "gates": [
     { "name": "tests", "command": ["npm", "test"] }
   ]
   ```

   Field-by-field detail, including why `command` has to be an array rather than a string, is in [configuration](configuration.md).

4. **Run the check.**

   ```bash
   plumb check --gates
   ```

   With no findings, this prints `OK — governance is in force (...)` with the current managed and project rule counts, then runs your gates. Any problem it reports — a missing bridge file, an unwired hook, a hand-edited managed rule — comes with the exact fix to run.

5. **Start a run.**

   ```bash
   plumb run new export-fix --goal "Exports keep their labels" --ticket ACME-412
   ```

   This creates `.plumbline/runs/<date>-export-fix/` with a `checkpoint.md` ready to fill in. If you don't pass `--mode`, the run defaults to `M2` (unattended) — pass `--mode M0` or `--mode M1` explicitly for a session where you're at the keyboard. See [runs](runs.md) for what each mode changes and what the checkpoint sections mean.

   For an unattended run, launch the agent under the watchdog instead of running it directly, so a usage-limit cut resumes itself:

   ```bash
   plumb watch 20260730-export-fix -- codex exec
   ```

6. **Open the dashboard** to watch it happen.

   ```bash
   plumb dash
   ```

   See [dashboard](dashboard.md).

## Verifying the hook fired

The mechanism, not the bridge file, is what matters. `plumb context` prints a session digest, and Claude Code—and Gemini when local workspace wiring is safe—gets a `SessionStart` hook. The wired command is one plain readable line: the canonical Node binary, the absolute path to this package's `bin/plumb.mjs`, and the subcommand — no project alias, registry lookup, `npx`, or PATH fallback, and no shell. Plumbline records that exact string and treats only a byte-identical command as its own, so a similar-looking hook is reported rather than adopted. It does not verify the contents of the checkout it points at: anyone who can write there already has code execution in your sessions, so install Plumbline somewhere only you can write. See [tool integration](tools.md#what-the-hook-actually-runs) and [security](security.md#why-automatic-commands-are-plain-and-what-still-protects-them).

```bash
plumb context
```

This prints the same digest Claude receives as plain text — a `PLUMBLINE GOVERNANCE` banner naming the project, mode, and watchdog state, the list of core and project rule files, and any unfinished runs. Gemini's installed hook instead runs `context --format gemini-hook`, whose stdout is JSON only; the digest is in `hookSpecificOutput.additionalContext`, as Gemini's SessionStart protocol requires. Run plain `plumb context` on its own to inspect the digest without starting a tool session.

The persisted hook is machine-specific. Every teammate must run `plumb init` or
`plumb upgrade` on each machine, and rerun it after moving or upgrading Node or
the Plumbline package. If a settings file already exists, refresh its commands
manually; init and upgrade deliberately preserve it byte-for-byte.

To check the hook wiring itself rather than its output:

```bash
plumb doctor
```

Under "Tool wiring" this reports, per tool, whether the bridge file is present
and whether the exact parsed `hooks.SessionStart` entry matches the validated
private manifest and runtime. A status line or guard containing the same marker
cannot make a missing hook healthy. Claude's shared settings must also contain
no authenticated stale hook. Gemini reports the analogous local health or an
explicit tracked-settings degraded state.

The most direct check: open a fresh Claude Code (or Gemini CLI) session in the repository and confirm the `PLUMBLINE GOVERNANCE` banner appears before you've typed anything. Cursor and any AGENTS.md-only tool (Codex CLI, Kimi) have no hook to verify this way — see [tool integration](tools.md) for what "governed" means for those.

## Troubleshooting

- **`existing settings preserved; manual refresh required`** — the Claude or Gemini settings path already exists. Plumbline left its exact bytes alone; update or remove it yourself if you want the current automatic command published on the next run.
- **`no governance installed here yet — run "plumb init" first`** — `plumb dash` (or `plumb upgrade`) couldn't find `plumbline.config.json` at the resolved project root. Confirm you're inside the same repository `plumb init` was run in.
- **`plumb check` reports a warning instead of `OK`** — every warning it prints comes with a `fix:` line naming the exact command to run next; there's no need to guess.
- **Nothing was created where you expected** — `plumb init` installs at the repository root it finds by walking up from the current directory, not necessarily the directory you ran it from. See [What each created path is](#what-each-created-path-is) above.
- **`plumb: command not found`** — this affects interactive/manual commands;
  automatic hooks never resolve `plumb` from PATH. Repair the link/PATH entry,
  or invoke the installed script explicitly as `node /absolute/path/to/plumbline/bin/plumb.mjs <command>`,
  then rerun `plumb init` (or that same absolute script with `init`) to refresh
  the automatic paths.

## Confirming what you have installed

```bash
plumb version
```

prints the installed CLI's own version — the same value that lands in a fresh `plumbline.config.json` and the private per-worktree manifest after `plumb init`. Useful for confirming which version a later `git diff` on `.plumbline/core/` actually corresponds to.

## Committing what's installed

Commit `.plumbline/core/`, `.plumbline/project/`, `.plumbline/WORKFLOW.md`,
`plumbline.config.json`, and the shared bridge files. Do not commit
`.claude/settings.local.json` or an untracked locally wired
`.gemini/settings.json`; `init` adds them to Git's local `info/exclude` without
changing `.gitignore` or the index. The Git private runtime/manifest is already
outside the worktree. Any pre-existing local settings file is preserved and
reported for manual refresh; a tracked missing path also receives no machine
command. Outside Git, `.plumbline/private/` is local state.

An older `.plumbline/installed.json` is legacy state. A coherent **untracked**
one can authenticate the first migration, after which it is left inert. A
tracked legacy file is never read as authority—even if coherent—and is not
rewritten, removed, or untracked automatically. Review and remove/untrack it on
your own schedule; the new private manifest does not depend on it.

## Next

- [Configuration](configuration.md) — every switch in `plumbline.config.json`.
- [Rules](rules.md) — the two-layer rule model and how to extend it.
- [Runs](runs.md) — checkpoints, modes, budgets, and resume.
- [Security](security.md) — the guarantees the harness itself enforces.
