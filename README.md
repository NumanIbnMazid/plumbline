# Plumbline

File-based rules, run checkpoints, verification gates, an owner inbox, and a
local dashboard for AI coding agents.

Plumbline sits beside Claude Code, Codex CLI, Cursor, Gemini CLI, and any tool
that reads `AGENTS.md`. Your tool keeps running the conversation, models,
subagents, and permission prompts. Plumbline adds plain files in your repo so
rules are re-read from disk after compaction (automatic chat-history
summarization) or restart, work survives crashes
and tool switches, and claims of "done" require recorded gate output.

No runtime dependencies, no database, and no cloud account. Node.js 20.11+ only.

## Install

Clone the repository once and link the CLI:

```bash
git clone https://github.com/NumanIbnMazid/plumbline.git ~/src/plumbline
cd ~/src/plumbline && npm link
```

Then initialize any repository you want governed:

```bash
cd /path/to/your-repo
plumb init --dry-run   # optional preview; writes nothing
plumb init
plumb check
plumb doctor
```

If you prefer not to link globally, run `node ~/src/plumbline/bin/plumb.mjs init`.

### What `plumb init` writes

```text
plumbline.config.json        switches, budgets, and gates (yours; agents read only)
.plumbline/
  core/                      managed governance rules (replaced by plumb upgrade)
  project/                   your stack, git, and tracker rules (never touched again)
  WORKFLOW.md                index mapping tasks to rule files
  agents/                    portable role definitions (orchestrator + 7 workers)
  runs/                      local run state (excluded from git by default)
AGENTS.md  CLAUDE.md         managed bridge blocks; your own text outside markers stays
.agents/skills/plumb-*       workflow skills (also copied to .claude/skills/)
```

For tool hooks (`.claude/settings.local.json`, `.codex/hooks.json`,
`.cursor/hooks.json`, `.gemini/settings.json`), `plumb init` creates missing
untracked files only and excludes them via `.git/info/exclude`. If a settings
file already exists, `plumb init` leaves it byte-for-byte untouched. Run
`plumb wire` to preview and merge hooks into existing settings.

## One real task and cross-tool handoff

You normally start work in plain language inside your coding tool:

> *"Keep CSV export column order stable and add a regression test."*

For non-trivial work, the agent opens a run, writes a checkpoint backlog, and
updates it as units finish. You can also run the same steps from the terminal:

```bash
plumb run new csv-column-order --goal "Keep CSV export column order stable"
plumb status
```

If you hit a usage limit, close your laptop, or want to continue in another
tool (for example, moving from Claude Code to Codex CLI), print the portable
handoff brief:

```bash
plumb handoff 20270102-csv-column-order
```

That reads `checkpoint.md`, `ATTENTION.md`, active claims, and git tree status
into one short brief. Open the next tool and ask it to continue the run, or
paste the brief.

When work is finished, close the run with real gate evidence:

```bash
plumb run close 20270102-csv-column-order
```

`plumb run close` refuses if the checkpoint still has open items or if any gate
in `plumbline.config.json` fails.

## Checking evidence, decisions, and cost

```bash
plumb status                       # open runs, spend, and anything waiting on you
plumb summary <runId>              # one-page report where every line cites its file
plumb check --gates                # verify wiring and run configured gates
plumb inbox                        # open decisions waiting on you across all projects
plumb answer <id> "Your answer"    # answer from any folder
plumb dash                         # local loopback dashboard across registered projects
```

- **Decisions:** Agents settle ordinary reversible work inside scope and record
  why. Spending money, publishing, destructive actions, security changes, and
  human-only steps go through `plumb ask` into `plumb inbox` and the dashboard.
- **Cost honesty:** Unmetered runs say `cost not recorded` (or `Not recorded`),
  never `$0.00`. Runs with both priced and unpriced entries are labeled
  `partial` so missing usage is never hidden.
- **Unattended runs:** Wrap any agent CLI with `plumb watch <runId> -- <cmd>`
  (or `plumb service install <runId> -- <cmd>` across reboots) to wait out
  usage limits and retry crashes. `plumb watch` refuses shell wrappers and
  permission-bypass flags.

## Supported tools

| Tool | Instructions | Session hook | Notes |
|---|---|---|---|
| Claude Code | `CLAUDE.md` (imports `AGENTS.md`), `.claude/skills/`, `.claude/agents/` | `.claude/settings.local.json` (`SessionStart`, status line, optional `Stop` guard & `PostToolUse` telemetry) | Existing settings files are preserved until you run `plumb wire`. |
| Codex CLI | `AGENTS.md`, `.agents/skills/`, `.codex/agents/*.toml` | `.codex/hooks.json` (`SessionStart`, optional `Stop` guard) | Codex runs repository hooks only after you review and trust them via `/hooks`. |
| Cursor | `.cursor/rules/plumbline.mdc`, `AGENTS.md`, `.agents/skills/`, `.cursor/agents/` | `.cursor/hooks.json` (`sessionStart`, optional `stop` nudge) | Local sessions run hooks; cloud agents read the `alwaysApply` rule only; Cursor `stop` nudges rather than hard-blocks. |
| Gemini CLI | `AGENTS.md`, `.agents/skills/`, `.gemini/agents/` | `.gemini/settings.json` (`SessionStart`, structured JSON response) | Off by default (`tools.gemini: true` in `plumbline.config.json` to enable). |
| Other tools (Kimi, etc.) | `AGENTS.md`, `.agents/skills/`, `.plumbline/agents/` | None | Instruction-governed; run `plumb context` manually for the live digest. |

## Safety and ownership boundaries

- **Two rule layers:** `plumb upgrade` refreshes `.plumbline/core/` and
  `.plumbline/WORKFLOW.md`. It never edits `.plumbline/project/` or
  `plumbline.config.json`.
- **No shell for gates:** Commands in `plumbline.config.json`'s `gates` array
  run directly via Node's `execFile` (`shell: false`, without invoking a shell).
  Shell wrappers (`sh`, `bash`, `zsh`, `env`, `eval`) are rejected at config
  load.
- **Local-only dashboard:** `plumb dash` binds only to loopback (`127.0.0.1` /
  `::1`, reachable from this machine alone), enforces
  loopback `Host` and same-origin headers on writes, and never accepts gate
  commands, shell strings, or process launches over HTTP.
- **Read-only reviewers:** Shipped reviewing roles (`reviewer`,
  `security-reviewer`, `explorer`, `planner`) carry no write tools where the
  host enforces tool limits. `orchestrator` is never installed as a spawnable
  subagent.

## Upgrading

```bash
cd ~/src/plumbline && git pull
cd /path/to/your-repo
plumb upgrade --dry-run
plumb upgrade
plumb check
```

To pull and refresh every project registered in `~/.plumbline/projects.json`:

```bash
plumb update --all
```

## Troubleshooting

| Symptom | Fix |
|---|---|
| `plumb check` reports a broken or leftover hook | Run `plumb init`, then `plumb wire` to preview and replace it. For `.claude/settings.json` (shared), remove the old hook by hand. |
| Codex hook is written but digest does not appear | Open Codex in the repo and run `/hooks` to trust `.codex/hooks.json`. |
| `plumb doctor` says installed layer version lags CLI | Run `plumb upgrade` in that repo. |
| `plumb check` flags a hand-edited file under `.plumbline/core/` | Move your rule into `.plumbline/project/`, then run `plumb upgrade`. |
| `plumb watch` refuses to start | Check `plumb inbox` for an open A2 stop or remove any permission-bypass flag from the command. |
| Dashboard shows a project as unreadable | Check `plumb projects` and drop deleted paths with `plumb projects prune`. |

## Documentation

- [User guide](USER-GUIDE.md) — walkthrough from setup to overnight runs
- [Vision](VISION.md) — canonical product decisions (D1–D17) and commitments (V1–V28)
- [Philosophy](PHILOSOPHY.md) and [Concepts](CONCEPTS.md) — design rationale
- Reference docs: [getting started](docs/getting-started.md),
  [configuration](docs/configuration.md), [rules](docs/rules.md),
  [runs](docs/runs.md), [dashboard](docs/dashboard.md),
  [tools](docs/tools.md), [upgrading](docs/upgrading.md),
  [security](docs/security.md), [glossary](docs/GLOSSARY.md)

## License

MIT © Numan Ibn Mazid
