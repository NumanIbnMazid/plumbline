# Upgrading

This page covers how `plumb upgrade` works, the guarantee it makes about your project layer and config, how it handles a rule your version no longer ships, what to do if you hand-edited a managed file, and advice on pinning a version.

## Running it

```bash
plumb upgrade
```

This refuses to run if `plumbline.config.json` doesn't exist yet (`nothing to upgrade here — run "plumb init" first`) — upgrade repairs an existing install, it doesn't create one.

## What it does

1. **Reads `.plumbline/installed.json`** to know which version is currently installed (falls back to `"unknown"` if there's no manifest yet — for example, an install that predates the manifest).
2. **Reads `plumbline.config.json`** as it currently stands, unmodified.
3. **Replaces `.plumbline/core/`.** Every template file this CLI version ships is compared, byte for byte, against what's on disk, and rewritten only if it actually differs — `added` for a file that wasn't there, `updated` for one whose content changed. `WORKFLOW.md` is always rewritten to the shipped version. Any file already in `.plumbline/core/` that this version no longer ships is left in place but reported `retired (delete it)`.
4. **Adds to `.plumbline/project/`, never overwrites it.** Any starter file this version ships that isn't already present gets created; every existing file — starter or your own — is left untouched.
5. **Rewires tool entrypoints** the same way `plumb init` does: `AGENTS.md` unconditionally, and, per the `tools.*` switches, `CLAUDE.md` plus the Claude Code hook, the Cursor rule file, and the Gemini settings — so a bridge-text or hook-command change between releases reaches an already-installed project, not just fresh ones. This step is idempotent and self-healing: it recognizes a hook entry Plumbline itself wrote in an older released form (including a plain `npx plumbline context` shape from an earlier version) and replaces it in place, rather than leaving a stale copy stacked beside the current one. A `SessionStart` entry you wrote yourself is never touched. Already-correct wiring reports `unchanged`.
6. **Writes a fresh `.plumbline/installed.json`** recording the new version, timestamp, current rule lists, and tool config, so the next `plumb doctor` or dashboard load compares against up-to-date state.

```
$ plumb upgrade
Plumbline 0.1.0 -> 0.2.0

  updated              .plumbline/core/40-budget.md
  retired (delete it)  .plumbline/core/95-old-rule.md

Your .plumbline/project/ rules and plumbline.config.json were not touched.
Run "plumb check" to confirm the surface is intact.
```

If nothing changed, it prints `already current; nothing changed` instead of a change list.

## `plumb init` vs `plumb upgrade`

Both commands share the same underlying machinery — installing the core templates, filling in missing project starter files, and wiring tool entrypoints — but differ in exactly one respect: what happens to `plumbline.config.json`.

| | `plumb init` | `plumb upgrade` |
|---|---|---|
| Config missing | creates it with defaults | refuses: `nothing to upgrade here — run "plumb init" first` |
| Config present | left alone (`kept (yours)`), unless `--force` | left alone, always, no exception |
| `.plumbline/core/` | installed fresh | refreshed to the current shipped version |
| `.plumbline/project/` | starter files created | missing starter files created; existing ones untouched |
| Tool entrypoints | wired | rewired |

In practice: run `plumb init` once, per project. Run `plumb upgrade` whenever you want the managed layer and entrypoints to catch up to whatever Plumbline version you're using now — including right after bumping the npm dependency itself.

## The guarantee

`.plumbline/project/` and `plumbline.config.json` are never modified or deleted by `plumb upgrade`. The only thing that can happen to the project layer is a new starter file appearing, if a later release ships one you don't have yet. This is the entire reason the two layers live in separate directories: it's what lets upgrade run without reading a diff first. Run `plumb check` afterward to confirm the surface is intact — see [rules](rules.md) for the two-layer model this depends on.

## What's tracked in git

Everything `plumb upgrade` can touch is an ordinary file in the repository, with one exception. `.gitignore` excludes only `.plumbline/runs/` ("run state is local evidence, never shared history"); `plumbline.config.json`, `.plumbline/core/`, `.plumbline/project/`, `.plumbline/WORKFLOW.md`, and `.plumbline/installed.json` are all meant to be committed.

## Reviewing an upgrade before committing it

Because of that, an upgrade is just a working-tree change like any other:

```bash
plumb upgrade
git status
git diff .plumbline/core/
```

Read the diff before committing it, the same as you would for a dependency bump. There's no separate preview or dry-run mode — the diff itself is the preview. If you don't want the change, discard it the normal way (`git checkout -- .plumbline/core/`, or reverting in your editor); nothing about an upgrade is applied outside the working tree, so there's nothing else to undo.

## Retired-rule handling

A core file that's no longer part of the shipped set — because a rule was renamed, merged, or removed in a later release — is **not deleted automatically**. `plumb upgrade` reports it as `retired (delete it)`, and from then on `plumb check` flags it on every run:

```
warn  .plumbline/core/95-old-rule.md is from an older release and no longer shipped
      fix: delete it after checking nothing references it
```

The "checking nothing references it" step matters: if your own project rules or a bridge file mention the retired file by name, fix those references before removing it.

## If you hand-edited a managed file

`plumb check` hashes every installed core file against the shipped template and will say plainly if one has drifted:

```
warn  .plumbline/core/00-golden-rules.md was hand-edited (it is managed and upgrade will overwrite it)
      fix: move your change into .plumbline/project/ and restore the file with "plumb upgrade"
```

To resolve it:

1. Move whatever you actually wanted to keep into the appropriate file under `.plumbline/project/` (or a new numbered file there).
2. Run `plumb upgrade` — it restores the core file to the shipped text, since the shipped/on-disk comparison doesn't special-case a hand-edit; it just rewrites whatever differs.
3. Run `plumb check` again to confirm the warning is gone.

## Upgrading doesn't touch runs in flight

`plumb upgrade` never reads or writes anything under `.plumbline/runs/`. A run's budget ceilings are copied from `plumbline.config.json` once, at `plumb run new` time, into that run's own `manifest.json` — so upgrading, or hand-editing `budgets` afterward, has no effect on a run already in progress. See [runs](runs.md).

## If something goes wrong

- `nothing to upgrade here — run "plumb init" first` — `plumbline.config.json` wasn't found at the resolved project root. Check you're running the command from inside the same repository `plumb init` was originally run in; see [getting started](getting-started.md) for how the root is found.
- A `.claude/settings.json` or `.gemini/settings.json` that isn't valid JSON stops the entrypoint-rewiring step with an error, the same as `plumb init` — fix or move the file, then rerun `plumb upgrade`.
- A core file you hand-edited reverts to the shipped text. This is expected — see the section above.

## Reading a release's changelog entry

Plumbline's own `CHANGELOG.md` states its own policy plainly: because `plumb upgrade` replaces the managed layer wholesale, every release notes exactly which managed rules changed. Before upgrading a project you depend on the exact wording of a rule for, read the entry for the version you're moving to and check whether it touches the file you care about.

## Version pinning

The managed rule set and the CLI's own behavior are both pre-1.0 and can change release to release — a `plumb upgrade` can rewrite the wording of a core rule you were relying on. If the exact text matters to your workflow (a rule your own tooling parses, a review checklist tied to specific wording), pin an exact version rather than always running the latest:

```bash
cd ~/src/plumbline && git checkout v0.1.0
```

Because the tool is installed from a clone, the pin is a git ref: check out the tag or commit you want and leave it there, and `plumb upgrade` will only ever write that version's rules. A project that pins it as a git `devDependency` can pin the same way (`git+https://github.com/NumanIbnMazid/plumbline.git#v0.1.0`).

`.plumbline/installed.json` and the `plumbline` field in `plumbline.config.json` both record which version last wrote the surface, so a later drift between "what's installed" and "what the CLI would install now" stays visible instead of silent.

## Why the exact package name matters here

Upgrading is always two separate steps, because moving the code and rewriting the governance surface are different acts:

1. **Move the code.** `git pull` in your clone, or `npm install` the newer git ref if you pinned it as a dependency.
2. **Refresh the surface.** `plumb upgrade` in each governed project.

Step 1 alone never touches `.plumbline/` or any bridge file — nothing runs automatically on install. That separation is deliberate: pulling a newer tool should not silently rewrite the rules a running project is being held to.

## When the hook points at your clone

If you installed by clone and `npm link`, `init` writes a session hook naming that clone by absolute path, with a `|| plumb context` fallback for anyone who has `plumb` on `PATH`. That path is machine-specific by nature. Two consequences worth knowing:

- **Moving or deleting the clone breaks the hook.** Re-run `plumb init` from the new location; `plumb doctor` reports the hook as unwired if it can no longer resolve.
- **A teammate cloning your project gets the fallback**, which works if they have `plumb` on `PATH` and does nothing if they do not. For a shared repository, install Plumbline as a git `devDependency` instead — then the hook is a relative `node_modules/...` path that resolves identically for everyone.

## What doesn't change, in one place

- `.plumbline/project/` — only ever gains a new starter file; nothing existing is touched.
- `plumbline.config.json` — never opened for writing by `plumb upgrade` at all.
- `.plumbline/runs/` — never read or written by `plumb upgrade`.
- A `SessionStart` entry you wrote yourself — recognized as foreign and left alone.
- Anything outside the managed block in `AGENTS.md` / `CLAUDE.md` — outside the markers is yours.

## Checking whether an upgrade is available

```bash
plumb doctor
```

Under "Installation," this compares the version recorded in `.plumbline/installed.json` against the CLI you're currently running and either reports `installed layer matches this CLI (X)` or `installed layer is X, CLI is Y — run "plumb upgrade"`. The dashboard shows the same comparison as `version.upgradeAvailable` in `GET /api/state` — see [dashboard](dashboard.md).

## Requirements

Node.js 20.11 or newer, same as everywhere else in Plumbline — see [getting started](getting-started.md).

## After upgrading

Two commands close the loop:

```bash
plumb check
plumb doctor
```

`plumb check` confirms the surface is intact — no missing files, no drift, and (if `tools.claude` is on) the `SessionStart` hook still wired. `plumb doctor` additionally confirms the installed version now matches the CLI, since `plumb upgrade` just rewrote `.plumbline/installed.json` to say so.

## Updating every project at once

`plumb init` records each project it installs into, in
`~/.plumbline/projects.json`. Without that list, updating the tool would leave
every other project silently running last month's rules.

```bash
plumb update           # pull the clone, then refresh this project
plumb update --all     # pull, then refresh every registered project
plumb update --check    # report whether an update exists, change nothing
plumb projects         # list them, with stale entries flagged
plumb projects prune   # drop entries whose directory is gone or uninstalled
plumb projects forget <path>
```

`--all` deliberately continues when the clone cannot be pulled — a dirty clone
or an unreachable remote is no reason to leave projects on stale rules, so it
reports the failure and refreshes them with the rules already present. Each
project's result is printed, and a failure in one does not stop the rest.

The registry is a plain list of paths you can read, edit, or delete. Nothing
scans your filesystem looking for installs. `PLUMBLINE_HOME` redirects it, which
is how the test suite avoids writing to your real one — see
[configuration](configuration.md).
