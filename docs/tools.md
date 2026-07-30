# Tool integration

This page covers what each supported tool reads, which ones get a real session hook versus only an entrypoint file, and how to wire `plumb context` manually into a tool Plumbline doesn't bridge automatically.

Everything Plumbline writes is a plain file, so any tool that can read a markdown file or a JSON settings file can be governed by it. "Integration" here means what `plumb init`/`plumb upgrade` write automatically, gated by the `tools` switches in `plumbline.config.json` — see [configuration](configuration.md).

## Summary

| Tool | Reads | Session hook | Config switch |
|---|---|---|---|
| Claude Code | `CLAUDE.md`, `.claude/settings.json` | yes — `SessionStart` runs `npx @numanibnmazid/plumbline context` | `tools.claude` (default `true`) |
| Gemini CLI | `AGENTS.md` (via `.gemini/settings.json` context config), `.gemini/settings.json` | yes — `SessionStart` runs `npx @numanibnmazid/plumbline context` | `tools.gemini` (default `false`) |
| Cursor | `.cursor/rules/plumbline.mdc`, `AGENTS.md` | no — an `alwaysApply` rule, not an executed hook | `tools.cursor` (default `true`) |
| Codex CLI | `AGENTS.md` | no | `tools.codex` exists in config (default `true`) but gates nothing — see below |
| Kimi | `AGENTS.md` | no | none — there is no `tools.kimi` switch |

## Claude Code

`plumb init` (when `tools.claude` is true) writes two things:

- `CLAUDE.md` — the bridge block, inserted or updated between `<!-- plumbline:begin -->` / `<!-- plumbline:end -->` markers, leaving any of your own content in the file untouched.
- `.claude/settings.json` — a `SessionStart` hook entry running `npx @numanibnmazid/plumbline context`, added only if one isn't already there. If the file exists but isn't valid JSON, `plumb init` refuses to touch it rather than guess.

This is a real, executed mechanism: the hook fires at session start, on resume, and after compaction, and its output — the session digest — is injected directly into context. `plumb check` verifies it specifically: a Claude Code hook that isn't wired is reported as a warning with `plumb init` as the fix, and `plumb doctor` reports `CLAUDE.md bridged` and `SessionStart hook wired` (or not) as two separate facts.

## Gemini CLI

`plumb init` (when `tools.gemini` is true — it defaults to **false**, so this needs an explicit opt-in) writes `.gemini/settings.json` with two changes: `context.fileName` gets `AGENTS.md` added to whatever list was already there, and a `SessionStart` hook entry is added — the same mechanism as Claude Code's, running `npx @numanibnmazid/plumbline context`. Gemini CLI gets a real, executed hook too, not just a pointer file: the two tools are wired identically in kind, just through different settings files.

## Cursor

`plumb init` (when `tools.cursor` is true, the default) writes `.cursor/rules/plumbline.mdc` with `alwaysApply: true` in its frontmatter and the bridge text as its body. This is not a hook in the sense the other two tools have one — nothing runs `plumb context` automatically — but `alwaysApply: true` means Cursor includes this rule's content in context on every session without you having to reference it, which is a stronger guarantee than a passive file sitting in the repo. The rule body itself tells the agent to run `npx @numanibnmazid/plumbline context` for the live digest and to re-read the rule surface from disk on every resume or compaction, same as the other bridges — but acting on that instruction is up to the model, not enforced by Cursor.

`plumb doctor` reports this as "alwaysApply rule installed" or "rule missing" — it checks the file's presence, not its content.

## Codex CLI

Codex CLI reads `AGENTS.md` natively, which `plumb init` always writes (or merges into) regardless of any `tools.*` switch — the `AGENTS.md` bridge is written unconditionally, before the wiring logic even looks at the `tools` config. The `tools.codex` field exists in `plumbline.config.json` and is reported by `plumb doctor` (`codex: disabled in config` if you set it `false`), but setting it doesn't stop `AGENTS.md` from being written or from being read by Codex CLI — there is no separate Codex-specific file for it to gate. Treat `tools.codex` as a status label, not a real switch.

Codex CLI gets **no hook**. Nothing runs `plumb context` for it automatically.

## Kimi

Kimi also reads `AGENTS.md` natively, and there is no `tools.kimi` field at all — it isn't part of the config schema, so it can't be toggled, and `plumb doctor`'s per-tool wiring status never mentions it individually. It appears only in a fixed trailer line: `codex / kimi: read AGENTS.md natively, no extra wiring needed`.

Kimi gets **no hook** either.

## Being honest about entrypoint-only tools

For Codex CLI and Kimi, "governed" means exactly this: `AGENTS.md` exists, is current, and tells the model to read `.plumbline/core/`, `.plumbline/project/`, `.plumbline/WORKFLOW.md`, and `plumbline.config.json` from disk, and to run `npx @numanibnmazid/plumbline context` for the live digest. Nothing forces that to happen. There is no mechanism — no hook, no injected digest — comparable to what Claude Code and Gemini CLI get. Whether the rules actually reach a Codex CLI or Kimi session depends entirely on the model choosing to open `AGENTS.md` and follow what it says, the same as any other instruction file.

The workflow manual applies the same honesty to capability, not just to rules: a tool missing a mechanism degrades to a lower orchestration tier, never to silently skipping what it can't do — a tool that can't run the verification commands is expected to say so, not claim green. The same posture applies here: an entrypoint-only tool that never opens `AGENTS.md` has no external mechanism catching that, and nothing in this project claims otherwise.

## Wiring `plumb context` manually elsewhere

For any other tool — or for Codex CLI/Kimi if they later grow a hook mechanism of their own — the recipe is the one Claude Code's and Gemini CLI's built-in wiring already uses:

1. Confirm the tool reads `AGENTS.md` (or point it at `CLAUDE.md`, which carries the same bridge content) as project-level instructions.
2. If the tool supports a session-start, on-open, or pre-prompt hook that can run a shell command and feed its output into context, point it at:

   ```bash
   npx @numanibnmazid/plumbline context
   ```

   This is the exact command both built-in hooks call — there's nothing tool-specific about it.
3. If it doesn't support a hook, fall back to running `npx @numanibnmazid/plumbline context` yourself at the start of a session and pasting the digest in, or trust the `AGENTS.md` bridge's own pointer and accept that doing so depends on the model following it.

## Verifying wiring

```bash
plumb doctor    # per-tool wiring status, under "Tool wiring"
plumb check     # flags a missing Claude Code hook specifically, as a warning
```

See [getting started](getting-started.md#verifying-the-hook-fired) for a worked example of both.
