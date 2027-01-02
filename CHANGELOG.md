# Changelog

All notable changes to Plumbline are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Because `plumb upgrade` replaces the managed rule layer wholesale, every release
notes exactly which managed rules changed. Your `.plumbline/project/` rules and
`plumbline.config.json` are never touched by an upgrade.

## [Unreleased]

## [0.3.0] — 2027-01-02

Managed files `.plumbline/WORKFLOW.md` and `.plumbline/core/50-runs-and-resume.md`
changed, so `plumb upgrade` will refresh `.plumbline/WORKFLOW.md` and
`.plumbline/core/`; your `.plumbline/project/` rules and `plumbline.config.json`
remain untouched.

### Added

- `plumb handoff [runId] [--json]` assembles one portable brief from
  `checkpoint.md`, `ATTENTION.md`, active file claims, and Git working-tree
  state so you can switch coding tools or sessions without rebuilding state from
  chat history.
- Host agent discovery (`plumb agent list` and the dashboard's Agents tab) now
  discovers non-Plumbline `.codex/agents/*.toml` and `.gemini/agents/*.md` roles
  alongside Claude Code and Cursor roles, checking `.plumbline/copies.json` and
  provenance markers so Plumbline's own generated copies are not counted twice.

### Fixed

- Clicking a run card on the dashboard Overview now opens that exact run detail
  (`#/runs?run=...&runProject=...`), even when two registered projects share a
  run ID, instead of landing on the run list.
- Run detail's continuation card now copies `plumb handoff <runId>` instead of
  the nonexistent `plumb run resume <runId>` command.
- Spend reporting across `plumb status`, `plumb budget`, `plumb summary`,
  `plumb status-line`, and the dashboard now distinguishes unrecorded cost
  (`cost not recorded` / `Not recorded`), measured zero spend (`$0.00`), and
  partially priced ledgers (`partial`), so missing cost entries never read as
  `$0.00`.
- `A0` informational notes no longer light up the urgent attention count or move
  runs into "Needs you", and Overview no longer claims every open run is moving
  on its own when there are no runs, all runs are complete, or runs are paused
  or stopped.
- Switching projects in the dashboard sidebar now scopes the Agents tab, enabled
  tool adapters, upgrade indicator, and Settings budget inputs to the selected
  project.
- Running `plumb upgrade` right after a fresh install now reports
  `already current; nothing changed` instead of falsely marking current hook
  files as `degraded (existing settings preserved; manual refresh required)`.
- Leftover v0.1.0 shell-fallback hooks (`node .../bin/plumb.mjs context
  2>/dev/null || plumb context`) are now recognized as stale Plumbline hooks
  rather than owner-written hooks, and plain-text `plumb context` is no longer
  treated as valid where Gemini, Codex, or Cursor require `--format <tool>-hook`
  JSON.
- Unreadable `~/.plumbline/projects.json` files now report `could not be read`
  with the error code instead of claiming the JSON is corrupt, and symlinked
  agent directories no longer fail discovery or mark a project unreadable in the
  dashboard.

### Changed

- Redesigned the local dashboard with clearer status hierarchy, keyboard skip
  navigation that preserves the hash route, high-contrast styling, and a mobile
  navigation drawer, while keeping zero runtime dependencies, no build step,
  strict `script-src 'self'` CSP, and the existing narrow write boundary
  (`gates` stays file-only).
- Rewrote `README.md`, grouped `plumb help` by task, and updated `USER-GUIDE.md`
  and `docs/*.md` to match current CLI defaults (`M0` attended default on
  `plumb run new`), hook wiring across Claude Code, Codex CLI, Cursor, and
  Gemini CLI, and current dashboard behavior.
- Updated managed files `.plumbline/WORKFLOW.md` and
  `.plumbline/core/50-runs-and-resume.md` with `plumb handoff` guidance.

## [0.2.0] — 2027-01-01

Managed rules changed, so `plumb upgrade` will rewrite `.plumbline/core/`; your
`.plumbline/project/` layer and config are untouched as always.

### Tool refresh and upkeep (December 2026)

After upgrading, run `plumb init`, then `plumb wire`, in each project. Codex
will ask you to trust its hook again through `/hooks`.

**Fixed**

- Updating Node through Homebrew no longer breaks the hooks. They pointed at a
  versioned folder that Homebrew deletes; they now use its stable path.
- `plumb upgrade --dry-run` shows the plan and writes nothing. It used to ignore
  the flag and upgrade. Commands that have no preview now refuse `--dry-run`.
- `plumb wire` no longer adds a second hook for Codex and Cursor each time it
  runs, and it replaces dead hooks left by a removed Node or an older version.
  A hook of yours that shares the entry is kept. `plumb check` now reports
  dead, leftover, and duplicate hooks.
- The reviewer, security reviewer, and verifier roles no longer get file-editing
  tools. They declared `memory: project`, and Claude Code adds Write and Edit
  with it.
- The stop guard can no longer loop. It steps aside when the tool says it is
  already continuing because of the guard, or after three tries in one Cursor
  conversation.
- The stop guard works in Cursor, which ignores exit codes and needs a JSON
  answer. Cursor's verifier may now run commands that write build output.
- `plumb run new` starts a run as attended, as its help already said. It started
  every run as unattended and then warned that it had no supervisor.
- Gemini roles list their tools in the format and names Gemini accepts.
- Codex sessions started by a fork get the digest.
- `plumb doctor` says when a branch has no upstream, instead of claiming the
  folder is not a git clone.
- `plumb wire` removes its own guard and telemetry hooks after you switch them
  off, and `plumb check` reports them.
- `plumb upgrade` replaces role files an earlier version wrote. It took them for
  yours and kept the old ones.
- `plumb init` keeps a skill or role file of yours that has the same name as one
  of its own. It overwrote them. `.plumbline/copies.json` lists the copies it
  made. A linked `.agents/skills` folder no longer stops the install.
- `plumb worktree remove` refuses when the worktree holds run records that git
  does not show.
- `/plumb-resume` leaves alone a run that another agent is working on.
- Two processes writing to one run at the same moment no longer crash one of
  them. A stop raised just as you answered something else could be lost.
- `plumb authority check` says yes only when you did. It matched the question and
  ignored the answer, so a "No" came back as authorized. A yes with a condition,
  or about something one word away (staging, production), no longer counts.
- One answer settles one decision. Two questions with the same words but
  different context, or from two projects, are now separate items with their own
  ids. An answer still reaches every worktree copy of the same question.
- `plumb answer`, `plumb ask`, and `plumb authority` record nothing when a word or
  option is left over. `Yes --staging-only` was recorded as "Yes".
- The inbox no longer reads or answers another project through a linked
  `.plumbline/runs` folder.
- A session digest shows how many questions wait in other projects, not which
  projects they are.
- `plumb upgrade` replaces a role or skill copy only while it still holds what
  Plumbline wrote there. It overwrote edited roles in projects older than
  `copies.json`, and files of yours inside a skill folder it had copied.
- `plumb upgrade` removes an old workflow command only under the name it shipped
  with, and `--dry-run` lists those removals.
- `plumb wire` keeps your hook when it shares an entry with one from the first
  version.
- `plumb prune` needs a readable completion record. An empty or cut-off one
  counted as finished. It checks each run again right before deleting.
- A supervised run that stopped for you stays stopped. The service restarted it
  past its time, attempt, or cost limit, with a new question each time.
- Logs stop growing at the limit even when the old one can't be moved aside.
- `/plumb-done` asks for your leftover steps before it closes the run, and names
  the run. The question could land on another open run.

**Changed**

- Runs work on their own by default. The agent makes ordinary choices, records
  them, and keeps going. It asks only before spending money, reaching other
  people, doing something that can't be undone, or weakening security, or for a
  step only you can do. Set `questions` to `ask` to be consulted more. Managed
  rules `00`, `20`, `50`, and `60` changed.
- A finished run that leaves you a step counts as finished, not as parked.
- The workflow ships as skills in `.agents/skills/` and `.claude/skills/`
  instead of five command folders. `plumb upgrade` removes the old copies that
  are unchanged and keeps any you edited.
- `CLAUDE.md` imports `AGENTS.md` instead of repeating it, so Claude Code also
  sees what you wrote there.
- The status line uses the width Claude Code passes in `COLUMNS`.
- The test runner splits the long test file and runs the parts side by side.
- After a run reaches a limit you set, `plumb watch` won't start it again until
  you answer the question it left. Change the limit first if you want more.
- `plumb service install` writes a different service file. Install yours again to
  get the fix above.

**Added**

- `plumb inbox` lists everything waiting on you, in every project, and
  `plumb answer <id> "..."` answers it from any folder. Agents use `plumb ask`,
  which also shows a desktop notification, and must repeat open items at the end
  of their reply. Before, a question sat in a run folder nobody opens.
  `plumb inbox --project` limits the list to the project you are in.
- Log files are capped at 20 MB, with one older file kept.
- `plumb prune [--days N] [--dry-run]` deletes old logs of completed runs. It
  never touches a run that is active or waiting for you.
- New installs keep `.plumbline/runs/` out of git through the local exclude
  file, unless the project already tracks its runs.

### Added

- **`VISION.md`, and it is canonical.** The owner's direction in one document:
  what Plumbline is and is not, the three layers a capability must exist at
  (rules, mechanisms, surfaces), ten principles, sixteen binding decisions, an
  honest per-capability status map, a four-phase sequence, and a definition of
  done. Where any other document disagrees with it, it wins. Tracked as
  [#25](https://github.com/NumanIbnMazid/plumbline/issues/25).
- **Rules for multi-agent work that the vision made explicit.** Reporting is
  upward and singular while findings move sideways as files written *before* a
  worker returns; parallel work requires disjoint file sets declared in the plan
  *and* a parent that can read it all back; a new rotation section covering when
  a role, a skill, or a model tier may change (three triggers, never mid-unit,
  always recorded); the five-part test for what must be escalated and the
  fields of a decision record for everything else; handoff rules that keep a run
  directory free of tool-specific state; and the interview for an owner who is
  not yet sure what they want.
- **A durability clause on every worker role.** A worker writes its report to
  `<run>/findings/<role>-<unit>.md` before returning it, so a usage limit cannot
  orphan an hour of research. `orchestrator` gained staffing and rotation
  guidance to match.

### Fixed

- **The completion guard blocked the one case it was written to allow.**
  `guard.mjs` treated a completion as supervisor-inferred only when it carried
  `evidence: "inferred"`, while `watchdog.mjs` writes `inferred: true` — so with
  `guard: "on"`, a run the supervisor correctly inferred was finished could not
  end its turn. The test asserted a shape nothing in production writes, so it was
  green against a fiction. Both shapes are now accepted, and the test asserts the
  real one.
- **An A0 no longer looks like a blocker.** An A0 is a note that says "keep
  working", but any attention entry parked the run and printed as "AWAITING
  YOU" in `plumb status` and "AWAITING OWNER" in the session digest. Only an A1
  parks now, and the digest carries questions rather than notes.

- **Continuous operation.** `plumb watch` keeps working while scope remains
  instead of giving up after five usage limits: across a long run a limit is
  normal operation, so limit waits are unbounded while genuine faults back off
  and stop after `autonomy.maxConsecutiveFailures`. It ends on a defined set of
  conditions — completion, an A2, a ceiling, or the `autonomy.maxDays` horizon —
  and says which.
- **The completion signal.** A clean exit no longer means done; a run ends when
  `completion.json` records evidence, or when the backlog empties and the
  supervisor records completion as `inferred`.
- **`plumb service install|list|uninstall`** — registers the supervisor with
  launchd or systemd so a long run survives a terminal close or reboot.
- **`heartbeat.json`** per run, so a run working now is distinguishable from one
  stopped hours ago.
- **Slash commands.** `plumb init` installs six workflow prompts (`plumb-run`,
  `plumb-resume`, `plumb-status`, `plumb-check`, `plumb-attention`,
  `plumb-done`) for Claude Code, Cursor, Codex, and Gemini CLI, plus a
  tool-neutral copy in `.plumbline/commands/` that any agent can follow.
- **Runs start from an ordinary prompt.** The digest instructs the agent to
  create the run itself and prints the invocation that resolves in this project,
  so the owner never types CLI syntax.
- **Install registry** (`~/.plumbline/projects.json`) with `plumb projects`,
  `plumb projects prune|forget`, and `plumb update [--check|--all]`.
- **A consolidated dashboard.** One console for every registered project: a
  sidebar switcher scopes the Runs, Configuration, and Rules & docs tabs, while
  "All projects" aggregates and surfaces escalations from anywhere.
  `plumb dash --project` limits it to one project.
- **Owner-editable settings.** Mode, watchdog, and the ceilings save to
  `plumbline.config.json` from the dashboard, guarded by a same-origin check,
  full validation, and a refusal to ever edit `gates` over HTTP.
- **Editable rules and docs.** The Rules & docs tab writes markdown back to
  disk at either scope, with a managed-file warning shown before editing
  begins, hash-based conflict detection, and a local draft that survives a lost
  tab.
- **Navigation split into project-scoped and global groups**, with a sticky
  sidebar that keeps the nav in place while content scrolls.
- **`plumb init --dry-run`**, and a **glossary** on the dashboard: hovering
  `A2`, `M2`, a run state, wind-down, or watchdog explains the term.
- **Built-in agents.** `plumb init` installs six roles — `reviewer`,
  `security-reviewer`, `verifier`, `explorer`, `planner`, `debugger` — in each
  tool's own format (`.claude/agents/`, `.cursor/agents/`, `.gemini/agents/`,
  and `.codex/agents/` as TOML), plus a tool-neutral copy in
  `.plumbline/agents/` named by `AGENTS.md`. Five of the six have no write
  tools: the property that justifies an independent review is that the reviewer
  did not write the code. Managed, so `plumb upgrade` replaces them.
- **The dashboard is a real application.** It is now a Preact + htm front end
  served as ES modules from `dash/app/`, with the view layer vendored at
  `dash/vendor/preact.js` — committed rather than installed, so clone plus
  `npm install` still yields a working console with no build step. Runs render
  as a board (Needs you / In progress / Complete) with a dense table toggle and
  a per-run detail view; the attention queue leads the overview, across every
  project; an Agents tab lists the installed roles and what each may touch; and
  the view lives in the URL fragment, so a reload lands where you were and a
  link to one rule file can be shared.
- **A completion guard**, off by default. With `guard: "on"`, a `Stop` hook
  refuses to end a turn while a run records completion and its verification log
  holds no passing gate — the enforcement half of "a check passes only if its
  command ran here and succeeded", which until now nothing could enforce. It
  reads files and never runs gates, so it is fast enough to run constantly and
  cannot block work for reasons unrelated to the work. Switching it off removes
  the hook rather than leaving it installed and inert.
- **A run's diff, in the dashboard.** The run detail now shows what actually
  changed — a file list first, each patch fetched only when opened, capped in
  size. Runs record the commit HEAD pointed at when they opened, so the question
  is "what did this run change" rather than "what is uncommitted right now"; a
  run created before that existed says so instead of showing the working tree
  and calling it the run's work.
- **Lessons that outlive the run.** `plumb run lesson <runId> --note "..."`
  records something a future session would want to know — an environment fact, a
  constraint, an approach that failed. It is a candidate, not a rule: the
  dashboard's run detail offers one action, **promote**, which appends it to
  `.plumbline/project/50-lessons.md` — a file Plumbline never edits. The two
  steps are the design. An agent that appends to its own rules accumulates
  noise, and one wrong lesson becomes permanent policy every future session
  obeys, so a run proposes and a human decides.
- **Delegates route by tier.** Roles declare `cheap`, `standard`, or `strong`;
  `models` in `plumbline.config.json` maps tiers to identifiers this owner
  actually has. Roles never name a model — identifiers churn, and a stale one
  stops the agent from starting rather than degrading. An unmapped tier emits no
  model field at all, which every tool reads as "inherit".
- **Orchestration shapes** in `30-orchestration.md`: sequential, parallel,
  hierarchical, router, event-driven, and the critique loop — each with how it
  fails. Naming them exposed that Plumbline is already event-driven in three
  places and never said so. Plus the worktree hazards parallel units actually
  hit, and a note on emergent behaviour.
- **CONCEPTS.md** — the theory behind the design, and an honest accounting of
  what each of seven sources contributed, including the ones that only confirmed
  existing decisions.
- **The orchestrator ships as a role.** `30-orchestration.md` described a small
  company — CEO, engineering lead, researchers, staff engineers, review board,
  QA — but only the workers had files. `orchestrator.md` is now the engineering
  lead's: the operating loop, a table of which worker to hand what to, the
  briefing contract, and what it cannot do (it cannot survive a usage limit;
  that is the watchdog's job). It is installed **only** to `.plumbline/agents/`,
  never to a tool's subagent directory, because every tool's main session is
  already the accountable parent and a spawnable orchestrator would put a second
  one underneath the first. Any role can opt into that placement with
  `surface: neutral` in its frontmatter.
- **`implementer`**, completing the staff-engineer role: builds one unit with
  its tests, runs that unit's gate, and never reviews its own work.
- **`plumb doctor` reports which copy of Plumbline is executing.** Several
  clones on one machine is normal — one to work in, plus whatever `plumb` on
  PATH resolves to — and an upgrade run from the older one installs the older
  rule surface and none of the newer files, which looks exactly like a bug in
  the tool.
- **`/api/state` reports the shipped agent catalog**, parsed from the agent
  definitions themselves rather than a second list that could drift.
- Managed rule `40-budget.md` gained a routing ladder: classify the work before
  the first expensive call, start on the cheapest class that could plausibly do
  it, and escalate on evidence rather than starting high "to be safe". Reasoning
  effort follows the same ladder — raise it for the decision, lower it for the
  typing.
- Managed rule `30-orchestration.md` gained a delegation section: a delegate
  loads the rule surface but never your conversation, so a brief carries goal,
  scope, out-of-scope, and expected shape. Three focused workers beat five
  scattered ones; several workers on one artifact get distinct lenses rather
  than the same review repeated; a fault with no obvious cause gets competing
  hypotheses instead of sequential investigation.
- Managed rules `30-orchestration.md` gained the organizational delegation
  model; `75-blocked-verification.md` and the project-layer `30-tracker.md`
  are new.

### Fixed

- **The glossary tooltip gave the whole console a horizontal scrollbar.** An
  absolutely positioned pseudo-element still contributes to `scrollWidth` while
  hidden, so every term on the right of the page was silently adding its tooltip
  width to the document. Hidden tooltips are now `display: none`, and terms near
  the right edge open leftward instead of off-screen.
- **Cursor was given a tool allowlist it does not implement.** Cursor subagents
  have no `tools` field — they inherit every tool the parent has — and restrict
  writes with `readonly` instead. Plumbline wrote the canonical file verbatim,
  so in Cursor every role documented as read-only could in fact edit the
  repository. The allowlist is now translated into `readonly`, and the suite
  asserts the two agree.
- **The dashboard did not treat `.plumbline/WORKFLOW.md` as managed**, even
  though `plumb upgrade` rewrites it unconditionally. Editing the workflow
  manual from the browser saved without a word of warning and the next upgrade
  discarded the change silently.
- **`plumb dash` still announced itself as read-only** after the editor landed.
- **Every budget ceiling was inert.** `maxHours` and `maxIterations` were never
  enforced, and the cost ceiling read a ledger nothing wrote. The supervisor now
  records a ledger line per attempt and all three are enforced; a run with no
  recorded spend reports that rather than `$0`.
- **The session hook did not fire for a clone install** — it named a
  `node_modules` path that did not exist, so the project was ungoverned while
  looking governed. The command is now computed from what is actually reachable.
- **The hook was invalid on Windows**, appending a POSIX `2>/dev/null` that cmd
  passed to node as an argument.
- **Templates read as CRLF on Windows** broke the Gemini frontmatter stripper,
  embedding raw `---` markers in generated prompts.
- `resumes` was reported from a field nothing set, so the statistic was always
  zero.
- Upgrading left a stale session hook beside the current one.
- The test suite wrote to the real install registry; `PLUMBLINE_HOME` now
  redirects it.
- `node --test` invocation now works across Node 20.11 through 26.

### Changed

- The package name is scoped to `@numanibnmazid/plumbline`. Nothing is published
  to npm — install is by clone — but the bare names `plumbline` and `plumb` on
  npm belong to unrelated projects, and nothing here should ever resolve a bare
  name that could execute a stranger's package.
- The dashboard's content security policy tightened from
  `script-src 'unsafe-inline'` to `script-src 'self'`. The page carries no
  inline script now, and the vendored view layer contains no `eval` or
  `new Function`, so the stricter policy actually holds. Static assets are
  served from an allowlist built by listing `dash/app/` and `dash/vendor/` at
  startup, so there is no path resolution to walk out of.
- The dashboard is no longer read-only. See `docs/security.md` for the limits.

## [0.1.0] — 2026-07-30

First public release. The API and the managed rule set should be treated as
unstable until 1.0; pin an exact version if you depend on specific rule text.

### Added

- `plumb init` — installs the two-layer rule surface and wires tool
  entrypoints. Merge-safe: existing `AGENTS.md`, `CLAUDE.md`, and tool settings
  files are edited only between Plumbline's own markers, and invalid JSON is
  refused rather than overwritten.
- `plumb context` — prints the session digest that hooks inject at session
  start, on resume, and after compaction.
- `plumb check [--gates]` — verifies that the project is actually governed,
  reports drift on hand-edited managed rules, and optionally executes the
  configured gates.
- `plumb doctor` — environment, tool wiring, switch state, and unfinished runs.
- `plumb status` — runs, spend, and anything awaiting the owner.
- `plumb run new|show|gate` — run directories with a manifest, a checkpoint, a
  journal, a budget ledger, and gate results.
- `plumb watch <runId> -- <command>` — external supervision for unattended
  runs: usage-limit detection, reset-time parsing, jittered backoff, bounded
  restarts, one crash retry, then escalation. Refuses permission-bypass flags
  and shell wrappers; passes the resume prompt over stdin rather than argv.
- `plumb dash` — loopback-only, read-only dashboard with live run progress,
  budget meters, attention queue, configuration, rule documents, statistics,
  and light/dark/system theming.
- `plumb upgrade` — refreshes the managed layer and rewires entrypoints while
  leaving the project layer and config untouched.
- Managed rules (10): golden rules, work process and capability discovery,
  prompt refinement, orchestration and the organizational delegation model,
  budget and model routing, runs and resume, owner attention, verification,
  security and privacy, and the failure playbook.
- Project starter rules (3): the overlay contract, stack and commands, and git
  and authorship.

### Security

- Gate commands are argv arrays executed without a shell; a gate that tries to
  wrap a shell is rejected at config load.
- A missing or malformed config fails safe to `mode: agentic` and
  `watchdog: on` rather than to the permissive path.
- The dashboard binds to loopback, never writes, sends a restrictive
  Content-Security-Policy, and refuses document paths that resolve outside the
  governance directory.
