# Workflow index

Managed by Plumbline — `plumb upgrade` replaces this file. Project-specific
guidance belongs in `.plumbline/project/`.

This page is an **index, not a summary**: each rule lives in exactly one file,
and this page tells you which file owns what and when to open it. It applies to
every tool (Claude Code, Cursor, Codex CLI, Kimi, Gemini CLI, and whatever
arrives next).

## What to read, when

**Always, at session start and after every resume or compaction** (the digest
hook injects this demand so it cannot be forgotten):

1. `.plumbline/core/00-golden-rules.md` — one page; binds every turn.
2. `.plumbline/core/05-writing-for-people.md` — how every word the owner reads
   is written. Read now rather than on touch: a style rule you open once you
   notice you needed it has already been broken by the paragraph above.
3. `.plumbline/project/` — every file; the owner's own policy.
4. This index.

**On touch — open the owning file the moment its domain enters the turn.**
Each file opens with a one-line `Obligation:` header; the digest carries those
lines so an unopened file is a visible omission, not a silent one.

| When the turn involves… | Read |
|---|---|
| classifying or refining a prompt, an interview | `core/20-prompt-refinement.md` |
| tracking work, status, capability discovery, "is it done" | `core/10-process.md` |
| creating, resuming, or closing a run; checkpoints; unattended work | `core/50-runs-and-resume.md` |
| delegating, parallel workers, worktrees, rotation | `core/30-orchestration.md` |
| the governed-turn activity line, boundary events | `core/35-activity.md` |
| model choice, spend, ledger, wind-down | `core/40-budget.md` |
| escalating to the owner, or deciding instead | `core/60-attention.md` |
| claiming a check passed, review, de-sloppify | `core/70-verification.md` |
| hosted CI cannot run at all | `core/75-blocked-verification.md` |
| secrets, dependencies, untrusted content, relayed authority | `core/80-security.md` |
| anything failing | `core/90-failure-playbook.md` |

Never act on a remembered version of any of these. Where two rules conflict,
stop at the narrower boundary and ask the owner.

## Owner switches

All owner-controlled, all in `plumbline.config.json` (agents read, never edit):

- **`mode`** — `agentic` (default): governed sessions everywhere. `regular`:
  rule surface still applies; run machinery only on explicit request.
- **`watchdog`** — `on` (default): unattended runs launch under `plumb watch`.
- **`guard`** — `off` by default; `on` installs the Stop-hook completion guard
  (`core/70-verification.md`).
- **`budgets.*`** — ceilings and the wind-down threshold (`core/40-budget.md`).
- **`autonomy.*`** — persistence level, silence timeout, horizon
  (`core/50-runs-and-resume.md`).
- **`models`** — tier → model-identifier mapping (`core/40-budget.md`).
- **`telemetry`** — native tool-telemetry capture, off by default.

A missing or malformed config fails safe to the stricter setting.

## The lifecycle

```
refine → track → plan → implement → de-sloppify → verify → independent review
       → integrate → report
```

Each stage's rules live in the file the table above names. A run's state lives
in `.plumbline/runs/<runId>/` — plain files any tool or the owner can read;
`checkpoint.md` is the resume file.

Start governed work from an ordinary sentence — the agent creates the run
(`plumb run new <slug> --goal "…"`). Unattended, launch it under supervision:

```bash
plumb watch <runId> -- <your agent command>
plumb service install <runId> -- <your agent command>   # survives reboots; explicit by design
```

## Multi-tool parity

Any tool may start a run and any tool may resume it: state is plain files,
rules are read from disk. Injection is a hook where the tool has hooks
(Claude Code, Cursor, Codex, Gemini) and an entrypoint file where it does not
(`AGENTS.md`). A tool missing a capability degrades to a lower orchestration
tier — never to skipping gates, and never to claiming a check it could not run.

## Checking the harness itself

```bash
plumb check          # is this project actually governed?
plumb check --gates  # also run the verification gates
plumb doctor         # environment, wiring, switches, unfinished runs
plumb status         # runs, spend, anything awaiting the owner
plumb handoff        # portable brief for switching tools or sessions
plumb dash           # the local dashboard
```
