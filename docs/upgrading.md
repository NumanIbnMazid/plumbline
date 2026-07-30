# Upgrading

This page covers how `plumb upgrade` works, the guarantee it makes about your project layer and config, how it handles a rule your version no longer ships, what to do if you hand-edited a managed file, and advice on pinning a version.

## Running it

```bash
npx @numanibnmazid/plumbline upgrade
```

This refuses to run if `plumbline.config.json` doesn't exist yet (`nothing to upgrade here — run "plumb init" first`) — upgrade repairs an existing install, it doesn't create one.

## What it does

1. Reads `.plumbline/installed.json` to know which version is currently installed (falls back to `"unknown"` if there's no manifest yet).
2. Reads `plumbline.config.json` as it currently stands.
3. **Replaces `.plumbline/core/`.** Every template file this CLI version ships is compared, byte for byte, against what's on disk, and rewritten only if it actually differs — `added` for a file that wasn't there, `updated` for one whose content changed. `WORKFLOW.md` is always rewritten to the shipped version. Any file already in `.plumbline/core/` that this version no longer ships is left in place but reported `retired (delete it)`.
4. **Adds to `.plumbline/project/`, never overwrites it.** Any starter file this version ships that isn't already present gets created; every existing file — starter or your own — is left untouched.
5. **Rewires tool entrypoints** the same way `plumb init` does: `AGENTS.md`, and, per the `tools.*` switches, `CLAUDE.md` plus the Claude Code hook, the Cursor rule file, and the Gemini settings — so a bridge-text change between releases reaches an already-installed project. Already-correct wiring reports `unchanged`.
6. Writes a fresh `.plumbline/installed.json` recording the new version, timestamp, current rule lists, and tool config.

```
$ npx @numanibnmazid/plumbline upgrade
Plumbline 0.1.0 -> 0.2.0

  updated              .plumbline/core/40-budget.md
  retired (delete it)  .plumbline/core/95-old-rule.md

Your .plumbline/project/ rules and plumbline.config.json were not touched.
Run "plumb check" to confirm the surface is intact.
```

If nothing changed, it prints `already current; nothing changed` instead of a change list.

## The guarantee

`.plumbline/project/` and `plumbline.config.json` are never modified or deleted by `plumb upgrade`. The only thing that can happen to the project layer is a new starter file appearing, if a later release ships one you don't have yet. This is the entire reason the two layers live in separate directories: it's what lets upgrade run without reading a diff first. Run `plumb check` afterward to confirm the surface is intact — see [rules](rules.md) for the two-layer model this depends on.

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

## Checking whether an upgrade is available

```bash
plumb doctor
```

Under "Installation," this compares the version recorded in `.plumbline/installed.json` against the CLI you're currently running and either reports `installed layer matches this CLI (X)` or `installed layer is X, CLI is Y — run "plumb upgrade"`. The dashboard shows the same comparison as `version.upgradeAvailable` in `GET /api/state` — see [dashboard](dashboard.md).

## Version pinning

The managed rule set and the CLI's own behavior are both pre-1.0 and can change release to release — a `plumb upgrade` can rewrite the wording of a core rule you were relying on. If the exact text matters to your workflow (a rule your own tooling parses, a review checklist tied to specific wording), pin an exact version rather than always running the latest:

```bash
npx @numanibnmazid/plumbline@0.1.0 init
```

or add `plumbline` as a pinned `devDependency` in `package.json` instead of always invoking through a bare `npx @numanibnmazid/plumbline`, which resolves to whatever is currently published. `.plumbline/installed.json` and the `plumbline` field in `plumbline.config.json` both record which version last wrote the surface, so a later drift between "what's installed" and "what the CLI would install now" stays visible instead of silent.

## Requirements

Node.js 20.11 or newer, same as everywhere else in Plumbline — see [getting started](getting-started.md).
