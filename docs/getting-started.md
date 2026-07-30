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

The first run appends this block (creating the file if it doesn't exist); later runs replace only the text between the markers, leaving everything else in the file exactly as it was. JSON settings files (`.claude/settings.json`, `.gemini/settings.json`) are merged structurally instead: Plumbline reads the existing JSON, adds its `SessionStart` hook entry only if one isn't already there, and writes the rest of the file back untouched. If one of those JSON files exists but isn't valid JSON, `plumb init` refuses to touch it rather than guess — it reports the file as unmergeable and asks you to fix or move it first.

Re-running `plumb init` on an already-installed project is a repair operation: `plumbline.config.json` is left alone (reported as `kept (yours)`), and anything already correctly wired reports `unchanged`. Pass `--force` to reset `plumbline.config.json` back to its defaults.

## Seeing what it will do first

`init` writes to files you may care about — your root `AGENTS.md`, your tool settings — so it can show the plan instead of asking for trust:

```bash
plumb init --dry-run
```

It reports every path it would create, update, or leave alone, distinguishes a fresh install from a refresh, and says explicitly when it would *append* a managed block to an existing file rather than replace the block it already owns. It also prints the exact session-hook command it would write, which depends on how Plumbline itself is installed. Nothing is written.

## What each created path is

```
plumbline.config.json        the switches — yours, never edited by Plumbline itself
.plumbline/
  core/                      11 managed rule files — replaced on upgrade
  project/                   starter rule files — created once, yours forever
  WORKFLOW.md                the workflow manual, managed like core/
  runs/                      one directory per run (created empty)
  installed.json             manifest: version, rule lists, tool config at last install/upgrade
AGENTS.md                    bridge block for any tool that reads AGENTS.md
CLAUDE.md                    bridge block for Claude Code (if tools.claude)
.claude/settings.json        SessionStart hook that runs the local plumb context (if tools.claude)
.cursor/rules/plumbline.mdc  alwaysApply rule bridge for Cursor (if tools.cursor)
.gemini/settings.json        AGENTS.md pointer + SessionStart hook (if tools.gemini)
```

See [configuration](configuration.md) for what each `tools.*` switch controls, and [tool integration](tools.md) for what each tool actually does with its file.

`.plumbline/core/` ships eleven files covering golden rules, work process and capability discovery, prompt refinement, orchestration, budget, runs and resume, owner attention, verification, what to do when hosted CI itself is unavailable, security, and the failure playbook — see [rules](rules.md) for what's in each. `.plumbline/project/` starts with four files (an overlay README, a stack-and-commands placeholder, a git/authorship policy, and a work-tracker policy shipped configured for GitHub Projects) that you're expected to edit or replace with your own.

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

   With no findings, this prints `OK — governance is in force (11 managed rules, 4 project rules).` and then runs your gates. Any problem it reports — a missing bridge file, an unwired hook, a hand-edited managed rule — comes with the exact fix to run.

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

The mechanism, not the bridge file, is what matters. `plumb context` prints a session digest, and for Claude Code and Gemini CLI, `plumb init` wires a `SessionStart` hook that runs it automatically at session start, on resume, and after compaction. The hook deliberately doesn't call `npx` — it tries the locally installed binary first and falls back to whatever `plumb` resolves to on PATH, so a hook that fires on every session start never depends on the network or on resolving a bare package name (see [tool integration](tools.md) for why that matters). To confirm the hook is actually wired rather than just present in a file somewhere:

```bash
plumb context
```

This prints exactly what the hook injects — a `PLUMBLINE GOVERNANCE` banner naming the project, mode, and watchdog state, the list of core and project rule files, and any unfinished runs. Run it on its own to see the digest without starting a tool session.

To check the hook wiring itself rather than its output:

```bash
plumb doctor
```

Under "Tool wiring" this reports, per tool, whether the bridge file is present and whether the `SessionStart` hook is wired — for Claude Code specifically it distinguishes `CLAUDE.md bridged` from `SessionStart hook wired`, so a bridge file with no working hook behind it is visible rather than silently assumed. `plumb check` also flags a missing Claude Code hook as a warning (`Claude Code SessionStart hook is not wired, so the digest is not injected automatically`), with `plumb init` as the fix.

The most direct check: open a fresh Claude Code (or Gemini CLI) session in the repository and confirm the `PLUMBLINE GOVERNANCE` banner appears before you've typed anything. Cursor and any AGENTS.md-only tool (Codex CLI, Kimi) have no hook to verify this way — see [tool integration](tools.md) for what "governed" means for those.

## Troubleshooting

- **`<file> is not valid JSON, so it cannot be merged safely.`** — `plumb init` found an existing `.claude/settings.json` or `.gemini/settings.json` it couldn't parse. Fix or move the file, then rerun; nothing else was skipped because of it.
- **`no governance installed here yet — run "plumb init" first`** — `plumb dash` (or `plumb upgrade`) couldn't find `plumbline.config.json` at the resolved project root. Confirm you're inside the same repository `plumb init` was run in.
- **`plumb check` reports a warning instead of `OK`** — every warning it prints comes with a `fix:` line naming the exact command to run next; there's no need to guess.
- **Nothing was created where you expected** — `plumb init` installs at the repository root it finds by walking up from the current directory, not necessarily the directory you ran it from. See [What each created path is](#what-each-created-path-is) above.
- **`plumb: command not found`** — the `plumb` binary is only on `PATH` if it's installed globally or as a project dependency with `node_modules/.bin` on `PATH`. Use `plumb <command>` until then.

## Confirming what you have installed

```bash
plumb version
```

prints the installed CLI's own version — the same value that lands in a fresh `plumbline.config.json`'s `plumbline` field and in `.plumbline/installed.json` after `plumb init`. Useful for confirming which version a later `git diff` on `.plumbline/core/` actually corresponds to.

## Committing what's installed

`.plumbline/core/`, `.plumbline/project/`, `.plumbline/WORKFLOW.md`, `.plumbline/installed.json`, and `plumbline.config.json` are ordinary files — commit them along with everything else `plumb init` wrote. The one exception is `.plumbline/runs/`, which `.gitignore` excludes by default: run state is local evidence, not shared history, even in a repository that governs itself with Plumbline.

## Next

- [Configuration](configuration.md) — every switch in `plumbline.config.json`.
- [Rules](rules.md) — the two-layer rule model and how to extend it.
- [Runs](runs.md) — checkpoints, modes, budgets, and resume.
- [Security](security.md) — the guarantees the harness itself enforces.
