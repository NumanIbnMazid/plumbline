# Tool integration

This page covers what each supported tool reads, which ones get a real session hook versus only an entrypoint file, and how to wire `plumb context` manually into a tool Plumbline doesn't bridge automatically.

Everything Plumbline writes is a plain file, so any tool that can read a markdown file or a JSON settings file can be governed by it. "Integration" here means what `plumb init`/`plumb upgrade` write automatically, gated by the `tools` switches in `plumbline.config.json` — see [configuration](configuration.md).

## Summary

| Tool | Reads | Session hook | Config switch |
|---|---|---|---|
| Claude Code | `CLAUDE.md`, `.claude/settings.local.json` | yes — local `SessionStart` runs the digest | `tools.claude` (default `true`) |
| Gemini CLI | `AGENTS.md`, `.gemini/settings.json` | yes only when workspace settings are missing and untracked; every existing file is preserved | `tools.gemini` (default `false`) |
| Cursor | `.cursor/rules/plumbline.mdc`, `AGENTS.md` | no — an `alwaysApply` rule, not an executed hook | `tools.cursor` (default `true`) |
| Codex CLI | `AGENTS.md` | no | `tools.codex` exists in config (default `true`) but gates nothing — see below |
| Kimi | `AGENTS.md` | no | none — there is no `tools.kimi` switch |

## What the hook actually runs

`plumb init` publishes `bin/`, `src/`, `dash/`, and `package.json` into a private
content store. In Git this is `<git-common-dir>/plumbline/runtime/<sha256>/`; a
non-Git project uses `.plumbline/private/runtime/<sha256>/`. Each automatic
command pins the canonical Node path, source origin, private paths, entry
module, and SHA-256 identity. On POSIX, the stored command has this conceptual
shape (every labeled value is a placeholder, never a real user's path):

```
'/ABSOLUTE/PATH/TO/NODE' '-e' '<PINNED-LOADER>' '<ENCODED-BOOTSTRAP>' '<PRIVATE-STORE>' '<PRIVATE-RUNTIME>' '<SHA256>' '<PRIVATE-EXEC>' '<SOURCE-ORIGIN>' 'src/cli/main.mjs' 'context'
```

The bootstrap creates an unpredictable owner-only directory under private
`exec/`, reads and hashes the stable-object bytes in deterministic order while
copying those exact bytes there, imports and awaits only the fresh
`src/cli/main.mjs`, propagates its real exit code, and removes the fresh
directory. Missing/extra files, symlinks, non-regular entries, and digest drift
are rejected before module loading. The stable object is never imported, which
closes the hash/open race with a branch checkout. Windows uses corresponding
safely double-quoted arguments. There is no mutable-source target,
project-relative alias, `npx`, registry name, network lookup, or PATH fallback.

Exact ownership lives in a versioned, semantically validated per-worktree
manifest at `<git-common-dir>/plumbline/installs/<canonical-root-hash>/installed.json`
(or `.plumbline/private/installs/...` outside Git). It binds the canonical
worktree, source/manual identity, private layout, digest, entry module, and
reconstructed automatic commands. Partial, relocated, tampered, or incoherent
manifests grant no ownership. A valid untracked legacy manifest may authenticate
the first migration; a tracked legacy manifest is repository content and is
always inert. Fixed exact pre-manifest commands remain the only other authority.

These verified commands are intentionally machine-specific. Every teammate and
every machine must run `plumb init` (or `plumb upgrade`) locally. Re-run it after
moving or upgrading Node, moving the Plumbline clone/package, or changing which
installed package should own the hooks.

The bridge text shown to the *agent* says to run `plumb context`. The manual CLI
is a safely quoted canonical Node executable plus the originating package's
`bin/plumb.mjs`; it never points into private `runtime/` or ephemeral `exec/`.
That separation keeps `update --check` truthful for clone installations.

## What gets written, concretely

This is `AGENTS.md`'s managed block exactly as Plumbline writes it — the version read by Codex CLI, Kimi, and any other AGENTS.md-native tool:

```markdown
<!-- plumbline:begin — managed block, edits here are overwritten -->
## Governance (Plumbline)

Entry point for AI coding agents (Codex CLI, Cursor, Kimi, Gemini CLI, and any
tool that reads AGENTS.md). This block is a bridge: the rules live in the
files below. Read them from disk at the start of every session and after
every resume or compaction. Never act on a remembered version of a rule.

1. .plumbline/core/ — the managed rule surface. Read every file; they apply together.
2. .plumbline/project/ — this project's own rules (stack, domain, conventions).
3. .plumbline/WORKFLOW.md — how autonomous and long-running work is governed.
4. plumbline.config.json — current mode, watchdog state, budgets, gates. Read it; never edit it.

Print the current session digest at any time: plumb context

Non-negotiable regardless of task: no unauthorized bypassing of hooks,
branch protection, or permission checks; no secrets or private data in
git; report a check as passing only when its command ran here and
succeeded; escalate owner-gated decisions instead of guessing.
<!-- plumbline:end -->
```

`CLAUDE.md`'s block is identical except for one line — "Claude Code entry point." in place of the "Entry point for AI coding agents (…)" preamble — because the reading chain and the non-negotiables apply regardless of which tool is reading them. Everything outside the `<!-- plumbline:begin -->` / `<!-- plumbline:end -->` markers, in either file, is whatever you already had there.

Cursor's `.cursor/rules/plumbline.mdc` carries the same block again, wrapped in frontmatter that makes it apply automatically:

```markdown
---
description: Discover this project's canonical agent rules
alwaysApply: true
---

## Governance (Plumbline)

Cursor rule bridge. This block is a bridge: the rules live in the files below.
...
```

A missing and untracked `.claude/settings.local.json` gets one complete settings
document containing the verified command, optional guards, and recurring status
line. Its path is appended to Git's local `info/exclude` before publication.
Every existing local or shared Claude settings file is byte-preserved—valid or
malformed, tracked or untracked, current or stale—and the disposition reports
that a manual refresh is required.

```json
{
  "hooks": {
    "SessionStart": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "'/ABSOLUTE/PATH/TO/NODE' '-e' '<PINNED-LOADER>' '<ENCODED-BOOTSTRAP>' '<PRIVATE-STORE>' '<PRIVATE-RUNTIME>' '<SHA256>' '<PRIVATE-EXEC>' '<SOURCE-ORIGIN>' 'src/cli/main.mjs' 'context'"
          }
        ]
      }
    ]
  },
  "statusLine": {
    "type": "command",
    "command": "'/ABSOLUTE/PATH/TO/NODE' '-e' '<PINNED-LOADER>' '<ENCODED-BOOTSTRAP>' '<PRIVATE-STORE>' '<PRIVATE-RUNTIME>' '<SHA256>' '<PRIVATE-EXEC>' '<SOURCE-ORIGIN>' 'src/cli/main.mjs' 'status-line'",
    "refreshInterval": 5
  }
}
```

If a local settings file already exists, Plumbline leaves the entire file—not
just the `statusLine` slot—untouched. Exact commands written by older Plumbline
versions are reported as authenticated stale commands when the private manifest
can prove them, but they are never rewritten automatically.

If `.gemini/settings.json` is missing and untracked, it gets the `AGENTS.md`
context pointer and Gemini-specific JSON hook after its path is added to Git's
local exclude:

```json
{
  "context": { "fileName": ["AGENTS.md"] },
  "hooks": {
    "SessionStart": [
      {
        "hooks": [
          {
            "name": "plumbline-governance",
            "type": "command",
            "command": "'/ABSOLUTE/PATH/TO/NODE' '-e' '<PINNED-LOADER>' '<ENCODED-BOOTSTRAP>' '<PRIVATE-STORE>' '<PRIVATE-RUNTIME>' '<SHA256>' '<PRIVATE-EXEC>' '<SOURCE-ORIGIN>' 'src/cli/main.mjs' 'context' '--format' 'gemini-hook'",
            "timeout": 10000
          }
        ]
      }
    ]
  }
}
```

## Claude Code

`plumb init` (when `tools.claude` is true) writes `CLAUDE.md` and creates
`.claude/settings.local.json` only while it is missing. Invalid or unusual
existing local/shared JSON is preserved and reported for manual refresh.

This is a real, executed mechanism. `plumb check`, `plumb doctor`, and hook
reporting share one parsed predicate: the private manifest/runtime must validate,
local `hooks.SessionStart` must contain exactly the reconstructed command shape,
and no authenticated stale shared hook may remain. A matching marker in a
status line or guard cannot make a missing SessionStart look healthy.

## Tool telemetry

Plumbline can ingest tool-native events without asking an agent to narrate its
own behavior. The first automatic adapter is Claude Code `PostToolUse`, enabled
explicitly in `plumbline.config.json`:

```json
{
  "telemetry": { "claude": "on" }
}
```

On a fresh, missing `.claude/settings.local.json`, installation adds one exact
`PostToolUse` matcher and sends each event to the content-verified private
runtime over stdin. Existing settings are never rewritten. Enablement after a
settings file exists therefore requires a manual refresh; disabling the switch
makes a preserved old hook inert immediately and reports that manual removal is
still needed.

The adapter accepts Claude Code's native JSON fields but retains only:

- the source adapter name;
- a ten-hex-character SHA-256-derived session identity, never the session ID;
- the inert tool name;
- call count, timed-call count, and total duration;
- first and last timestamps.

It deliberately discards `tool_input`, `tool_response`, `transcript_path`,
`cwd`, `tool_use_id`, and every other native field. It writes no raw call log.
At most 256 session/tool aggregates are retained per run; later distinct keys
are represented by an explicitly unattributed overflow row and its count/timing
totals. The aggregate is mode `0600`. Input is capped at 8 MiB, individual
durations above 30 days are treated as untimed, writes are serialized by a
crash-recoverable per-run fence, and linked source or aggregate files fail
closed.

You can also import a captured native payload explicitly:

```bash
plumb event ingest --from post-tool-use.jsonl --format claude-post-tool-use
```

The source can be one JSON object, an array, or JSON Lines. This manual command
works regardless of the automatic hook switch. `plumb doctor` reports the
adapter's exact wiring state under **Tool telemetry**. The Observatory shows
tool-call totals and the slowest timed tool; missing data remains “not
recorded.” Cursor, Codex, Gemini, and Kimi currently report that no native
telemetry adapter is available rather than pretending agent-authored events
are equivalent.

Automatic capture attaches to the one active run and ignores unrelated parked
work. If more than one run is active, the hook exits successfully without
guessing and emits a one-line “telemetry skipped” diagnostic; use explicit
`--run <runId>` import when association matters. Disabling either
`tools.claude` or `telemetry.claude` makes a preserved hook inert. A damaged
verified runtime is still refused before import, but this optional high-frequency
hook exits quietly so one repairable snapshot does not produce an error after
every tool call.

## Gemini CLI

`plumb init` (when `tools.gemini` is true — default **false**) wires the nested
JSON-output hook only when `.gemini/settings.json` is missing and untracked. If
it already exists, Plumbline preserves every byte and reports automatic Gemini
injection as requiring manual refresh. Outside Git there is no tracking layer,
but the same creation-only filesystem boundary applies.

## Cursor

`plumb init` (when `tools.cursor` is true, the default) writes `.cursor/rules/plumbline.mdc` with `alwaysApply: true` in its frontmatter and the bridge text as its body. This is not a hook in the sense the other two tools have one — nothing runs `plumb context` automatically — but `alwaysApply: true` means Cursor includes this rule's content in context on every session without you having to reference it, which is a stronger guarantee than a passive file sitting in the repo. The rule body itself tells the agent to run `plumb context` for the live digest and to re-read the rule surface from disk on every resume or compaction, same as the other bridges — but acting on that instruction is up to the model, not enforced by Cursor.

`plumb doctor` reports this as "alwaysApply rule installed" or "rule missing" — it checks the file's presence, not its content.

## Codex CLI

Codex CLI reads `AGENTS.md` natively, which `plumb init` always writes (or merges into) regardless of any `tools.*` switch — the `AGENTS.md` bridge is written unconditionally, before the wiring logic even looks at the `tools` config. The `tools.codex` field exists in `plumbline.config.json` and is reported by `plumb doctor` (`codex: disabled in config` if you set it `false`), but setting it doesn't stop `AGENTS.md` from being written or from being read by Codex CLI — there is no separate Codex-specific file for it to gate. Treat `tools.codex` as a status label, not a real switch.

Codex CLI gets **no hook**. Nothing runs `plumb context` for it automatically.

## Kimi

Kimi also reads `AGENTS.md` natively, and there is no `tools.kimi` field at all — it isn't part of the config schema, so it can't be toggled, and `plumb doctor`'s per-tool wiring status never mentions it individually. It appears only in a fixed trailer line: `codex / kimi: read AGENTS.md natively, no extra wiring needed`.

Kimi gets **no hook** either.

## Being honest about entrypoint-only tools

For Codex CLI and Kimi, "governed" means exactly this: `AGENTS.md` exists, is current, and tells the model to read `.plumbline/core/`, `.plumbline/project/`, `.plumbline/WORKFLOW.md`, and `plumbline.config.json` from disk, and to run `plumb context` for the live digest. Nothing forces that to happen. There is no mechanism — no hook, no injected digest — comparable to what Claude Code and Gemini CLI get. Whether the rules actually reach a Codex CLI or Kimi session depends entirely on the model choosing to open `AGENTS.md` and follow what it says, the same as any other instruction file.

The workflow manual applies the same honesty to capability, not just to rules: a tool missing a mechanism degrades to a lower orchestration tier, never to silently skipping what it can't do — a tool that can't run the verification commands is expected to say so, not claim green. The same posture applies here: an entrypoint-only tool that never opens `AGENTS.md` has no external mechanism catching that, and nothing in this project claims otherwise.

## Wiring `plumb context` manually elsewhere

For any other tool — or for Codex CLI/Kimi if they later grow a hook mechanism of their own — the recipe is the one Claude Code's and Gemini CLI's built-in wiring already uses:

1. Confirm the tool reads `AGENTS.md` (or point it at `CLAUDE.md`, which carries the same bridge content) as project-level instructions.
2. If the tool supports a session-start, on-open, or pre-prompt hook that can
   run a shell command and feed its output into context, use the same verified
   private-runtime command. Run `plumb init --dry-run` on that machine to inspect
   the safely quoted command, then `plumb init` to materialize its private state. The
   conceptual POSIX shape is:

   ```bash
   '/ABSOLUTE/PATH/TO/NODE' '-e' '<PINNED-LOADER>' '<ENCODED-BOOTSTRAP>' '<PRIVATE-STORE>' '<PRIVATE-RUNTIME>' '<SHA256>' '<PRIVATE-EXEC>' '<SOURCE-ORIGIN>' 'src/cli/main.mjs' 'context'
   ```

   Do not replace it with a project alias, `npx`, or a PATH fallback: unattended
   commands need verified authority. Refresh it when Node or the installed
   Plumbline content identity changes.
3. If it doesn't support a hook, fall back to running `plumb context` yourself at the start of a session and pasting the digest in, or trust the `AGENTS.md` bridge's own pointer and accept that doing so depends on the model following it.

## Verifying wiring

```bash
plumb doctor    # per-tool wiring status, under "Tool wiring"
plumb check     # flags a missing Claude Code hook specifically, as a warning
```

See [getting started](getting-started.md#verifying-the-hook-fired) for a worked example of both.

## Slash commands

`plumb init` installs six workflow prompts — `plumb-run`, `plumb-resume`, `plumb-status`, `plumb-check`, `plumb-attention`, `plumb-done` — into whichever command directory each enabled tool reads:

| Tool | Path | Format |
|---|---|---|
| Claude Code | `.claude/commands/*.md` | markdown with frontmatter, `$ARGUMENTS` substitution |
| Cursor | `.cursor/commands/*.md` | same markdown |
| Codex CLI | `.codex/prompts/*.md` | same markdown |
| Gemini CLI | `.gemini/commands/*.toml` | converted: `description` plus a `prompt` block |
| any other tool | `.plumbline/commands/*.md` | always written |

The tool-neutral copy in `.plumbline/commands/` is the point of the design. Command support varies by tool and by version, and a feature that only worked in one tool would push everyone back to remembering CLI syntax. `AGENTS.md` names that directory, so an agent whose tool has no command system can still read the matching file and follow it.

They are **managed files**: `plumb upgrade` replaces them, exactly like `.plumbline/core/`. If you want a different prompt, add your own command alongside rather than editing these — an edit is silently reverted on the next upgrade.

A tool switched off in `plumbline.config.json` gets nothing written for it.

## Built-in agents

`plumb init` also installs the organizational model from `30-orchestration.md` as files, so a project has something to delegate to on day one rather than inventing a reviewer per repository.

One role is not a worker:

| Role | For | Spawnable |
|---|---|---|
| `orchestrator` | the accountable parent of a run: refines, plans, staffs, integrates, verifies, reports, checkpoints | **no** — see below |

The rest are workers:

| Role | For | Tools |
|---|---|---|
| `explorer` | answering "how does this work" and "where is this", with citations | read + web |
| `planner` | decomposing a goal into ordered units with an explicit out-of-scope list | read |
| `implementer` | building one unit — code plus its tests — and proving it against that unit's gate | read + Bash + Edit + Write |
| `reviewer` | reviewing a change it did not write — correctness, clarity, risk | read + Bash |
| `security-reviewer` | secrets, injection, unsafe defaults, dependency risk | read + Bash |
| `verifier` | running the real build, tests, and gates, and reporting what happened | read + Bash |
| `debugger` | reproducing, isolating, and root-causing a failure | read + Bash + Edit |

Every reviewing role has **no write tools**, and that is the design rather than an oversight: the one property that justifies an independent review is that the reviewer did not write the code, and a shipped default that could edit would quietly erase it. `implementer` and `debugger` write because writing is what they are for.

### Why the orchestrator is not spawnable

`orchestrator` is written **only** to `.plumbline/agents/`, never to a tool's subagent directory. That is structural, not tidiness.

Every tool's main session is already the accountable parent: subagents report back to it, and where teammates exist the lead is the main session and cannot be reassigned. Installing an orchestrator as a subagent would therefore put a *second* orchestrator underneath the first — depth three, two accountable parents, and a reporting chain that forks. `30-orchestration.md` forbids exactly that shape, so the file is kept out of the directories a tool reads for delegation targets, and a tool cannot offer it in the first place.

It is still shipped, because the role needed a definition. The session that read the owner's request adopts it.

Mark your own role the same way with `surface: neutral` in its frontmatter.

They install in each tool's own format — translated, not copied:

| Tool | Path | Format |
|---|---|---|
| Claude Code | `.claude/agents/*.md` | markdown with `name`/`description`/`tools` frontmatter |
| Gemini CLI | `.gemini/agents/*.md` | same markdown |
| Cursor | `.cursor/agents/*.md` | same markdown **plus `readonly`** — see below |
| Codex CLI | `.codex/agents/*.toml` | converted: `name`, `description`, `developer_instructions` |
| any other tool | `.plumbline/agents/*.md` | always written, and the only place neutral roles go |

The neutral copy carries the same weight it does for commands: `AGENTS.md` names the directory, so a tool with no subagent concept can be told to read `.plumbline/agents/reviewer.md` and adopt the role inline.

**Cursor has no `tools` field.** A Cursor subagent inherits every tool its parent has, and writes are restricted by `readonly: true` instead. Writing the canonical file there verbatim was a real hole rather than a cosmetic mismatch: Cursor ignored the allowlist, so every role documented as read-only could in fact edit the repository. The allowlist is now translated into the field Cursor actually enforces, and the test suite asserts the two agree.

Only fields that mean the same thing in every tool are written — `name`, `description`, `tools`. Model selection, skills, and MCP wiring are deliberately left out: they are not interchangeable, and some are silently dropped when a definition runs as a teammate rather than a subagent. A definition that means something different in each tool is worse than none.

Like commands, these are **managed files**. `plumb upgrade` replaces them, so a project-specific role belongs in your own agent directory beside them rather than edited into these.

### Using one

Where the tool has subagents, name the role:

```
Use the reviewer agent on the change I just made.
```

`orchestrator` is the exception: you do not invoke it, you are it. Read it when you want the operating loop, the hand-off table, or the briefing contract.

Where it does not, point at the file:

```
Read .plumbline/agents/reviewer.md, adopt that role, and review this diff.
```

The rules still apply to the delegate. A subagent loads the project's `CLAUDE.md`/`AGENTS.md` the same way a fresh session does — which is exactly why the rule surface lives on disk and not in a prompt. What it does **not** inherit is the conversation, so a delegation that omits the task's specifics gets a well-governed agent working on the wrong thing.


## Hook inventory

`VISION.md` §1 names enforcement as one of the four things Plumbline supplies.
These are the hooks each tool exposes, which Plumbline wires, and — where it
does not — why. An unused hook should be a decision, not an oversight.

| Hook | Tool | Wired | Why |
|---|---|---|---|
| `SessionStart` | Claude Code, Gemini | always | injects the digest, so no session begins unaware of the rules |
| `Stop` | Claude Code | with `guard: "on"` | refuses a turn that ends with completion claimed and no passing gate |
| `TaskCompleted` | Claude Code (agent teams) | with `guard: "on"` | a teammate marking its own task complete is the same contradiction; shares the `Stop` implementation |
| `TeammateIdle` | Claude Code (agent teams) | with `guard: "on"` | refuses idling while holding a claim, or having started a unit with nothing written down |
| `PreCompact` | Claude Code | **not yet** | re-injecting after compaction is #39 |
| `PostToolUse` | Claude Code | with `telemetry.claude: "on"` on a fresh local settings file | aggregates native per-tool counts and timings without retaining raw calls, tool content, or transcripts |
| `SessionEnd` | Claude Code | **not yet** | recording a session's end so a disappearance is distinguishable from a crash |
| — | Cursor, Codex, Kimi | n/a | no hook system; these degrade to the entrypoint files and manual `plumb context` |

Every guard hook obeys the same two rules: it reads files and never runs gates,
so it is fast enough to fire constantly; and it blocks only on a contradiction
the run itself recorded, never on taste. All of them are behind the single
`guard` switch, which is **off by default** — a hook that can refuse to finish
is not something to turn on in someone's project uninvited — and switching it
off removes them rather than leaving them installed and inert.
