# Upgrading

This page covers how `plumb upgrade` works, the guarantee it makes about your project layer and config, how it handles a rule your version no longer ships, what to do if you hand-edited a managed file, and advice on pinning a version.

## Running it

```bash
plumb upgrade
```

This refuses to run if `plumbline.config.json` doesn't exist yet (`nothing to upgrade here — run "plumb init" first`) — upgrade repairs an existing install, it doesn't create one.

## What it does

1. **Reads the private per-worktree manifest** below Git's common metadata directory (or `.plumbline/private/` outside Git). It grants ownership only when its complete source, runtime, root binding, and reconstructed command set validate. A tracked legacy `.plumbline/installed.json` is inert; a coherent untracked one can authenticate only the first migration.
2. **Reads `plumbline.config.json`** as it currently stands, unmodified.
3. **Replaces `.plumbline/core/`.** Every template file this CLI version ships is compared, byte for byte, against what's on disk, and rewritten only if it actually differs — `added` for a file that wasn't there, `updated` for one whose content changed. `WORKFLOW.md` is always rewritten to the shipped version. Any file already in `.plumbline/core/` that this version no longer ships is left in place but reported `retired (delete it)`.
4. **Adds to `.plumbline/project/`, never overwrites it.** Any starter file this version ships that isn't already present gets created; every existing file — starter or your own — is left untouched.
5. **Re-records the plain commands.** Every wired hook is one readable line — node binary + absolute `bin/plumb.mjs` + subcommand — and the manifest under `<git-common-dir>/plumbline/installs/` (outside Git, `.plumbline/private/installs/`) records those exact strings; wiring health is byte equality against them. A leftover eval-bootstrap command from a pre-v0.2 install is reported as needing replacement, and `plumb wire` replaces it.
6. **Publishes only missing tool settings.** A missing, untracked Claude or Gemini settings path is first appended to Git's local `info/exclude`, then published with a complete file using exclusive creation. Every existing settings file is byte-preserved and reported for manual refresh; authenticated old commands are identified but not removed.
7. **Writes the private manifest last** recording canonical source/manual identity, worktree binding, private runtime identity, and every exact automatic command. A post-publication tracked or unknown Git state is terminal: Plumbline exactly compensates its worktree creation when safe, never changes the index, and publishes no manifest.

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

Commit `plumbline.config.json`, `.plumbline/core/`, `.plumbline/project/`,
`.plumbline/WORKFLOW.md`, and shared bridge files. Git private state is outside
the worktree. Do not commit `.claude/settings.local.json` or a locally wired
untracked `.gemini/settings.json`; their exact paths are in Git's local
`info/exclude`. `.plumbline/runs/` remains local evidence.

If an older release left `.plumbline/installed.json` tracked, upgrade preserves
it but never reads it as authority. Review/remove/untrack it as an ordinary owner
decision; the new private manifest does not need it. A valid untracked legacy
manifest may authenticate the first migration, then remains inert.

## Reviewing an upgrade before committing it

The shared surface of an upgrade is still an ordinary working-tree change:

```bash
plumb upgrade
git status
git diff .plumbline/core/
```

For a read-only preview of the same install/upgrade decision model, run `plumb
init --dry-run`. It reports the exact private root, runtime and manifest
dispositions (`create`, `update`, `unchanged`, `degraded`, or the specific
runtime repair), local-exclude actions, Claude local/shared preservation, Gemini
create/manual-refresh choice, and shared destinations without creating temp files or
changing mtimes. Review the shared diff after a real upgrade as usual; private
runtime/state and local excludes also change during apply, so the Git diff is
not the whole effect.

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
- Invalid Claude local/shared or Gemini JSON stops preflight before any mutation. Symlinked/dangling destinations or non-directory parents are likewise refused rather than followed.
- A core file you hand-edited reverts to the shipped text. This is expected — see the section above.

## Reading a release's changelog entry

Plumbline's own `CHANGELOG.md` states its own policy plainly: because `plumb upgrade` replaces the managed layer wholesale, every release notes exactly which managed rules changed. Before upgrading a project you depend on the exact wording of a rule for, read the entry for the version you're moving to and check whether it touches the file you care about.

## Version pinning

The managed rule set and the CLI's own behavior are both pre-1.0 and can change release to release — a `plumb upgrade` can rewrite the wording of a core rule you were relying on. If the exact text matters to your workflow (a rule your own tooling parses, a review checklist tied to specific wording), pin an exact version rather than always running the latest:

```bash
cd ~/src/plumbline && git checkout v0.1.0
```

Because the tool is installed from a clone, the pin is a git ref: check out the tag or commit you want and leave it there, and `plumb upgrade` will only ever write that version's rules. A project that pins it as a git `devDependency` can pin the same way (`git+https://github.com/NumanIbnMazid/plumbline.git#v0.1.0`).

The private per-worktree manifest and the `plumbline` field in
`plumbline.config.json` record which version last wrote the surface. Only the
private manifest records machine-specific runtime and command ownership.

## Why the exact package name matters here

Upgrading is always two separate steps, because moving the code and rewriting the governance surface are different acts:

1. **Move the code.** `git pull` in your clone, or `npm install` the newer git ref if you pinned it as a dependency.
2. **Refresh the surface.** `plumb upgrade` in each governed project.

Step 1 alone never touches `.plumbline/` or any bridge file — nothing runs automatically on install. That separation is deliberate: pulling a newer tool should not silently rewrite the rules a running project is being held to.

## Refreshing machine-specific executable identities

Every automatic command records a safely quoted canonical Node path, source
origin, private store/object/exec paths, entry module, and SHA-256 identity. A
zero-dependency `node -e` bootstrap verifies and copies the stable bytes into a
fresh unpredictable directory, then awaits `src/cli/main.mjs` there. The stable
object is never imported. This is true for clone + `npm link` and project
dependency installs alike. There is no mutable worktree target,
repository-relative alias, registry lookup, or PATH fallback.

- **Every teammate and machine must wire its own paths.** Run `plumb init` (or
  `plumb upgrade` for an existing installation) in each checkout.
- **Moving or upgrading Node or Plumbline requires a refresh.** Re-run `plumb
  init`/`plumb upgrade` after the Node executable moves or a different package
  version should own the commands. The old private object remains usable until then.
- **Broken authority fails closed.** Missing, changed, symlinked, non-regular,
  or unsafely representable inputs are refused before package import. Upgrade
  can quarantine and restore the exact private object; it never falls back
  to PATH.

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

Under "Installation," this compares the version in the validated private
manifest against the running CLI. Missing, invalid, or tracked-legacy state is
reported as its real disposition instead of being silently treated as a version.
The dashboard uses the same private-manifest source — see [dashboard](dashboard.md).

## Requirements

Node.js 20.11 or newer, same as everywhere else in Plumbline — see [getting started](getting-started.md).

## After upgrading

Two commands close the loop:

```bash
plumb check
plumb doctor
```

`plumb check` confirms the surface is intact and (if Claude is enabled) the
exact local `SessionStart` hook matches the valid private identity with no stale
authenticated shared hook. `plumb doctor` additionally reports the private
manifest/runtime and Gemini's local or tracked/degraded state.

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
