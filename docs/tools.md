# Tool integration

This page covers what each supported tool reads, which ones get a real session hook versus only an entrypoint file, and how to wire `plumb context` manually into a tool Plumbline doesn't bridge automatically.

Everything Plumbline writes is a plain file, so any tool that can read a
markdown file or a JSON settings file can be governed by it. "Integration"
here means what `plumb init` or `plumb upgrade` writes automatically. The
tool-specific files are gated by `tools` switches in `plumbline.config.json`;
the neutral `AGENTS.md`, `.agents/skills/`, and `.plumbline/agents/`
bridges remain portable defaults. See [configuration](configuration.md).

## Summary

| Tool | Reads | Session hook | Config switch |
|---|---|---|---|
| Claude Code | `CLAUDE.md`, `.claude/settings.local.json` | yes — local `SessionStart` runs the digest | `tools.claude` (default `true`) |
| Gemini CLI | `AGENTS.md`, `.gemini/settings.json` | yes only when workspace settings are missing and untracked; every existing file is preserved | `tools.gemini` (default `false`) |
| Cursor | `.cursor/rules/plumbline.mdc`, `AGENTS.md`, `.agents/skills/`, `.cursor/agents/` | yes: `sessionStart` in `.cursor/hooks.json`, plus the `alwaysApply` rule | `tools.cursor` (default `true`) |
| Codex CLI | `AGENTS.md`, `.agents/skills/`, `.codex/agents/` | yes: `SessionStart` in `.codex/hooks.json`, after you trust it once with `/hooks` | `tools.codex` controls the Codex hook and agents; `AGENTS.md` is always written |
| Kimi | `AGENTS.md` | no | none — there is no `tools.kimi` switch |

## What the hook actually runs

Every command Plumbline writes into a tool's settings is one plain, readable
line: the node binary that installed it, the absolute path to the package's
`bin/plumb.mjs`, and the subcommand. On POSIX (placeholders, never a real
user's path):

```
'/ABSOLUTE/PATH/TO/NODE' '/ABSOLUTE/PATH/TO/plumbline/bin/plumb.mjs' 'context'
```

An owner can audit that in a settings diff at a glance, which is the point.
(Earlier releases routed every hook through a base64 eval bootstrap that
re-hashed the whole package on each invocation — every five seconds via the
status line. It defended against a tampered checkout at the cost of being
unreviewable and generating its own defect class, and it is retired: a
leftover command from that era is reported as needing replacement, and
`plumb wire` replaces it.)

Ownership lives in a per-worktree manifest at
`<git-common-dir>/plumbline/installs/<canonical-root-hash>/installed.json`
(or `.plumbline/private/installs/...` outside Git). It records the source
identity — which node, which checkout — and the exact command strings written.
Health is byte equality against those strings: a command that is not
byte-equal to the recorded one is foreign and is reported truthfully, never
adopted. Partial, relocated, or tampered manifests grant no ownership; a
schema-2 (eval-bootstrap era) manifest is reported as stale with the exact
repair.

These commands are machine-specific by construction (they embed absolute
paths). Every teammate and every machine runs `plumb init` (or `plumb wire`
for settings that already exist) locally, and again after moving or upgrading
Node or moving the Plumbline checkout.

## What gets written, concretely

`AGENTS.md` gets a managed bridge with the current shape below. The installed
file is the authority because managed wording may change with an upgrade. Codex
CLI, Kimi, and any other AGENTS.md-native tool read this bridge.

````markdown
<!-- plumbline:begin — managed block, edits here are overwritten -->
## Governance (Plumbline)

Entry point for AI coding agents (Codex CLI, Cursor, Kimi, Gemini CLI, and any tool that reads AGENTS.md). This block is a bridge: the rules live in the files below.
Read them from disk at the start of every session and after every resume or
compaction. Never act on a remembered version of a rule.

1. `.plumbline/core/00-golden-rules.md` — one page; binds every turn. Read it now.
2. `.plumbline/project/` — this project's own rules. Read every file now.
3. `.plumbline/WORKFLOW.md` — the index. It maps every other core file to the
   moment you must open it (read-on-touch); each file opens with a one-line
   obligation header, and the injected digest carries those lines.
4. `plumbline.config.json` — current mode, watchdog state, budgets, gates. Read it; never edit it.

Print the current session digest at any time:

```bash
plumb context
```

The workflow lives in `.agents/skills/plumb-*/SKILL.md`. If this tool has
skills they are already installed for it; if not, read the matching file
and follow it. `plumb-run` starts governed work, `plumb-resume` continues an
unfinished run, `plumb-check` verifies, `plumb-attention` escalates,
`plumb-done` closes a run out, `plumb-status` reports.

Specialised roles live in `.plumbline/agents/`. If this tool supports
subagents they are already installed for it; if not, read the role file and
adopt it. `orchestrator` is the role *this* session holds — it is the
accountable parent of a run and is never spawned as a worker. The rest are
workers: explorer, planner, implementer, reviewer, security-reviewer,
verifier, debugger. The reviewer must never review its own work.

Non-negotiable regardless of task: no unauthorized bypassing of hooks,
branch protection, or permission checks; no secrets or private data in
git; report a check as passing only when its command ran here and
succeeded; escalate owner-gated decisions instead of guessing.
<!-- plumbline:end -->
````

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
            "command": "'/ABSOLUTE/PATH/TO/NODE' '/ABSOLUTE/PATH/TO/plumbline/bin/plumb.mjs' 'context'"
          }
        ]
      }
    ]
  },
  "statusLine": {
    "type": "command",
    "command": "'/ABSOLUTE/PATH/TO/NODE' '/ABSOLUTE/PATH/TO/plumbline/bin/plumb.mjs' 'status-line'",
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
            "command": "'/ABSOLUTE/PATH/TO/NODE' '/ABSOLUTE/PATH/TO/plumbline/bin/plumb.mjs' 'context' '--format' 'gemini-hook'",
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
reporting share one parsed predicate: the private manifest must validate, and
local `hooks.SessionStart` must contain exactly the recorded plain command —
byte for byte. Nothing weaker counts as Plumbline's own wiring, so a copied or
similar-looking command cannot make a missing SessionStart look healthy.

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
`tools.claude` or `telemetry.claude` makes a preserved hook inert. The hook
runs with `--best-effort`, so a repairable installation problem exits quietly
rather than producing an error after every tool call.

## Gemini CLI

`plumb init` (when `tools.gemini` is true — default **false**) wires the nested
JSON-output hook only when `.gemini/settings.json` is missing and untracked. If
it already exists, Plumbline preserves every byte and reports automatic Gemini
injection as requiring manual refresh. Outside Git there is no tracking layer,
but the same creation-only filesystem boundary applies.

## Cursor

`plumb init` (when `tools.cursor` is true, the default) writes `.cursor/rules/plumbline.mdc` with `alwaysApply: true`, so Cursor includes the bridge text in every session. When `.cursor/hooks.json` is missing and untracked it also wires a `sessionStart` hook that supplies the live digest. An existing file is left alone; `plumb wire` shows the change and asks first.

With the guard on, Cursor's `stop` hook works differently from the others. Cursor can't block a stop, so the guard answers with a `followup_message`, which Cursor submits as the next turn. It does this at most three times in one conversation, so it can't loop.

`plumb doctor` reports the state of both.

## Codex CLI

Codex CLI reads `AGENTS.md` natively. `plumb init` always writes or merges that
neutral bridge before it reads any `tools.*` switch. The `tools.codex` field
controls the hook in `.codex/hooks.json` and the worker definitions under
`.codex/agents/`. Turning it off does not remove `AGENTS.md` or prevent Codex
from reading that shared entrypoint.

Codex runs a project hook only after you trust it. Open `/hooks` in Codex once
after `plumb init`, and again whenever the command changes: Codex ties the trust
to the exact command, so an updated hook is skipped until you approve it.

## Kimi

Kimi also reads `AGENTS.md` natively, and there is no `tools.kimi` field at all — it isn't part of the config schema, so it can't be toggled, and `plumb doctor`'s per-tool wiring status never mentions it individually. It is covered by the trailer line `any other tool: reads AGENTS.md as the portable entry file; no adapter, no enforcement`.

Kimi gets **no hook** either.

## Being honest about entrypoint-only tools

For Kimi, and for Codex until its hook is trusted, "governed" means exactly this: `AGENTS.md` exists, is current, and tells the model to read `.plumbline/core/`, `.plumbline/project/`, `.plumbline/WORKFLOW.md`, and `plumbline.config.json` from disk, and to run `plumb context` for the live digest. Nothing forces that to happen. There is no mechanism — no hook, no injected digest — comparable to what the hooked tools get. Whether the rules actually reach such a session depends entirely on the model choosing to open `AGENTS.md` and follow what it says, the same as any other instruction file.

The workflow manual applies the same honesty to capability, not just to rules: a tool missing a mechanism degrades to a lower orchestration tier, never to silently skipping what it can't do — a tool that can't run the verification commands is expected to say so, not claim green. The same posture applies here: an entrypoint-only tool that never opens `AGENTS.md` has no external mechanism catching that, and nothing in this project claims otherwise.

## Wiring `plumb context` manually elsewhere

For any other tool, the recipe is the one the built-in wiring already uses:

1. Confirm the tool reads `AGENTS.md` as project-level instructions.
2. If the tool supports a session-start, on-open, or pre-prompt hook that can
   run a shell command and feed its output into context, use the same plain
   command Plumbline writes for Claude and Gemini. Run `plumb init --dry-run`
   on that machine to see the exact quoted string. The POSIX shape is:

   ```bash
   '/ABSOLUTE/PATH/TO/NODE' '/ABSOLUTE/PATH/TO/plumbline/bin/plumb.mjs' 'context'
   ```

   Do not replace it with a project alias, `npx`, or a PATH fallback — an
   unattended command must not depend on what happens to be resolvable at
   invocation time. Re-run `plumb init` (or `plumb wire`) when Node or the
   Plumbline checkout moves.
3. If it doesn't support a hook, fall back to running `plumb context` yourself at the start of a session and pasting the digest in, or trust the `AGENTS.md` bridge's own pointer and accept that doing so depends on the model following it.

## Verifying wiring

```bash
plumb doctor    # per-tool wiring status, under "Tool wiring"
plumb check     # flags a missing Claude Code hook specifically, as a warning
```

See [getting started](getting-started.md#verifying-the-hook-fired) for a worked example of both.

## Workflow skills

`plumb init` installs six workflow skills: `plumb-run`, `plumb-resume`, `plumb-status`, `plumb-check`, `plumb-attention`, and `plumb-done`.

| Tool | Path |
|---|---|
| Codex, Cursor, Gemini CLI, Antigravity, any other tool | `.agents/skills/<name>/SKILL.md` |
| Claude Code | `.claude/skills/<name>/SKILL.md`, the same text |

If one of the two folders is a link, only the other copy is written. `AGENTS.md` names the shared directory, so an agent whose tool has no skills can still read the matching file and follow it.

They are **managed files**: `plumb upgrade` replaces them, exactly like `.plumbline/core/`. If you want a different workflow, add your own skill alongside rather than editing these. Your own skills in `.plumbline/skills/<name>/` are copied to the same two places.

Plumbline lists the files it wrote in `.plumbline/copies.json`, each with a hash. A skill or role file of yours with the same name stays, and the output says so. So does a role, or a copy of your own skill, that you edited after Plumbline wrote it: delete it and run `plumb upgrade` to get the Plumbline copy back. The six workflow skills above are always restored. Commit `copies.json` with the rest of `.plumbline/`.

Versions before this one wrote `.plumbline/commands/`, `.claude/commands/`, `.cursor/commands/`, `.codex/prompts/`, and `.gemini/commands/`. `plumb upgrade` removes those files when their content is exactly what Plumbline shipped. A file you changed is kept and named in the output.

## Agent model: current files and planned catalog

Plumbline does not run a second worker system. The current product installs
portable role files and translates supported fields into each tool's project
format. The host still creates the model session, applies permissions, runs the
worker, and renders its activity.

D13 and issue [#116](https://github.com/NumanIbnMazid/plumbline/issues/116)
define the complete native-first catalog:

| Catalog class | Canonical definition | Lifetime |
|---|---|---|
| host-available | discovered read-only from the current host | whatever scope the host reports: vendor, user, organization, plugin, project, or session |
| Plumbline built-in | managed role under `.plumbline/agents/` | replaced by Plumbline upgrades |
| owner-authored | project role under `.plumbline/agents/` | persistent and never overwritten by Plumbline |
| run-scoped | temporary definition under `<run>/agents/` | one run unless the owner explicitly promotes it |

Definition origin is separate from execution. For example, a user-owned agent
that Codex exposes remains user-owned and Codex-executed. The same distinction
applies to the surface that shows it: desktop, CLI, web, cloud, and IDE may have
different native capabilities even when the host name is the same.

A reusable role definition describes selection, default capabilities, limits,
artifact, verification, handoff, authority, lifetime, and host mappings. The
orchestrator creates a separate invocation envelope for one assignment. That
envelope records its parent, run, unit, inputs, file ownership, execution host
and surface, resolved permissions and limits, output, evidence, result, and
stop reason. Run details do not belong in the reusable definition.

The complete discovery, normalization, matching, run-scoped rendering,
promotion, and safe retirement lifecycle is delivery work in #116. The current
implementation details below describe only what the installer and adapters do
today. Project #9 remains the source of delivery status.

Issue [#117](https://github.com/NumanIbnMazid/plumbline/issues/117) owns the
item-level `⚖ Plumbline` provenance signature. A host may receive the signature
only through a verified display-only field. It never goes into a prompt, agent
description, tool schema, or native payload. If no safe annotation field
exists, the nearest Plumbline boundary and dashboard item carry one signature.

## Built-in role files today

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

The "What the product is" section in `VISION.md` names thin native integration
as one of Plumbline's four parts. D17 requires each supported host surface to
use verified native hooks where they fit and to report missing capability
honestly. This inventory records the hooks each tool exposes, which ones
Plumbline wires today, and why the rest remain unused.

| Hook | Tool | Wired | Why |
|---|---|---|---|
| `SessionStart` | Claude Code, Gemini | created only when the machine-local settings file is missing and safe to publish | injects the digest on fresh wiring; every existing settings file is preserved and may require manual refresh |
| `Stop` | Claude Code | with `guard: "on"` | refuses a turn that ends with completion claimed and no passing gate |
| `TaskCompleted` | Claude Code (agent teams) | with `guard: "on"` | a teammate marking its own task complete is the same contradiction; shares the `Stop` implementation |
| `TeammateIdle` | Claude Code (agent teams) | with `guard: "on"` | refuses idling while holding a claim, or having started a unit with nothing written down |
| `PreCompact` | Claude Code | not needed | Claude Code's `SessionStart` fires with a `compact` matcher, and Plumbline's matcher-less hook covers it — the digest re-arrives after compaction with no extra wiring (#39) |
| `PostToolUse` | Claude Code | with `telemetry.claude: "on"` on a fresh local settings file | aggregates native per-tool counts and timings without retaining raw calls, tool content, or transcripts |
| `SessionEnd` | Claude Code | **not yet** | recording a session's end so a disappearance is distinguishable from a crash |
| lifecycle hooks | Codex CLI, Cursor | **not yet** | both tools now ship real hook systems (Codex `hooks.json`/`[hooks]` with PreToolUse/Stop and more; Cursor `.cursor/hooks.json`, GA including cloud agents). Wiring Plumbline's digest and guard into them is tracked follow-up work; until then they read the entrypoint files |
| — | Kimi | n/a | no hook system; degrades to the entrypoint files and manual `plumb context` |

Every guard hook obeys the same two rules: it reads files and never runs gates,
so it is fast enough to fire constantly; and it blocks only on a contradiction
the run itself recorded, never on taste. All of them are behind the single
`guard` switch, which is **off by default**. Fresh settings omit guard hooks
while it is off. Existing settings remain byte-preserved when the switch
changes; an authenticated retained command becomes inert and doctor reports
that manual removal is required.
