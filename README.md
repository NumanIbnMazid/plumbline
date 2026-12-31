# Plumbline

**Governance for autonomous AI coding agents. True by construction.**

> A plumb line does not remember which way is down. It measures, every time you
> hang it. Agents should read their rules the same way.

Plumbline installs a two-layer rule surface into any repository and exposes it
through each tool's project instruction files. A verified session hook injects
the live digest where the host and local settings allow it. Entrypoint-only
tools read the same chain from `AGENTS.md` and can run `plumb context`
explicitly. Long unattended runs get checkpoints, budgets, and auto-resume so
they can survive a night without you.

It works with the tools you already use — Claude Code, Cursor, Codex CLI, Kimi,
Gemini CLI — because everything it writes is plain files any of them can read.
No required daemon, database, cloud, or runtime dependency.

## Install

Clone it once, then point it at any project:

```bash
git clone https://github.com/NumanIbnMazid/plumbline.git ~/src/plumbline
cd ~/src/plumbline && npm install && npm link
```

`npm install` pulls nothing — there are no dependencies — and `npm link` puts
`plumb` on your PATH. Then, from the repository you want governed:

```bash
plumb init
```

That's the whole integration. It works on a fresh repository and on a
twelve-year-old one: existing `AGENTS.md` and `CLAUDE.md` are changed only
between Plumbline's markers, while every existing Claude or Gemini settings
file is byte-preserved. Automatic settings are published only when their path
is missing.

```bash
plumb check     # is this project actually governed?
plumb dash      # open the dashboard
```

Prefer not to link? Call it by path — `node ~/src/plumbline/bin/plumb.mjs init`.
Every hook `init` wires is one plain line: the node binary, the absolute path
to the package's `bin/plumb.mjs`, and the subcommand — readable in a settings
diff, with no project-relative alias, registry lookup, `npx`, or `PATH`
fallback. The ownership manifest lives beneath Git's common metadata directory
(`.plumbline/private/` outside Git). The command is
machine-specific in either case: every teammate runs `plumb init`, and refreshes
it after moving or upgrading Node or the package. Interactive commands remain a
direct canonical Node + source-script invocation, separate from automatic
execution and truthful about the originating installation.

## What you get

```
plumbline.config.json      the switches — yours alone
.plumbline/
  core/                    managed rules: universal agent governance
  project/                 your rules: stack, domain, conventions
  WORKFLOW.md              how autonomous work is governed here
  runs/                    one directory per run: checkpoint, journal, ledger
  private/                 ownership-manifest fallback outside Git only
AGENTS.md  CLAUDE.md  .cursor/rules/                    (shared bridges)
.claude/settings.local.json                              (local Claude wiring)
```

In Git repositories the per-worktree ownership manifest lives
under `<git-common-dir>/plumbline/`, outside the branch-controlled worktree.
Gemini is wired only when its untracked workspace settings path is missing.
Claude follows the same creation-only boundary for
`.claude/settings.local.json`. Any existing file—tracked, untracked, valid, or
malformed—is preserved and reported as requiring a manual refresh. Git probe
errors also fail closed instead of selecting a branch-controlled fallback.

### Two layers that never collide

| | `.plumbline/core/` | `.plumbline/project/` |
|---|---|---|
| Owned by | Plumbline | **you** |
| Content | universal governance | your stack, domain, conventions |
| On `plumb upgrade` | replaced | **untouched** |

This is the part most harnesses get wrong. Mixing vendor policy with project
policy means the first upgrade forces you to choose between staying stale and
losing your own rules. Here, upgrading is safe by construction — and `plumb
check` tells you if someone hand-edited a managed file.

### Rules that are actually read

The managed layer covers golden rules, work process and capability discovery,
prompt refinement, orchestration and the organizational delegation model,
budget and model routing, runs and resume, the owner-attention protocol,
verification, security and privacy, and a failure playbook.

They reach the agent by **mechanism, not politeness**: `plumb context` prints a
compact session digest, and `plumb init` wires it into a `SessionStart` hook so
it fires on startup, on resume, and after compaction — the three moments when
remembered rules go stale.

```
PLUMBLINE GOVERNANCE — project: acme-api | mode: agentic | watchdog: on

Agentic mode is ACTIVE and governs this entire session. Read
.plumbline/WORKFLOW.md now, before non-trivial work.

MANDATORY, EVERY SESSION (read from disk, never from memory):
  - Core rules (managed, do not edit): .plumbline/core/
  …
UNFINISHED RUNS — resume from the checkpoint, do not restart:
  - 20260730-export-fix (parked, 3 done / 4 left) Keep speaker labels
      [A1] AWAITING OWNER: Ship DOCX first, or SRT?
```

## Long runs that survive the night

```bash
plumb run new export-fix --goal "Exports keep their labels" --ticket ACME-412
plumb watch 20260730-export-fix -- codex exec
```

`plumb run new` creates a run directory whose `checkpoint.md` a stranger could
resume from. `plumb watch` supervises the agent from outside: when the tool
refuses with a usage limit, it parses the reset time, waits past it with jitter,
and relaunches with a cold-start prompt that re-reads the rules and the
checkpoint.

It keeps going while there is scope left. Across a long run a usage limit is
normal operation, not a fault, so limit waits are unbounded — while genuine
faults back off, and stop after five in a row. The run ends when the work is
done, when an **A2** says continuing is unsafe, or when a ceiling is reached:
time, iterations, cost, or the `maxDays` horizon. Each of those stops says which
one it was and what it would take to continue.

To survive a terminal close or a reboot, hand it to the platform:

```bash
plumb service install 20260730-export-fix -- codex exec
```

That registers the supervisor with launchd or systemd. It is always an explicit
command — installing a background service changes your machine, so it is your
call, not `init`'s.

It also **refuses permission-bypass flags and shell wrappers**. An unattended
run at 3am is precisely when a scoped permission policy matters most.

When budget reaches the wind-down threshold (default 80%), the run stops
spawning work, finishes or checkpoints what is in flight, and notes it. Hitting
100% then costs you one unit of uncommitted progress instead of a night.

## When it needs you

Three levels, and the run behaves differently for each: **A0** is a note and work
continues; **A1** parks one thread and keeps every independent thread moving;
**A2** checkpoints and stops. Every escalation states the decision as a question
and carries a recommendation — an escalation without one just moves your work
onto the owner.

## One-page run summaries

```bash
plumb summary 20260730-export-fix
plumb summary 20260730-export-fix --since "2026-07-30 23:00:00"
plumb summary 20260730-export-fix --json
```

The summary starts with the outcome, then covers finished work, commits and
files, verification, durable findings, decisions, lessons, owner attention,
remaining work, and cost. Empty sections say `none recorded`; a ledger without
recorded cost says `unrecorded`. It is assembled without a model call, and every
rendered line names the run file that supports it. A time-filtered page says
which window it represents and never filters out owner attention that remains
open. The JSON form is the same versioned model served to the dashboard and
reserved for notification delivery.

## The dashboard

```bash
plumb dash
```

One console for **every** project. The sidebar separates what spans all of them
— Overview and All runs — from what belongs to the project you picked in the
switcher: its Runs, Rules & docs, Agents, and Settings. `plumb dash --project`
limits the whole console to the project you are standing in.

Overview answers one question before any other: **is anything waiting on me?**
The attention queue is the first thing on the page, drawn from every registered
project, because a run stopped in another repository is exactly what a
project-scoped view would hide. Runs then appear as a board — Needs you, In
progress, Complete — with a table toggle when you want density instead of
shape.

It shows live run progress, budget meters against the wind-down threshold, rule
documents, statistics, and whether an upgrade is available. Timestamps read as
"2m ago", and hovering or tabbing to a term — `A2`, `M2`, wind-down, a run
state — explains it, so the dashboard never assumes its own jargon. Light,
dark, and system themes.

It is a small Preact application, vendored into the repository rather than
installed, so cloning and running `npm install` still gives you a working
console: no build step, no runtime dependency to resolve, and a strict CSP with
`script-src 'self'`.

Loopback-only, and **you** can edit the switches from it: mode, watchdog, and
budget ceilings save straight to `plumbline.config.json`. Three limits make that
safe. Writes are refused cross-origin, so another page in your browser cannot
post to it. Values are validated and rejected rather than normalised silently
onto disk. And **gates are never editable over HTTP** — a gate command gets
executed, so defining one stays a file-only act. Agents still only ever read
the config.

## You never have to type CLI commands

Describe what you want, in whatever tool you use. The agent creates the run
itself before implementing:

> *"Make exports keep their speaker labels."*

The session digest tells it to do exactly that, and prints the invocation that
resolves in this project — so it works whether Plumbline is linked, cloned, or
a dependency:

```
STARTING WORK FROM AN ORDINARY PROMPT:
  The owner should not have to type CLI commands. When they ask for
  something non-trivial, you create the run yourself, before implementing:

    plumb run new <slug> --goal "<what finished work looks like>"
```

Trivial edits and questions do not get a run — the rule says to judge honestly
and prefer a run whenever work spans more than one file or one sitting.

## Using it from inside your agent tool

`plumb init` installs the workflow as slash commands, so governance is one
keystroke away instead of a CLI syntax you have to remember:

| Command | What it does |
|---|---|
| `/plumb-run <request>` | refines the request, tracks it, creates the run, fills the backlog, starts work |
| `/plumb-resume` | continues an unfinished run from its checkpoint, as a cold start |
| `/plumb-status` | what is running, what it cost, what is waiting on you |
| `/plumb-check` | verifies the surface and runs your gates, reporting honestly |
| `/plumb-attention` | escalates a decision properly instead of guessing |
| `/plumb-done` | proves the run is finished, then records the completion signal |

They are installed as skills, which every supported tool now loads:

| Tool | Where |
|---|---|
| Codex, Cursor, Gemini CLI, Antigravity | `.agents/skills/<name>/SKILL.md` |
| Claude Code | `.claude/skills/<name>/SKILL.md` |
| Kimi, and anything else | `.agents/skills/`, named in `AGENTS.md` so an agent without skills can read and follow the file |

Earlier versions wrote one command folder per tool. `plumb upgrade` removes
those copies when they are unchanged, and keeps and reports any you edited.

## What needs you, in one place

Agents work on their own and ask only before spending money, reaching other
people, doing something that can't be undone, or weakening security, or for a
step only you can do. When that happens you get a desktop notification, and:

```bash
plumb inbox                    # everything waiting on you, in every project
plumb answer 3fa91c "Yes"      # answer from any folder, or just say it in chat
```

## Agents that ship with it

`plumb init` installs the organizational model as files, so a project has
something to delegate to without inventing a reviewer per repository:

| Role | For |
|---|---|
| `orchestrator` | the accountable parent of a run — **the session you are in** |
| `explorer` | answering "how does this work" and "where is this", with citations |
| `planner` | decomposing a goal into ordered units with an explicit out-of-scope list |
| `implementer` | building one unit — code plus its tests — and proving it against its gate |
| `reviewer` | reviewing a change it did not write — correctness, clarity, risk |
| `security-reviewer` | secrets, injection, unsafe defaults, dependency risk |
| `verifier` | running the real build, tests, and gates, and reporting what happened |
| `debugger` | reproducing, isolating, and root-causing a failure |

Every reviewing role has **no write tools**. That is the design: the one
property that justifies an independent review is that the reviewer did not write
the code, and a shipped default that could edit would quietly erase it.

`orchestrator` is deliberately **not** installed as something you can spawn.
Every tool's main session is already the accountable parent, so an orchestrator
subagent would put a second one underneath the first — two accountable parents
and a forked reporting chain. It ships as a role the session adopts.

The rest install in each tool's own format — `.claude/agents/`,
`.cursor/agents/`, `.gemini/agents/`, `.codex/agents/` as TOML — plus a neutral
copy in `.plumbline/agents/` that `AGENTS.md` names, so a tool without subagents
can be told to read the role file and adopt it inline. Cursor's copy carries
`readonly` rather than a tool allowlist, because that is the field Cursor
actually enforces.

These shipped files are the Plumbline built-in class, not a separate worker
runtime. The host still spawns the worker, enforces the capabilities it
supports, and shows the native activity. The product direction in
[D13](VISION.md#d13-every-agent-joins-one-visible-native-first-lifecycle) adds
three other catalog classes: agents already available in the host, persistent
agents written by the project owner, and specialists justified for one run.
Issue [#116](https://github.com/NumanIbnMazid/plumbline/issues/116) tracks the
shared contract, discovery, selection, host mapping, retirement, and explicit
promotion lifecycle. This broader catalog is not implied to be shipped by the
installer behavior above.

The main session remains the only orchestrator. It owns shared findings,
decisions within scope, final integration, and continuation of the whole
assignment until the agreed result is verified or a named boundary blocks safe
progress. When Plumbline causes or materially changes a host-visible item, the
target design gives it one display-only `⚖ Plumbline` provenance path. Item
level delivery is tracked in
[#117](https://github.com/NumanIbnMazid/plumbline/issues/117).

## Keeping it up to date

```bash
plumb update           # pull the newer Plumbline, then refresh this project
plumb update --check   # just tell me if there is one
```

```bash
plumb update --all     # refresh every project Plumbline is installed in
plumb projects         # list them
plumb projects prune   # drop deleted or uninstalled ones
```

`plumb init` records each project it installs into, in
`~/.plumbline/projects.json`. Without that, updating the tool would leave every
other project silently running last month's rules — the drift this project
exists to prevent, one level up. It is a plain list of paths you can read,
edit, or delete; nothing scans your disk looking for installs.

`update` fast-forwards the clone and then runs `upgrade` here. It refuses
rather than guessing: uncommitted changes in the clone stop it, and it never
creates a merge commit or rewrites history to force an update through. `plumb
doctor` reports when updates are available.

## Commands

| Command | What it does |
|---|---|
| `plumb init [--dry-run]` | install or repair governance (merge-safe); `--dry-run` shows the plan and writes nothing |
| `plumb context` | print the session digest — what hooks call |
| `plumb check [--gates]` | verify the surface; optionally run your gates |
| `plumb doctor` | environment, tool wiring, switches, unfinished runs |
| `plumb status` | runs, spend, anything awaiting you |
| `plumb run new\|show\|gate\|close` | manage and prove run directories |
| `plumb summary <runId> [--json] [--since <stamp>]` | one evidence-derived page for a run |
| `plumb agent list [--run <runId>]` | every role the orchestrator can choose from, in all four catalog classes |
| `plumb agent new <name> --run <runId> --why "..."` | a specialist for this run only, justified before it is written and retired with the run |
| `plumb watch <runId> -- <cmd>` | supervise an unattended run until it is done |
| `plumb service install\|list\|uninstall` | keep a run supervised across reboots |
| `plumb dash` | the dashboard |
| `plumb update [--check\|--all]` | pull a newer Plumbline, then refresh this project (or every registered one) |
| `plumb projects [prune\|forget]` | every project Plumbline is installed in |
| `plumb upgrade` | refresh the managed layer, keep yours |

## Configuration

`plumbline.config.json` — the only file that changes behavior, and agents are
told to read it but never edit it:

```json
{
  "projectName": "acme-api",
  "mode": "agentic",
  "watchdog": "on",
  "budgets": { "maxCostUsd": 25, "maxHours": 8, "maxIterations": 40, "windDownPct": 80 },
  "gates": [{ "name": "tests", "command": ["npm", "test"] }],
  "tools": { "claude": true, "cursor": true, "codex": true, "gemini": false }
}
```

`mode: regular` returns tools to ordinary assistant behavior while keeping the
rule surface mandatory. A missing or malformed config **fails safe to the
stricter setting** — the safe failure for a governance harness is more
governance, not less. Gate commands are argv arrays run without a shell, and a
gate that tries to wrap one is rejected.

## Upgrading

```bash
cd ~/src/plumbline && git pull    # then, in each governed project:
plumb upgrade
```

Replaces `.plumbline/core/`, rewires entrypoints, and reports every change.
Never touches `.plumbline/project/` or your config. Run `plumb check`
afterwards.

## Requirements

Node.js 20.11 or newer. No runtime dependencies.

## Documentation

- **[User guide](USER-GUIDE.md) — start here: how to use it, what happens, worked examples**
- [Vision](VISION.md) — the owner's canonical direction: what this is for, the decisions behind it, and what it will not become. Where any other document disagrees with it, this one wins.
- [Traceability](docs/TRACEABILITY.md) — every vision commitment mapped to the ticket that builds it or the code that already did
- [Philosophy](PHILOSOPHY.md) — why it works this way
- [Concepts](CONCEPTS.md) — the theory: what was taken from the wider multi-agent field, what was rejected, and why
- [Getting started](docs/getting-started.md)
- [Configuration](docs/configuration.md)
- [Rule layers and customization](docs/rules.md)
- [Runs, checkpoints, and resume](docs/runs.md)
- [Dashboard](docs/dashboard.md)
- [Upgrading](docs/upgrading.md)
- [Tool integration](docs/tools.md)
- [Security model](docs/security.md)

## License

MIT © Numan Ibn Mazid
