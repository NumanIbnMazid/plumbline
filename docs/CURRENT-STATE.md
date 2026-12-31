# Current functionality and handoff

> **v0.2 "radical thin, native-first" (2026-08-05, branch
> `feat/v02-radical-thin`) supersedes parts of this page.** The eval-bootstrap
> verified runtime is retired — every wired hook is now one plain readable
> command, recorded byte-for-byte in the install manifest (see
> [tools.md](tools.md#what-the-hook-actually-runs)). `plumb watch` mirrors the
> agent's stream to the terminal and resumes native sessions warm
> (`claude --resume` / `codex exec resume`). The session digest is an index
> (golden rules + project layer always; other core files read on touch, each
> carrying a one-line obligation header). Claude roles route tiers to native
> model aliases by default. The reviewer family no longer carries
> `memory: project`, because Claude Code adds Write and Edit with it;
> owner agents in `.plumbline/agents/` and owner skills in
> `.plumbline/skills/<name>/` fan out automatically (D13/D14). Sections below
> describing the content-addressed runtime, the full-surface mandatory read,
> or unmirrored watch output describe the pre-v0.2 design.

This is the practical snapshot of Plumbline at the Phase 3 visibility
milestone through native tool telemetry. It answers three questions: what works
now, how to use it, and what remains. The GitHub project is still the live
tracker; this page is a stopping-point handoff, not a replacement roadmap.

## What is usable now

Plumbline is a zero-runtime-dependency Node.js CLI that installs governance
into an existing repository without taking ownership of that repository's
rules or tool settings. Its current stable workflow is:

```text
request → refine → track → plan → claim → implement → verify → review
        → hosted checks → merge → checkpoint or close
```

The system is intentionally file-based. Rules, plans, claims, decisions,
attention, cost, verification, and completion evidence stay readable by a
person or by any agent tool. There is no database or remote control plane.

### Installation and rule delivery

Run from the Plumbline checkout or installed executable:

```bash
node bin/plumb.mjs init --dry-run
node bin/plumb.mjs init
node bin/plumb.mjs doctor
```

Installation currently provides:

- a managed universal rule layer under `.plumbline/core/`;
- an owner-controlled project layer under `.plumbline/project/`;
- `AGENTS.md`, `CLAUDE.md`, Cursor rules, workflow prompts, and specialist role
  definitions in each enabled tool's native format;
- an ignored, per-worktree private manifest recording the exact plain commands
  wired into each tool;
- creation-only machine-local Claude and Gemini settings. Existing settings
  are byte-preserved and reported for manual refresh rather than rewritten.

`node bin/plumb.mjs upgrade` refreshes the managed layer and runtime while
preserving project rules. `node bin/plumb.mjs update --check` inspects the CLI
clone. `node bin/plumb.mjs projects` shows registered repositories.

### Governed runs and continuity

An ordinary request can be converted into a durable run. The explicit form is:

```bash
node bin/plumb.mjs run new export-fix \
  --goal "Exports keep their labels" --ticket ACME-412
```

Each run contains a manifest, checkpoint, journal, findings, budget ledger,
verification log, attention queue, and completion evidence. M0, M1, and M2
policies define how present the owner is, how often checkpoints must be
refreshed, and whether a watchdog is required.

The continuity surface currently includes:

- cold resume from `checkpoint.md`, with explicit reconciliation against the
  recorded working tree;
- `plumb watch`, which relaunches after a usage limit or recoverable crash,
  respects pause/A2/ceiling boundaries, and refuses duplicate supervisors;
- optional OS service installation for reboot-surviving supervision;
- checkpoint staleness, heartbeat, silence, iteration, elapsed-time, horizon,
  and recorded-cost enforcement;
- named stop reasons and attention levels: A0 note, A1 parked thread, A2 hard
  stop;
- append-only journal, event, decision, answer, spend, and gate evidence with
  no-follow filesystem boundaries.

Useful commands:

```bash
node bin/plumb.mjs status
node bin/plumb.mjs run show <runId>
node bin/plumb.mjs summary <runId>
node bin/plumb.mjs resume check <runId>
node bin/plumb.mjs watch <runId> -- <agent-command> <agent-args...>
```

### Planning, ownership, and multi-agent work

Plans declare each unit's files, role, dependencies, work class, and focused
gate. `plumb plan` turns those declarations into dependency waves. Claims then
refuse overlapping live ownership before two workers can overwrite each other.
Claims expire so a crashed worker cannot hold files forever.

The current orchestration layer also provides:

- explorer, planner, implementer, reviewer, security-reviewer, verifier, and
  debugger roles;
- a single accountable orchestrator, never installed as a worker;
- durable findings with explicit role/unit identity;
- phase-boundary role, skill, and model rotations with an audit trail;
- model-tier mapping and routing audits;
- bounded loops with a completion promise, ceilings, context bridge,
  per-iteration verification, and a no-progress circuit breaker;
- worktree creation and a merge queue for disjoint units;
- exact owner-authority checks. A worker's claim that something was approved
  is not authority unless it maps to an answered attention entry.

Typical unit setup:

```bash
node bin/plumb.mjs plan add export-fidelity \
  --role implementer \
  --files "src/export.mjs,test/export.test.mjs" \
  --class implementation \
  --gate 'node --test test/export.test.mjs'
node bin/plumb.mjs claim export-fidelity --ttl 120
```

### Verification and safety boundaries

The configured gate commands are argv arrays executed without a shell. A gate
is reported as passing only after it runs successfully in the current tree.
`plumb run gate <runId>` records exact evidence; `plumb check --gates` checks
the installed governance surface and runs the repository gates.

Security-sensitive behavior currently includes:

- no permission, hook, review, or branch-protection bypass path;
- recurring hooks execute a canonical Node binary and this package's own
  `bin/plumb.mjs` by absolute path — no shell, no PATH, no alias, no registry
  lookup. The contents of that checkout are **not** verified: anyone who can
  write there already has code execution in your sessions, so install
  Plumbline somewhere only you can write;
- exact command ownership by byte equality against the recorded manifest, so a
  similar-looking hook is reported rather than adopted;
- creation-only local tool settings and exact compensation if Git tracking
  changes during publication;
- no-shell watchdog and gate execution;
- loopback-only dashboard HTTP, same-origin mutation, closed action/field
  vocabularies, optimistic concurrency, and no executable browser values;
- descriptor-bound/no-follow reads and writes for control and run evidence;
- recoverable unique-holder fences for dashboard/watchdog transitions and
  telemetry aggregation.

Run these before claiming a repository is healthy:

```bash
npm test
node bin/plumb.mjs check
node bin/plumb.mjs doctor
npm pack --dry-run
```

### Visibility surfaces

The owner no longer has to ask an agent what is happening.

- `plumb hud --line` prints one canonical governed-turn activity line.
- `plumb hud --watch` is the terminal observatory.
- Claude Code can display the same evidence-derived status line.
- `plumb summary <runId>` renders a one-page evidence-derived session summary,
  including changed paths without following unsafe links.
- `plumb dash` opens a loopback dashboard across registered projects;
  `plumb dash --project` limits it to the current repository.

Dashboard views currently include Overview, Runs, Observatory, Decisions,
Ledger, Agents, Docs, and Settings. They expose run/unit progress, live health,
attention, findings, decisions, spend, gate evidence, and documentation. The
run detail can answer the exact current attention entry and pause, resume, or
stop a run. Those controls serialize with the watchdog through the child-spawn
boundary and cannot accept a command, path, gate, filename, or agent launch.

### Native tool telemetry

Claude Code tool telemetry is optional and off by default:

```json
{
  "telemetry": { "claude": "on" }
}
```

On a fresh local settings file, `plumb init` or `plumb upgrade` installs one
verified `PostToolUse` command. `plumb doctor` reports whether it is wired,
disabled, stale, or unavailable. Existing settings remain owner-controlled; a
preserved hook becomes inert immediately when the switch is off.

The adapter accepts one native JSON object, an array, or JSON Lines. It stores
at most 256 per-session/per-tool aggregates per run. Each aggregate has a
hashed session identity, source, actor, tool, call count, timed-call count,
duration total, and first/last timestamp. It never stores the session ID, tool
input, tool response, transcript path, working directory, tool-use ID, or raw
event stream. Additional distinct keys become overflow totals.

The aggregate is private (`0600`). Overflow is visible as an explicitly
unattributed Observatory row instead of being omitted from totals. Durations
above 30 days are counted as calls but excluded from timing evidence.
Automatic capture attaches to one active run while ignoring unrelated parked
work; multiple active runs produce a successful one-line skip diagnostic
instead of a guess. Disabling either the Claude tool or telemetry switch makes
a preserved hook inert.

Manual import is also supported:

```bash
node bin/plumb.mjs event ingest \
  --from post-tool-use.jsonl \
  --format claude-post-tool-use
```

The input cap is 8 MiB and a source must be a regular file, not a symbolic
link. Observatory shows total tool calls and the slowest timed tool. Other
tools currently report “no native telemetry adapter” rather than substituting
agent-authored narration.

## Recommended day-to-day workflow

1. Run `plumb doctor` after installation, upgrade, or tool-settings changes.
2. Describe the desired outcome normally; let the agent refine and track it.
3. For multi-file work, require a run, a plan, and a live claim before edits.
4. Watch `plumb hud --watch` or `plumb dash` for progress and attention.
5. Answer owner-gated decisions by exact attention entry; let independent work
   continue around an A1.
6. Require focused tests, full configured gates, independent review, and hosted
   checks before merge.
7. Close only when integration and tracker/board state are read back as done.
8. At any deliberate stopping point, leave the checkpoint and this page's
   remaining-work section current.

## What remains

The implementation is workable at this milestone, but the Vision is not
complete. The next three product milestones already planned for the current
Phase 3 run are:

1. **Efficiency and friction (#47, #91).** Turn existing events, claims,
   retries, gates, spend, and native tool aggregates into evidence-derived
   progress/efficiency explanations. Do not infer from prose.
2. **Notifications (#17).** Deliver A1/A2, completion, and selected failure
   signals outside the local dashboard with explicit destinations,
   deduplication, replay-safe event identity, and no inbound command channel.
3. **Dashboard craft (#40).** Improve hierarchy, density, responsiveness,
   accessibility, and theme polish now that the information architecture and
   control boundaries are stable.

The comparative review of Oh My Claude Code and crewAI produced five further
adaptations, all tracked and not yet implemented:

- one explicit continuation authority so two engines cannot resume the same
  run (#87);
- immutable, versioned unit checkpoints with safe replay (#88);
- stable event identity for replay-safe dashboards and notifications (#89);
- fully exact, idempotent owner-answer transitions (#90);
- a privacy-safe friction report (#91).

Known governance and maintenance work also remains:

- derive roadmap/traceability state from merged evidence rather than manually
  maintained tables (#84);
- reconcile the project-rule field requirements with the actual GitHub board
  schema (#85);
- enforce the reviewed/verified path on the default branch; this is currently
  owner-gated and blocked, and must not be changed unattended (#92);
- update deprecated first-party GitHub Actions runtimes (#93);
- make resume reconciliation recognize edits already covered by a live claim
  (#94);
- make claim command grammar unable to create the wrong unit silently (#95);
- keep gate-duration claims measured as security coverage grows (#96).

Earlier Vision backlog remains open in the GitHub project, notably compaction
continuity (#39), mode behavior completeness (#55), event-log documentation
(#62), checkpoint completeness (#46), capability three-layer delivery (#43),
custom capabilities (#18/#19), handoff ergonomics (#23/#24), retention (#21),
and test/promise coverage (#41/#58). Treat the board as authoritative for
priority and status; several older tables in `VISION.md` and
`docs/TRACEABILITY.md` are known to lag merged evidence until #84 lands.

## Handoff boundary

This is a good stopping point because the run has delivered a coherent,
workable vertical slice: governed execution, durable continuity, independent
review and verification, evidence-derived terminal/dashboard visibility,
safe owner controls, session summaries, and opt-in native tool telemetry. The
remaining work builds on those surfaces rather than repairing an incomplete
foundation.

When work resumes, start with the repository's `AGENTS.md`, run
`node bin/plumb.mjs context`, read the unfinished run's checkpoint and journal,
reconcile the working tree, and select the next dependency-ordered unit. Do not
trust this document over live code, gate evidence, or the GitHub board.
