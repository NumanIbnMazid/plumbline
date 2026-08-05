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

Workflow prompts live in `.plumbline/commands/`. If this tool has slash
commands they are already installed for it; if not, read the matching file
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
