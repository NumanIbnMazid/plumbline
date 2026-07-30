# Plumbline — the owner's vision

**Status:** canonical. This document is the single source of truth for what
Plumbline is for. Where any other document, ticket, rule, or agent disagrees
with this one, this one wins and the other one is wrong.

**Owner:** Numan Ibn Mazid. Only the owner edits this file.

**How to use it:** every ticket cites a decision (`D1`…`D16`) or a vision item
(`V1`…`V27`). Every rule in `.plumbline/core/` implements a decision here. If a
proposed change cannot name the decision it serves, it is scope creep.

---

## 1. What Plumbline is

Plumbline is a **governance harness for autonomous AI coding agents**. It sits
*beside* the agent tool — Claude Code, Codex, Cursor, Kimi, Gemini, whatever
ships next — and makes long, unattended, multi-agent work honest, resumable,
and visible.

It is not an agent runtime. It does not host models, spawn workers, or own the
conversation. The tool does that. Plumbline supplies the four things every tool
lacks and none of them will build for you:

1. **Rules that survive the session** — read from disk, never from memory.
2. **A durable record** — checkpoint, journal, ledger, findings, decisions,
   events. Files a stranger can resume from.
3. **Enforcement** — hooks and gates that make a rule cost something to break.
4. **Visibility and control** — a digest, a status line, a dashboard, and
   notifications, so the owner always knows what is happening and can stop it.

The test of every feature: *does a session that dies mid-sentence at 3am lose
anything?* If the answer is yes, the feature is not finished.

### What Plumbline is not, and will not become

- **Not a swarm framework.** No consensus protocols, no trust scores, no dozens
  of chatting personas. Independent audits of those implementations found most
  of the surface non-functional, and they add exactly the debugging burden an
  unattended run cannot absorb.
- **Not a model runtime.** Plumbline never calls a model. It declares *tiers*
  and the owner maps them to identifiers.
- **Not a chat UI.** The dashboard shows state and takes owner decisions. It is
  not where work is done.
- **Not a replacement for the agent tool.** A tool missing a capability
  degrades to a lower orchestration tier — never to skipping gates.

### Beside the tool, never between you and it

The market is full of layers that sit *in front of* the coding agent — wrappers,
runtimes, orchestrators, control planes. Most of them are well built. Almost all
of them become a bottleneck, and the reason is not quality. It is speed.

Claude Code, Cursor, Codex, Gemini, Grok and the rest are shipping real
capability every few weeks, and they are researching it far harder than any
third party can. Subagents, agent teams, hooks, skills, plan mode, effort dials,
worktree support, native task lists — none of that existed in the form it has
now a year ago, and next year's list will look just as different.

A layer that sits in the middle has to model each of those before you can use
them. So you get the new thing late, or degraded, or not at all — and the moment
the tool ships natively what the wrapper approximated, the wrapper's version
turns into debt that someone has to keep alive. The wrapper ends up competing
with the thing it wraps, and losing, on the wrapper's own users' time.

**So Plumbline sits beside the tool and takes its side.** It never proxies the
tool, never owns the conversation, never re-implements what the tool already
does, and never asks the owner to give up a capability to stay governed.

That is a design constraint with teeth, and it is where most of this document's
odd-looking decisions come from:

- **Plain files, not a protocol.** A capability nobody has invented yet can
  still read a directory of markdown and JSON lines. An API contract has to be
  negotiated; a file does not.
- **No runtime dependency on any tool.** Nothing here calls a model, wraps a
  binary, or needs a vendor's SDK at the version it shipped against.
- **Rules are prose the agent reads, not logic Plumbline executes.** This is the
  part that compounds: a stronger model follows a well-written rule *better*,
  while code that encodes the same judgement gets no benefit from a better model
  at all. Governance written as text improves for free every time the frontier
  moves. Governance written as an interceptor has to be rewritten.
- **Adopt, then delete.** When a tool ships natively something Plumbline
  approximates, the approximation goes and the native path is wired instead.
  Carrying both is how a harness becomes the bottleneck it was built to avoid.
- **Degrade, never gate.** A tool missing a capability drops to a lower
  orchestration tier. It never has to wait for Plumbline to support it.

The working test: **a coding tool released tomorrow should be usable with this
the same day** — at whatever tier its capabilities support, with no Plumbline
release, no adapter, and no permission from us.

The honest cost of that stance: Plumbline will always trail on tool-specific
polish. It will not have the slickest integration with any single tool, because
the thing it refuses to do is exactly what a slick single-tool integration
requires. That trade is deliberate. The tools are where the frontier is; this is
where the evidence, the continuity, and the accountability live, and those are
the parts that must survive switching tools, not the parts that make one tool
feel nicer.

---

## 2. The three layers

Every capability in this document belongs to exactly one of these. The mapping
matters, because **a rule with no mechanism is aspiration, and a mechanism with
no surface is invisible.**

| Layer | What it is | Lives in | Fails by |
|---|---|---|---|
| **L1 — Rules** | what an agent must do | `.plumbline/core/`, `.plumbline/project/` | being read once and forgotten |
| **L2 — Mechanisms** | what Plumbline records or enforces itself | `bin/plumb.mjs`, hooks, run files | recording things nobody reads |
| **L3 — Surfaces** | how the owner sees and steers | digest, status line, dashboard, notifications | showing activity instead of meaning |

A capability that exists at only one layer is incomplete. "Agents share
findings" as a rule (L1) with no `findings/` directory (L2) and no dashboard
view (L3) is a sentence, not a feature.

---

## 3. Principles

1. **Files beat conversation.** Anything that matters is written down before it
   is said. Context dies; files do not.
2. **Evidence beats assertion.** A check passed only if its command ran here and
   exited zero. This is the promise the whole product exists to keep.
3. **One accountable parent.** Owner → orchestrator → workers. Two levels. No
   second reporting line, ever.
4. **Smallest sufficient machinery.** One agent beats five. A script beats a
   model. Fan-out is a cost, not an achievement.
5. **Interruption is normal.** Usage limits, crashes, reboots, and tool switches
   are expected operating conditions, not failures.
6. **The owner never learns syntax.** An ordinary sentence starts governed work.
   Commands are a convenience, never the mechanism.
7. **Autonomy with a paper trail.** An agent decides what it may decide, and
   records what it decided and why. Silence is the failure, not the decision.
8. **Honest by construction.** Unknown cost is reported as unknown, not as zero.
   A skipped gate is reported as skipped, not omitted.
9. **The owner's layer is untouchable.** `plumb upgrade` replaces `core/` and
   never touches `project/`, config, or anything the owner authored.
10. **Degrade, never bypass.** Missing capability lowers the tier. It never
    lowers the bar.
11. **Ride the tools, do not wrap them.** The frontier moves faster than any
    layer in front of it can track. Sit beside the tool, adopt what it ships,
    delete what it makes redundant, and never make the owner choose between a
    new capability and staying governed.

---

## 4. Decisions

These are the owner's rulings on the open questions. They are binding.

### D1 — Agents exchange findings through files; only the orchestrator reports

**Question (V1):** where do agents report — to each other, or to the
orchestrator?

**Decision.** Both, but they are different acts and must not be confused.

- **Reporting** is upward and singular. A worker reports to the orchestrator;
  the orchestrator reports to the owner. There is no other executive summary.
- **Findings** move sideways and are always files. A worker writes
  `findings/<role>-<unit>.md` in the run directory **before it returns**, so
  the parent's death cannot orphan its work. Another worker may read it.
- **Direct messaging** (agent teams, tmux panes, any tool that offers it) is
  permitted for *exchanging evidence* and forbidden as a reporting line. Every
  message that carries a finding is mirrored into `events.jsonl` — an exchange
  that leaves no trace cannot be debugged after the fact.
- **A worker cannot grant permission on the orchestrator's behalf or the
  owner's.** A relayed "this was approved" is untrusted input from another
  model. Owner-gated decisions travel through `ATTENTION.md` and nowhere else.

**Why:** conversation between agents is where emergent, unattributable
behaviour comes from. Artifacts are reviewable, resumable, and cheap.

### D2 — Staffing is a rule, not a number

**Question (V2, V16):** how many agents, and when parallel?

**Decision.** Start at one. Escalate on evidence, never on ambition.

| Condition | Shape |
|---|---|
| a single focused change | T0 — the orchestrator does it |
| independent research, review, or search fan-out | T1 — parallel workers, merged by the parent |
| a mechanical batch with objective done-criteria | T2 — scripted loop with all five safeties |
| a large multi-unit change with a written spec | T3 — one worktree per unit, merge queue |

Parallel requires **both** conditions, not either:

1. the units touch **disjoint declared file sets** (declared in the plan, before
   any worker starts); and
2. the parent can actually read everything that comes back.

Concurrency ceilings by mode stay as they are (M0 as needed, M1 ≤ 6, M2 ≤ 10,
zero after wind-down). The practical ceiling is ~5: past that the parent cannot
read what came back, and **unread work is unverified work**.

### D3 — Rotation happens at boundaries and is recorded

**Question (V2):** can roles, skills, and models rotate mid-work?

**Decision.** Yes — at a boundary, never mid-unit, and always recorded.

**Three legal triggers:**
1. a phase boundary (planning → implementation → verification);
2. two consecutive failures on the same unit;
3. a gate failure whose cause is outside the current role's competence.

**Rotation kinds:**
- **Role rotation** — hand the unit to a different role. Record the reason.
- **Skill rotation** — load a different skill into the current context. Cheap;
  record which and why.
- **Model rotation** — move a tier (`cheap` → `standard` → `strong`). Always
  starts low and escalates on evidence. Recorded in `budget.jsonl` with the
  trigger, because an unexplained escalation is how a budget disappears.

**Never rotate mid-unit.** Finish the unit or abandon it explicitly. A half-done
unit handed to a different model is how work gets silently redone.

### D4 — One compiled context, and it is the mechanism

**Question (V3):** how do many documents and instructions chain without loss,
and without the owner having to say "continue using plumb"?

**Decision.** The owner never reminds anything. Three mechanisms:

1. **The session digest is the index, and it is injected, not requested.** A
   bridge file that asks to be read is a request; a `SessionStart` hook that
   prints the digest is a mechanism. This already works and stays the spine.
2. **Every rule file states its obligation in one line at the top.** The digest
   carries those lines, so an agent knows what each file *obliges* before
   deciding whether to open it. Reading the whole surface stays mandatory; the
   headers make it navigable and make omissions visible.
3. **The checkpoint carries the run's own instruction state** — the refined
   brief, the assumptions, the active decisions, the open claims. Nothing about
   what to do next lives only in a context window.

**Coverage is checkable.** `plumb check` verifies that every obligation the rule
surface states has either a mechanism enforcing it or a named rule owning it.
An obligation with neither is reported as a gap in the harness itself.

### D5 — One activity vocabulary, emitted once, rendered everywhere

**Question (V4, V20):** how does the owner see what is happening, concisely?

**Decision.** A small fixed vocabulary of events. The agent emits one line per
event; `plumb event` mirrors it to the run's `events.jsonl`; the status line,
the dashboard, and notifications all render from that one file. **One writer,
three readers** — never three separate implementations that drift.

Every line is: `<icon> <actor> <verb> <object> · <detail>`

| Icon | Meaning |
|---|---|
| ⚖ | Plumbline governance acted (run created, gate ran, guard fired) |
| 🧭 | orchestrator |
| 🔍 | explorer · 📐 planner · 🔨 implementer |
| 🔬 | reviewer · 🛡 security-reviewer · ✅ verifier · 🐞 debugger |
| 🎓 | skill loaded |
| 🤝 | finding shared / handoff |
| 🔁 | rotation (role, skill, or model) |
| 💰 | budget event (spend recorded, wind-down) |
| 🧠 | decision recorded |
| ⚠ | attention raised |

Health, shown per active agent:

| Icon | Meaning |
|---|---|
| 🟢 | healthy — running normally |
| 🟡 | warning — intervention suggested (over a cost or time threshold) |
| 🔴 | critical — stale: no event for more than 5 minutes |

The observatory line the owner sketched is the target rendering:

```
Agent Observatory (3 active, 85% efficiency)
🟢 [a1b2c3d] implementer   45s  tools:12  tokens:8k  $0.15  files:3
🟢 [e4f5g6h] explorer      30s  tools:5   tokens:3k  $0.08
🟡 [i7j8k9l] planner      120s  tools:8   tokens:15k $0.42
   └─ bottleneck: Grep (2.3s avg)
⚠ planner: $0.42 exceeds the per-worker threshold
```

**Constraint:** an event line costs tokens on every emission. The vocabulary
stays small, the detail stays short, and events are emitted at boundaries — not
per tool call by the agent. Per-tool-call detail comes from the tool's own
telemetry where it exists, never from the agent narrating itself.

### D6 — Escalate only what must be escalated; record everything else

**Question (V12):** which decisions need the owner?

**Decision.** Escalate if **any** of these is true — otherwise decide:

- **irreversible or expensive to reverse** (deletion, migration, force-push,
  publish, spend beyond ceiling);
- **outward-facing** (anything that leaves this machine or this repository);
- **widens the agreed scope, budget, or horizon**;
- **a rule conflict that cannot be resolved at the narrower boundary**;
- **security or privacy relevant** (secrets, credentials, user data, a new
  dependency, a permission change).

Everything else the agent decides — and **records**. A decision record is
written with `plumb decide` and carries:

```
QUESTION      what had to be decided
OPTIONS       the real alternatives considered
CHOICE        what was decided
REASON        why, in one paragraph a stranger can audit
EVIDENCE      what settled it: test output, measurement, spec text, citation
CAPABILITY    the skill, agent, or research that informed it
CONFIDENCE    high | medium | low
REVERSIBILITY trivial | cheap | expensive | irreversible
COST          what it cost to reach (tokens, time)
```

Before deciding, the agent must have done the work a competent engineer would:
read the repository first (never escalate what the code answers), consider real
alternatives, and — where the decision has an external answer — research it. A
`low` confidence plus `expensive` reversibility is an escalation regardless of
the list above.

The dashboard has a **Decisions** view. This is the visible, auditable half of
autonomy: the owner can see every judgement the tool made without them, why,
and on what evidence.

### D7 — Conflicts are prevented by declared ownership, not detected after

**Question (V9):** how does multi-agent work avoid clobbering itself?

**Decision.** Three layers, cheapest first:

1. **Declared file ownership.** Every unit in the plan declares the files it
   owns. Units with overlapping sets land sequentially, by construction.
2. **Advisory claims.** `plumb claim <unit> --files <paths>` writes a claim into
   the run directory naming the unit, the paths, the agent, and the time. A
   claim overlapping a live claim is **refused**. Claims expire, so a dead
   worker cannot hold the tree hostage.
3. **Worktrees for T3.** One per unit, with the documented setup command run,
   `.env` copied, fixed-number resources (ports, database names, container
   names) varied per worktree, and `git stash` forbidden — `.git` is shared
   between worktrees, so a stash in one is visible in all.

Merge is a queue: rebase onto the integration branch, run the gates, land or
evict. An eviction captures the conflict and test context for the re-run.

### D8 — The checkpoint is the handoff, and it is tool-neutral by construction

**Question (V10):** switching from Claude to Codex, or session to session, must
change nothing.

**Decision.** It already cannot, and that property is now protected explicitly:

- **No tool-specific state in a run directory.** Ever. A run written by Claude
  Code contains nothing Codex cannot read.
- **`plumb handoff <runId>`** prints one self-contained brief: goal, done, in
  flight, next exact action, open decisions, active claims, assumptions. Paste
  it into any tool and work continues.
- **The North Star lives in the manifest.** Every checkpoint restates the goal
  in one line at the top. Scatter is prevented by re-reading the goal at every
  resume, not by hoping.
- **Handoff is verified, not assumed.** On resume, the working tree is checked
  against the checkpoint before anything is written. A disagreement that might
  be the owner's own work is an A1, never a reset.

### D9 — Zero configuration, natural language, automatic invocation

**Question (V11, V15, V21):** usable from every tool, every mode, without setup
or repetition.

**Decision.**

- **`plumb init` is the only setup**, and it works with no answers. Intelligent
  defaults everywhere; every default is safe rather than fast.
- **Auto-invocation is the session hook.** The owner never types "use plumb".
- **Intent detection is a rule, not a classifier.** The agent judges triviality
  honestly and creates a run when work spans more than one file or one sitting.
  Over-triggering is the failure mode to avoid: a question is answered, not
  built.
- **Three entry modes, same behaviour:** an ordinary sentence, a slash command
  (`/plumb-run`), or the CLI. Commands are sugar.
- **Continuation is smart and bounded.** `plumb watch` keeps working while
  scope remains, and stops for a reason worth waking the owner for. Loop
  control (`autonomy.*`, `budgets.*`) is the owner's, not the agent's.

### D10 — Cost is enforced where it is known, and honest where it is not

**Question (V18, V23):** cost limits must actually work.

**Decision.**

- **The ledger is written by whoever knows.** Agents append per unit with
  `plumb spend`; the watchdog appends per attempt. Parsing an agent's stdout is
  a best-effort supplement, never the basis of a ceiling.
- **Unknown is not zero.** A run with no recorded cost reports "not recorded"
  everywhere it appears. Reporting `$0.00` for an unmetered run is a lie the
  dashboard will not tell.
- **Ceilings are checked in every mode, not only under the watchdog.** The
  interactive path enforces wind-down through the same guard hook, so an
  attended session also stops spawning workers at the threshold.
- **Routing is the primary saving, and it is a policy.** Cheapest capable class
  first; escalate on evidence and say what forced it. Deterministic work uses no
  model at all.

### D11 — Retention is configured and automatic

**Question (V24):** old replay files and stale agent state must be cleaned up.

**Decision.** `plumb prune` with a retention policy in config
(`retention.runsDays`, `retention.logsDays`, `retention.keepComplete`).
It removes agent output logs, event logs, and stale claims — and **never**
removes checkpoints, journals, decisions, lessons, or completion records
without an explicit flag. Evidence outlives convenience.

### D12 — Notifications are outbound, categorized, and owner-configured

**Question (V26):** Telegram, Slack, Discord, WhatsApp.

**Decision.**

- **Outbound only.** Plumbline never accepts instructions over a notification
  channel. An inbound reply is not a decision — the owner answers in the
  dashboard or the repository.
- **Secrets come from the environment**, never from config, never from git.
- **Categories, each independently switchable:** `run.start`, `run.complete`,
  `attention` (A1/A2), `decision`, `budget.winddown`, `gate.failed`,
  `run.stopped`. Each carries a category prefix so it is recognisable at a
  glance.
- **Mentions are platform-native:** Telegram `@name`; Slack `<@MEMBER_ID>`,
  `<!channel>`, `<!here>`, `<!subteam^ID>`; Discord `@here`, `@everyone`,
  numeric IDs, `role:<id>`. The owner is the default recipient.
- **Failure to notify is never failure to work.** A dead webhook is a journal
  line, not a stopped run.

### D13 — Anything the owner adds is discovered automatically

**Question (V13):** custom agents and skills, without complexity.

**Decision.** Drop a file in `.plumbline/agents/` or `.plumbline/skills/` and it
is in the workflow: validated, fanned out to every enabled tool's native
directory, listed in the dashboard, named in the digest. No registration step,
no config edit.

**The owner's files are never overwritten by an upgrade.** Plumbline's own
roles are managed and replaceable; anything the owner authored is theirs. A
custom role that shadows a shipped name wins, and `plumb check` says so.

### D14 — Skills are first-class, and lessons can become them

**Question (V19):** learn from experience.

**Decision.** Three tiers of learned knowledge, and the promotion path between
them is the owner's:

| Tier | What it is | Who writes it |
|---|---|---|
| **Lesson** | a fact this run discovered | the agent, freely |
| **Rule** | a promoted lesson, now policy | the owner, from the dashboard |
| **Skill** | a reusable procedure with triggers | the owner, from the dashboard |

An agent proposes; a human promotes. **An agent never edits its own rule
surface** — that is how governance erodes: noise accumulates and one wrong
lesson becomes permanent policy every future session obeys.

### D15 — The interview is a first-class entry point

**Question (V14):** the owner may not know what they want.

**Decision.** `/plumb-interview` (and `plumb interview`) runs a structured
elicitation that ends in the refined brief — `GOAL / CONTEXT / SCOPE /
ACCEPTANCE / VERIFICATION / BUDGET / ASSUMPTIONS`.

Rules that keep it from becoming an interrogation:

- **Read the repository first.** Never ask what the code answers.
- **At most three questions at a time**, and only ones whose answers change what
  happens next.
- **Stop as soon as the brief is determined.** Completeness is not the goal;
  a correct next action is.
- **Every answer is recorded** in the run journal, so the brief is auditable.

### D16 — The dashboard is the control surface, not a report

**Question (V6, V7, V22, V27):** visibility and control.

**Decision.** The dashboard shows *meaning*, and it can *act*:

- **Progress** — done / in flight / remaining per run, with the goal above it.
- **Live agents** — the observatory of D5, with health, cost, and bottleneck.
- **Decisions** — every autonomous judgement, with evidence (D6).
- **Attention** — what needs the owner, first, across every project.
- **Ledger** — when, what model, what tool, what skill, which agent, tokens,
  cost, duration, per unit.
- **Diff** — what a run actually changed.
- **Control** — pause a run, stop a run, answer an attention entry, promote a
  lesson, adjust a budget, switch mode, switch the watchdog and guard.

**Control has a security boundary that does not move:** the dashboard binds to
loopback, checks request origin on every write, and **never accepts an
executable value over HTTP**. Gate commands stay file-only. "Pause" and "stop"
write a file the supervisor reads; they never take a command from the browser.

---

## 5. The capability map

Every owner point, its decision, its layer, its honest status, and the tickets
that close it. Status is one of **shipped** / **partial** / **missing**.

Every point has at least one ticket. A point with no ticket would be a point
nobody is going to build.

| # | Owner's point | Decision | Layer | Status | Tickets |
|---|---|---|---|---|---|
| V1 | agents share context and findings | D1 | L1+L2+L3 | partial — rules say it; `findings/` and `events.jsonl` landing | #8, #7 |
| V2 | intelligent fan-out, parallelism, rotation | D2, D3 | L1+L2 | partial — rules written; no plan artifact, no rotation record | #30, #31 |
| V3 | chain every instruction without loss, no reminders | D4 | L1+L2 | partial — digest ships; nothing re-injects after compaction | #39, #22 |
| V4 | concise activity indication, icons, observatory | D5 | L2+L3 | partial — event log landing; no status line, no observatory | #7, #14, #15 |
| V5 | orchestration follows the plan and hierarchy | D1, D2 | L1+L2 | partial — documented, unenforced, uncheckable | #33, #30 |
| V6 | owner visibility: progress, achieved, remaining | D16 | L3 | partial — counts only, no per-unit detail | #15, #38 |
| V7 | owner control over work and tool | D16 | L3 | partial — settings editable; no pause/stop/answer | #16 |
| V8 | revive after any stop, no duplicate workers | D8 | L2 | partial — limits and crashes only; hangs and reboots blind | #34, #12 |
| V9 | no conflicts or inconsistency in multi-agent work | D7 | L1+L2 | missing — worktree guidance only | #10, #30 |
| V10 | smart handoff across tools and sessions | D8 | L1+L2 | partial — checkpoint exists; no `plumb handoff` | #23, #39 |
| V11 | usable from every tool, every mode, auto-invoked | D9 | L2 | partial — 4 tools wired, none verified to fire | #35, #24 |
| V12 | decide what it can, escalate what it must, show both | D6 | L1+L2+L3 | partial — decision record landing; no dashboard view | #9 |
| V13 | custom agents and skills auto-included | D13 | L2 | missing — catalog reads package templates only | #18 |
| V14 | interview the owner when intent is unclear | D15 | L1+L2 | partial — rule written; no command | #20 |
| V15 | zero configuration | D9 | L2 | shipped, unproven — no test asserts it | #41 |
| V16 | automatic parallelization | D2 | L1+L2 | missing — nothing knows which units are independent | #30 |
| V17 | persistent execution until verified complete | D9 | L2 | partial — a hung agent looks alive forever | #34, #37 |
| V18 | cost optimization by model routing | D10 | L1+L2 | partial — policy ships inert; tiers unmapped, saving unmeasured | #32 |
| V19 | learn from experience | D14 | L2+L3 | partial — lessons need an agent to remember; no skills | #36, #19 |
| V20 | real-time HUD status line | D5 | L3 | missing | #14 |
| V21 | smart continuation with control levels | D9 | L2 | partial — one dial, two positions | #37 |
| V22 | full ledger detail in the dashboard | D16 | L2+L3 | partial — cost and tokens only, no attribution | #13, #15 |
| V23 | cost limits that actually work | D10 | L2 | partial — enforced only under the watchdog | #11 |
| V24 | periodic cleanup of old state | D11 | L2 | missing | #21 |
| V25 | smart session summary | D16 | L3 | missing — eight files, no page | #38 |
| V26 | notifications to Telegram/Slack/Discord/WhatsApp | D12 | L2+L3 | missing | #17 |
| V27 | a beautiful, capable dashboard with real control | D16 | L3 | partial | #40, #15, #16 |

### Features that live inside the decisions

The table above tracks the twenty-seven points. The decisions themselves commit
to more than those points name, and each of those commitments is a ticket too —
otherwise a promise made in §4 has nobody assigned to it.

| Where | The commitment | Ticket |
|---|---|---|
| §2 | a capability must exist at all three layers, and something must check | #43 |
| §3 P4 | smallest sufficient machinery — over-staffing must be visible | #52 |
| §3 P9 | the owner's layer is untouchable, and that is enforced not assumed | #44 |
| D1 | a worker cannot grant permission on the owner's behalf | #45 |
| D4 | the checkpoint carries the brief, decisions, and claims | #46 |
| D5 | the observatory's efficiency figure and files-touched column | #47 |
| D5 | per-tool detail comes from tool telemetry, never agent narration | #48 |
| D7 | a worktree that is actually ready to work in | #49 |
| D7 | a merge queue that gates every unit and records evictions | #50 |
| D8 | a resuming run classifies the tree before it writes anything | #51 |

---

## 6. Sequencing

Order is chosen so each phase makes the next one cheap. **Nothing here is
delivered until it exists at every layer it needs.**

**Phase 1 — the spine (make agent work observable).** #7, #8, #9.
`events.jsonl` and `plumb event`; the `findings/` contract; `plumb decide` and
the decision record. Everything after this reads from these files.

**Phase 2 — enforcement (make the promises cost something).** #10–#13, #30–#34,
#37. The staffing plan that says which units are independent; claims that refuse
an overlap; rotation recorded with its trigger; routing measured rather than
asserted; the hierarchy checked against what actually ran; revival from every
stop reason, not just usage limits; loop safety with an owner-set persistence
level; wind-down enforced in every mode; a ledger with attribution.

**Phase 3 — surfaces (make it visible).** #14–#17, #38, #40.
Status line and HUD; the dashboard observatory, decisions view, and full ledger;
the one-page session summary; dashboard control actions; notifications; and the
craft pass that makes it worth leaving open.

**Phase 4 — extension (make it the owner's).** #18–#24, #35, #36, #39, #41.
Custom agent and skill discovery; skills as a first-class tier; automatic
pattern extraction; the interview; retention and pruning; the handoff command;
the context chain that survives compaction; the natural-language entry path; and
the promises suite that proves §7 rather than asserting it.

Phases are sequential in dependency, not in calendar. Work inside a phase is
parallel where the units are disjoint (D2).

---

## 7. Definition of done for this vision

The vision is delivered when all of these are simultaneously true:

1. The owner starts governed, multi-agent, multi-day work by typing an ordinary
   sentence into any supported tool, and never repeats themselves.
2. At any moment the owner can see — in the terminal and in the dashboard —
   which agents are live, what each is doing, what it has cost, what is left,
   and what needs them.
3. Every autonomous decision the tool made is listed with its reason and its
   evidence.
4. A run survives a usage limit, a crash, a reboot, and a change of AI tool
   without losing work or duplicating a worker.
5. Two agents never clobber each other's files, because the overlap was refused
   before it happened.
6. A cost ceiling stops work in every mode, and an unmetered run says so.
7. The owner drops in a custom agent or skill and it is in the workflow with no
   other action.
8. `plumb check --gates` is green, and every claim in this document is backed by
   a test that runs in this repository.
