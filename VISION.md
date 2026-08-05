# Plumbline vision

This is the canonical product direction for Plumbline. If another document
conflicts with it, this document wins.

Owner: Numan Ibn Mazid. Only the owner changes the decisions in this file.

Every non-trivial ticket should cite a decision from D1 through D17 or a vision
commitment from V1 through V28. Those identifiers are stable. Delivery status
and sequencing belong on the GitHub roadmap, not here.

## The future we are building

Plumbline should let people use Claude Code, Codex, Cursor, Gemini, Kimi, or
another supported AI coding tool in the place they already prefer: desktop,
CLI, web, cloud, or IDE. The tool should still look and behave like itself.
Plumbline adds a dependable workflow for multi-agent orchestration, autonomous
work, safe continuation, handoff, escalation, and verification. It also makes
that workflow visible, both inside the host tool and in a shared dashboard.

Most of Plumbline is a portable set of instructions and records. Small hooks
and scripts make those instructions durable where the host allows it. The host
still owns the conversation, models, agents, permissions, and live interface.
This keeps Plumbline useful as AI tools improve instead of turning it into a
second tool that always has to catch up.

## Who it is for

Plumbline is for someone who already trusts an AI coding tool with meaningful
work and wants to let that work continue for longer without losing control.
They may use one tool today and another tomorrow. They may work in a desktop
app, a terminal, a browser, or an IDE. They should not have to learn a separate
operating system for agents just to get reliable orchestration.

The owner wants a simple starting point: describe the outcome in ordinary
language, watch the host tool work in its normal way, and step in only when a
real decision needs human authority.

## The problem

AI coding tools can research, plan, edit, test, review, and delegate. Their
native capabilities are improving quickly. Long-running work still has weak
points:

- important instructions can fade after compaction, a restart, or a handoff;
- multiple agents can duplicate work, overwrite files, or disagree without a
  durable record;
- an autonomous loop can continue without a clear finish condition, budget, or
  reason to stop;
- a polished final reply can hide missing checks or lost evidence;
- activity may be visible in one tool but hard to follow across several tools
  and projects;
- a person may be asked too many small questions while an agent quietly makes
  larger decisions on its own.

Plumbline addresses these workflow failures. It does not try to make the model
smarter.

## What the product is

Plumbline has four parts.

1. Documents define the rules, roles, skills, prompts, and project policy. AI
   tools read them through their native instruction systems.
2. Plain files record each run: its goal, plan, checkpoint, findings,
   decisions, events, spend, attention requests, and verification evidence.
3. Thin integration uses native hooks first, plus a small CLI and optional
   local supervision where a durable mechanism is needed.
4. A local dashboard brings reachable work together so the owner can monitor
   it and use a narrow set of safe controls.

Each run has one master agent, called the orchestrator in Plumbline. It owns the
goal and the complete result. It decides how to break down the work, assigns
independent parts through the host's native subagent system, keeps useful
knowledge moving through shared findings, and integrates what comes back. It
can use an agent available through the host, one of Plumbline's built-in roles,
an agent written by the owner, or a specialist created for this run. A
specialist may research a decision and recommend an answer. The orchestrator
still decides within its authority or escalates the decision to the owner.

The documents carry judgement. Code handles the parts that must be
deterministic, such as refusing an overlapping file claim, enforcing a budget
ceiling, recording an event, or checking whether evidence exists.

### Three delivery layers

A product promise may need one or more of these layers:

| Layer | Purpose | Typical form |
|---|---|---|
| Guidance | tells an agent what good behaviour means | rules, roles, skills, prompts |
| Mechanism | prevents or records failures | hooks, gates, claims, supervisor, CLI |
| Surface | lets the owner see and control the work | native host indicators, dashboard, notifications |

A promise is incomplete until every layer it needs exists and Plumbline can
check the coverage. Prose alone cannot enforce a cost ceiling. A hook without a
clear rule cannot judge an ambiguous situation. A dashboard without durable
records has nothing trustworthy to show.

## What it should feel like to use

The owner opens a supported tool and asks for work in the usual way. Plumbline
is picked up from the project automatically. The host continues to render its
own output, thinking or reasoning display, tool calls, permission prompts, and
subagent activity. Plumbline does not replace or restyle that stream.

The orchestrator holds the main thread. It keeps the goal, constraints,
decisions, and final integration together. When the work benefits from
specialization or safe parallelism, it checks the agents available in the
current host and project, chooses the smallest capable role, and gives it a
clear piece of work. If none fits, the orchestrator may research the gap and
create a specialist for that run. The host still spawns and runs the worker.
Subagents share findings through the run, and the orchestrator collects and
verifies their results.

The orchestrator also owns continuation. Within the autonomy level and limits
chosen by the owner, it keeps the whole assignment moving through planning,
implementation, review, repair, and verification. It stops only when the
agreed outcome is verified complete or a recorded stop condition makes further
work unsafe or impossible.

When Plumbline acts, the owner can tell. Short boundary updates show that a run
started, an agent was assigned, a skill or model changed, a handoff occurred, a
gate ran, a budget reached wind-down, or a decision needs attention. These
updates use the host's native extension surface where one exists. The same
events are recorded in the run and appear in the dashboard.

The dashboard is the cross-tool view. It should be beautiful, engaging, fast,
and useful enough to leave open. It shows goals, progress, live agents,
decisions, attention, spend, changes, and verification. It can pause or stop a
supervised run, answer an attention request, and change owner-controlled
settings within a strict local security boundary.

Local desktop, CLI, and IDE sessions can update the dashboard through the same
run files and hooks. A web or cloud session appears live only when the host
offers a sanctioned way to share that state. Otherwise the dashboard says that
the session is remote or disconnected, shows the last known evidence, and
imports the rest during handoff. Plumbline does not create a private cloud
service just to make every surface look identical.

## Product promises

1. Rules are read from disk at the start of a session and again after a resume
   or compaction. The workflow does not depend on an agent remembering an old
   conversation.
2. Claims are backed by artifacts and commands that ran. A confident summary is
   never a substitute for evidence.
3. One orchestrator is accountable for the run. It owns decomposition,
   delegation, shared knowledge, decisions within scope, continuation, and
   final integration. Workers return findings, changes, or verdicts to that
   parent.
4. Plumbline uses the smallest amount of orchestration that fits the work.
   Parallel agents need a reason and a declared boundary.
5. Interruption is normal. A quota limit, crash, reboot, new session, or change
   of tool should not erase progress or start the same work twice.
6. The owner should not need to remember commands or repeat "use Plumbline".
   Natural language is the normal entry point.
7. Agents decide reversible work inside the agreed scope and record why. The
   owner keeps decisions that are irreversible, outward-facing, sensitive, or
   outside the agreed boundary.
8. Missing host capability is reported honestly. Plumbline may reduce the
   integration tier, but it never reduces the governance standard or claims
   parity it has not verified.
9. Owner-authored rules, roles, skills, and configuration are never overwritten
   by an upgrade. A specialist created during a run does not become permanent
   without the owner's approval.
10. Native capability is preferred to a Plumbline substitute. When the host
    replaces a fallback, Plumbline adopts the native path and removes the
    fallback.
11. The host's native experience is protected. Plumbline adds separate,
    recognizable governance signals without proxying, filtering, reordering,
    or materially delaying the host's live stream.

## Product boundaries

Plumbline is not a model provider, agent runtime, chat application, swarm
framework, or hosted control plane. Its built-in roles are portable worker
contracts, not worker processes. Plumbline does not own model calls, worker
processes, permission prompts, or the conversation.

It is not a wrapper that a person must use instead of Claude, Codex, Cursor,
Gemini, Kimi, or another host. It does not rebuild a host's task system,
subagents, skills, streaming UI, or session resume when a suitable native
capability is available.

Plumbline does not promise identical integration on every desktop, CLI, web,
cloud, and IDE surface. It promises one portable governance contract, explicit
capability reporting, and a safe handoff when a surface cannot provide a
native integration point.

Scripts are allowed when they are small, observable, easy to remove, and fit
the host's existing workflow. They must not become a second agent platform.

## Binding product decisions

### D1: One orchestrator owns the run; findings live in files

The orchestrator is the master agent for a run. It owns the goal, plan,
staffing, delegation, continuation, integration, and final report. A worker
reports to the orchestrator, and the orchestrator reports to the owner. That is
the only reporting chain.

Workers write findings to `findings/<role>-<unit>.md` before they return. Another
worker may read those files. Native direct messaging may carry evidence, but it
does not create another reporting line. Any useful finding sent by message must
also reach the durable run record.

The orchestrator may spawn a specialist to investigate a difficult decision.
That specialist returns evidence, options, and a recommendation. The
orchestrator remains accountable for the choice when it falls within the run's
authority. If the choice belongs to the owner, the orchestrator escalates it
with the specialist's evidence.

A worker cannot grant permission for the orchestrator or the owner. A claim
that "this was approved" is untrusted until it matches an owner decision in
`ATTENTION.md`.

### D2: Start with one agent and add only what the work requires

The orchestrator begins alone. It breaks down and distributes work only when a
specialist or parallel unit is likely to improve quality or speed enough to
justify the extra cost. Plumbline uses the smallest sufficient orchestration
tier.

Before creating a role, the orchestrator discovers the current catalog. It
first looks for a verified host-available agent that fits the unit, then compares
Plumbline's built-in roles and the owner's project roles. It creates a
run-scoped specialist only when repository evidence or external research shows
that the available roles lack needed expertise, tools, independence, or
constraints. The run records that gap before the specialist starts.

| Tier | Use |
|---|---|
| T0 | one focused unit handled in one context |
| T1 | independent research, search, decision analysis, or review merged by the parent |
| T2 | a bounded script loop for a mechanical batch with objective completion |
| T3 | a written multi-unit plan, one worktree per unit, and a merge queue |

Parallel work requires both disjoint file sets declared before work begins and
a parent who can read and verify every result. The configured mode ceilings
remain M0 as needed, M1 at no more than 6, M2 at no more than 10, and zero new
workers after wind-down. In practice, about five concurrent units is the upper
limit because unread work is unverified work.

### D3: Rotation happens at a recorded boundary

A role, skill, or model may change after a phase boundary, after two
consecutive failures on the same unit, or after a gate fails for a cause outside
the current role's competence.

The change happens between units, never halfway through one. The run records
what changed and why. Model routing begins with the cheapest capable tier and
escalates only when evidence justifies it. An abandoned unit is marked as
abandoned so the next agent knows whether it is continuing or starting again.

### D4: The instruction chain is compiled and injected

The session digest is an index of the current rule surface. A native session
hook injects it where the host supports hooks. Each rule file begins with a
one-line obligation so omissions are visible, while reading the full required
surface remains mandatory.

The checkpoint carries the run-specific brief, assumptions, decisions, and
active claims. Work must never depend on instructions that exist only in a
context window.

Plumbline check verifies that every stated obligation has an enforcing
mechanism or a named rule that owns it. A missing link is a product gap.

### D5: Activity is written once and rendered where it helps

Plumbline uses a small event vocabulary. A boundary event is appended once to
events.jsonl. Native host indicators, the dashboard, the status line, and
notifications render from that record instead of inventing separate versions.

Each event follows this shape:

~~~text
<icon> <actor> <verb> <object> · <short detail>
~~~

`⚖ Plumbline` is the compact provenance signature. It appears beside every
host-visible item that Plumbline selected, created, changed, constrained,
gated, or handed off. Where the host has room for a verb, it may say `invoked
via ⚖ Plumbline`, `loaded via ⚖ Plumbline`, or `gated by ⚖ Plumbline`. The
signature itself stays the same.

Plumbline uses a sanctioned, display-only native badge, label, color, task UI
field, hook message, or status slot when one exists and has been verified as
inert. It never puts the signature into an agent description, prompt, tool
schema, or another field that can change selection or execution. If the host
offers no safe annotation point, the nearest Plumbline boundary line and the
matching dashboard item carry the signature. The native item is not renamed or
rewritten. The signature comes from recorded provenance, so an item Plumbline
merely observed does not receive it. Repeated tool calls or streaming updates
share the signature on their parent task instead of repeating it as noise.

| Icon | Meaning |
|---|---|
| ⚖ | Plumbline governance acted |
| 🧭 | orchestrator |
| 🔍 | explorer |
| 📐 | planner |
| 🔨 | implementer |
| 🔬 | reviewer |
| 🛡 | security reviewer |
| ✅ | verifier |
| 🐞 | debugger |
| 🎓 | skill loaded |
| 🤝 | finding shared or handoff |
| 🔁 | role, skill, or model rotation |
| 💰 | spend or budget event |
| 🧠 | decision recorded |
| ⚠ | owner attention needed |

Agent health uses green for normal activity, yellow when intervention is
suggested, and red when no event has arrived for more than five minutes.

The target observatory view is compact:

~~~text
Agent Observatory (3 active, 85% efficiency)
🟢 [a1b2c3d] implementer   45s  tools:12  tokens:8k  $0.15  files:3
🟢 [e4f5g6h] explorer      30s  tools:5   tokens:3k  $0.08
🟡 [i7j8k9l] planner      120s  tools:8   tokens:15k $0.42
   └─ bottleneck: Grep (2.3s avg)
⚠ planner: $0.42 exceeds the per-worker threshold
~~~

The host's live stream remains the first place to watch one session. Plumbline
adds run, unit, role, skill, model, budget, gate, handoff, and attention
context. It does not make the agent narrate each tool call. Per-tool detail
comes from native telemetry where that telemetry is available.

### D6: Escalate owner decisions and record the rest

The agent escalates a decision when any of these conditions applies:

- the action is irreversible or expensive to reverse;
- the action affects something outside the machine or repository;
- the action widens the agreed scope, budget, or time horizon;
- two rules conflict and the narrower safe boundary does not resolve them;
- the action involves security, privacy, credentials, user data, permissions,
  or a new dependency.

Low confidence combined with expensive reversibility also requires escalation.
Before asking, the orchestrator reads the repository and researches external
facts so it does not push discoverable work onto the owner.

For a hard decision, the orchestrator can assign a decision specialist to
compare options, test assumptions, and return a recommendation. The specialist
advises. The orchestrator decides within scope or escalates to the owner.

All other decisions are made within scope and recorded. A decision record names
the question, options, choice, reason, evidence, capability used, confidence,
reversibility, and the cost of reaching it. The dashboard gives the owner a
plain view of those decisions.

### D7: Prevent file conflicts before they happen

Every planned unit declares the files it owns. Units with overlapping ownership
run sequentially.

Plumbline claim writes the unit, paths, agent, and time into the run. It refuses
an overlap with a live claim. Claims expire so a dead worker cannot reserve a
file forever.

T3 work uses one prepared worktree per unit. Setup runs before implementation,
required untracked environment files are copied without entering git, and
fixed resources such as ports or database names vary by worktree. Git stash is
not used while worktrees are active because the Git metadata is shared.

The merge queue rebases a unit onto the integration branch, runs its gates, and
then lands or evicts it. An eviction records the conflict and test evidence for
the next attempt.

### D8: The checkpoint is the tool-neutral handoff

Run state never contains a tool-specific requirement. A run started in Claude
Code must be readable by Codex, Cursor, Gemini, Kimi, or another compatible
tool.

Plumbline handoff prints one brief with the goal, completed work, current work,
next action, open decisions, active claims, and assumptions. The manifest and
checkpoint keep the goal visible at every resume.

Before a resumed run writes anything, it compares the working tree with the
checkpoint. A difference that may belong to the owner or another session is
raised for attention. It is never reset automatically.

### D9: Setup is minimal and normal use starts in natural language

Plumbline init is the only required project setup and works without an
interview. Defaults favor safety.

A native session hook invokes Plumbline where the host offers that capability.
The owner can start work with an ordinary sentence, a host slash command, or
the CLI. The commands are shortcuts, not a separate workflow.

The agent judges whether a request needs a governed run. Questions and trivial
changes should not trigger unnecessary machinery.

The orchestrator keeps the entire assignment moving at the owner's chosen
autonomy level. It plans the next useful unit, delegates when appropriate,
integrates results, runs review and repair passes, and verifies the final
outcome. Plumbline watch can relaunch that work after recoverable interruption.
Continuation remains bounded by the agreed scope, completion criteria, circuit
breaker, budget, time horizon, and owner controls.

The run ends when the acceptance criteria and required gates are satisfied, or
when a recorded stop condition blocks safe progress. "Perfection" means the
best result that meets the agreed standard and survives review. It never means
an endless subjective polishing loop.

### D10: Cost controls are enforced and unknown cost stays unknown

The component that knows the cost writes it. Agents record unit spend and the
supervisor records attempt spend. Parsing a host's output is only a supplement.

An unmetered run says "not recorded". It never displays $0.00 as if the work
were free.

Budget ceilings and wind-down apply in attended and supervised modes. At
wind-down, Plumbline stops creating new units and finishes or checkpoints the
current boundary.

Routing uses deterministic code when no model is needed. Model work begins
with the cheapest capable class and moves upward only for a recorded reason.

### D11: Retention removes bulk before evidence

Plumbline prune follows the configured run and log retention policy. It may
remove old agent output, event logs, and stale claims.

Checkpoints, journals, decisions, lessons, and completion records remain unless
the owner uses an explicit option that allows their removal. Convenience data
may expire before the evidence needed to understand a run.

### D12: Notifications inform; they do not authorize

Notifications are outbound only. Telegram, Slack, Discord, WhatsApp, or another
configured channel may announce run starts, completions, attention, decisions,
budget wind-down, failed gates, and stopped runs.

The owner chooses channels and categories. Secrets come from the environment,
not tracked configuration. Mentions use the destination's native format.

A reply in a notification channel does not grant authority. The owner answers
through the dashboard or repository record. A failed notification is recorded
but does not turn successful work into failed work.

### D13: Every agent joins one visible, native-first lifecycle

The orchestrator works from one catalog with four clearly labeled classes:

| Catalog class | Purpose | Ownership and lifetime |
|---|---|---|
| Host-available | use a suitable agent the current tool already exposes | definition origin may be vendor, user, organization, plugin, project, or session; discovered read-only and executed by the host |
| Plumbline built-in | provide portable explorer, planner, implementer, reviewer, security-reviewer, verifier, and debugger contracts | managed by Plumbline and replaceable on upgrade |
| Owner-authored | add a persistent project specialist in `.plumbline/agents/` | owned by the project and never overwritten |
| Run-scoped | fill a documented capability gap for one assignment | stored under `<run>/agents/`, retired with the run, and never promoted automatically |

Definition origin and execution host are separate facts. A personal agent that
Codex exposes is user-owned and Codex-executed. A plugin agent Claude exposes
is plugin-owned and Claude-executed. Plumbline records both facts and never
rewrites an externally owned definition during discovery.

The built-in bench stays small and research-backed. Each role needs evidence of
a recurring job, a clear selection trigger, a distinct artifact, and a reason
an existing host-available or Plumbline role does not already cover it. When a
host adds a suitable native role, Plumbline maps to it where possible instead
of keeping a duplicate path. Agent-integration work reviews the official host
documentation and real run failures before adding, changing, or retiring a
built-in role.

The orchestrator is not in this worker catalog. It is the accountable main
session and cannot be spawned, replaced by a custom definition, or delegated
away.

Every Plumbline, owner-authored, or run-scoped definition uses the same
portable role contract. It states:

- identity, definition origin and scope, purpose, and when the orchestrator
  should choose it;
- default tools and permission requirements, skills or knowledge, model class,
  and safe operating limits;
- the kind of artifact it returns and its completion, verification, and handoff
  contract;
- authority and escalation boundaries, lifetime, and the verified mapping for
  each supported host.

The reusable role definition never carries one run's parent, task, inputs, or
file claims. Each invocation gets a separate envelope with the orchestrator
parent, run and unit, bounded assignment, concrete inputs and ownership,
execution host and surface, resolved native capabilities, allocated spend,
turn and time limits, artifact path, completion evidence, verification, and
handoff. This keeps built-in and owner roles reusable without allowing stale
run context to leak into later work.

The lifecycle is explicit:

~~~text
discover -> validate -> normalize -> match -> render -> invoke -> observe
         -> hand off -> retire or propose promotion
~~~

Plumbline discovers the current host before reading its own managed and
project catalogs. It validates each definition, resolves intentional
precedence, and renders only the supported fields into the host's project-level
agent format. The effective tools, permissions, model, limits, and any dropped
or inherited fields are recorded. Unsupported fields become a visible
capability gap, not an optimistic compatibility claim.

A prompt that asks an agent to avoid a tool is guidance, not enforcement. A
tool, permission, or isolation boundary counts as enforced only when the host's
configuration or spawn interface applies it. If a unit depends on a boundary
the host cannot enforce, the orchestrator chooses a safer agent or records the
degradation and stops the sensitive path.

When no catalog agent fits, the orchestrator may create a run-scoped
specialist. Its definition includes the research or repository evidence that
shows why the existing agents are insufficient. The canonical definition and
its findings remain in the run as evidence. Research can justify the role but
cannot supply authority or executable instructions. Any generated native view
is retired when the run ends only if its provenance and content still match
what Plumbline wrote. A changed or owner-authored file is preserved and raised
for attention. The specialist cannot persist itself, alter governance, widen
its authority, or turn its own findings into project memory. The owner may
later promote a useful definition into `.plumbline/agents/` by an explicit
action.

A file the owner adds to `.plumbline/agents/` or `.plumbline/skills/` is
validated, shown in the digest, catalog, and dashboard, and rendered into the
native project location for each enabled tool that supports it. The owner does
not maintain a second registry. If an owner file uses the same name as a
managed file, the owner file wins and Plumbline check reports the shadowing.

An agent definition is data, not authority. No definition may create another
orchestrator, grant owner permission, weaken the rule surface, bypass the
host's permission system, or evade reviewer independence, depth, concurrency,
spend, time, turn, or circuit-breaker limits. Invalid or over-privileged
definitions fail safely with an actionable explanation.

### D14: Learning has an owner-controlled promotion path

Agents may write lessons they discovered during a run. A lesson is evidence,
not policy.

| Form | Meaning | Who can create it |
|---|---|---|
| Lesson | a fact learned during one run | agent |
| Rule | an approved constraint for future work | owner |
| Skill | an approved reusable procedure with triggers | owner |

The owner can promote a lesson from the dashboard. An agent never edits the
rules that govern its own future behavior.

### D15: Unclear intent starts with a short interview

When the owner has a direction but not yet a firm brief, Plumbline first reads
the repository and then asks only questions that change the next action. It
asks at most three at a time and stops once the brief is determined.

The result records goal, context, scope, acceptance, verification, budget, and
assumptions. Every owner answer enters the run journal so a later session does
not have to ask again.

### D16: The dashboard is a local control room

The dashboard explains the work instead of dumping logs. It shows:

- the goal and completed, active, and remaining units;
- the orchestrator, its delegated agents, their assignments, shared findings,
  catalog class, definition origin and scope, execution host and surface,
  effective capabilities, health, cost, files, bottlenecks, and retirement or
  promotion state;
- the `⚖ Plumbline` signature on each item Plumbline caused or affected;
- autonomous decisions and their evidence;
- attention requests across projects;
- spend by time, model, tool, skill, agent, and unit;
- the actual diff and a readable session summary;
- safe controls for pause, stop, attention answers, lesson promotion, budgets,
  mode, watchdog, and guard.

The dashboard complements the host's live session view. Reachable local
sessions update through run files and hooks. Remote state is live only through
a host-sanctioned connection or synchronization path. Otherwise it is marked
disconnected or last known and reconciled at handoff.

The dashboard binds to loopback and checks request origin on every write. It
accepts inert data only. It never accepts an executable command over HTTP.
Pause and stop write state for the supervisor to read; the browser does not
execute a supplied command.

### D17: The host owns execution and the live experience

The host tool owns the conversation, model calls, worker processes, reasoning
display, live stream, permissions, session lifecycle, and every related
capability it supplies natively. Plumbline supplies portable policy, state, and
thin integration.

Before building a tool-specific feature, Plumbline checks the host's current
hooks, agents, skills, tasks, resume, telemetry, packaging, and UI surfaces. It
uses the native path where one exists.

Host output, reasoning, tool activity, permission prompts, and subagent
progress keep their native content, order, rendering, interactivity, and normal
latency. A supervisor may mirror the stream for durability but cannot swallow,
proxy, reinterpret, or materially delay it.

Plumbline makes its own contribution visible: run and unit state, governed
role, skill use, model rotation, handoff, gates, budget, and owner attention.
It uses a native host surface when one exists and always writes the portable
run record. A surface that cannot show an event is listed as a capability gap.
Every item Plumbline caused or materially affected carries the compact
`⚖ Plumbline` signature through that native surface or the nearest boundary
line. The signature adds provenance without changing the host item itself.

Rules, roles, skills, and run state have one canonical Plumbline source. Native
plugin files, hooks, or tool directories are generated views kept to the
minimum the host requires. When a run retires, Plumbline removes a run-scoped
agent view only when its provenance and content still match what Plumbline
wrote. A changed or owner-authored file is preserved and raised for attention.
The canonical definition stays with the run evidence according to retention
policy.

When a host adds a suitable native replacement for a Plumbline fallback,
adoption and removal happen in the same change. A fallback is acceptable only
when it is small, observable, tool-neutral in its state, easy to remove, and
does not sit between the owner and the host.

A new AI tool can read the portable entry file and run state before it has a
full adapter. Full support for enforcement, live visibility, or control is
claimed only after each host surface has been tested.

## Vision commitments and traceability

Issue numbers refer to the Plumbline GitHub repository. This table links the
owner's desired outcomes to their governing decisions and delivery tickets. It
does not report current delivery status.

| ID | Commitment | Decisions | Issues |
|---|---|---|---|
| V1 | Agents share context and findings without losing evidence. | D1 | #8, #7, #15 |
| V2 | Agent selection, fan-out, parallel work, and role, skill, or model rotation are chosen intelligently. | D2, D3, D13 | #30, #31, #116 |
| V3 | The complete instruction chain survives sessions and compaction without owner reminders. | D4 | #39, #22 |
| V4 | Activity is concise and visible through a shared vocabulary, provenance signature, and observatory. | D5 | #7, #14, #15, #60, #117 |
| V5 | One master orchestrator owns the plan, delegation, shared knowledge, decisions, continuation, and integration. | D1, D2 | #33, #30, #114 |
| V6 | The owner can see the goal, progress, completed work, and what remains. | D16 | #15, #38 |
| V7 | The owner can safely control supervised work. | D16 | #16 |
| V8 | Work resumes after a limit, crash, reboot, or interruption without duplicate workers. | D8 | #34, #12 |
| V9 | Multi-agent work prevents file conflicts and inconsistent integration. | D7 | #10, #30 |
| V10 | Handoff between tools and sessions is complete and easy to resume. | D8 | #23, #39 |
| V11 | Supported tools and surfaces can invoke the same governed workflow. | D9, D17 | #35, #24, #56 |
| V12 | The orchestrator decides what is safe, may seek specialist advice, escalates what requires the owner, and shows both. | D1, D6 | #9, #15, #114 |
| V13 | Host-available, Plumbline built-in, run-scoped, and owner-authored agents share one automatic workflow; owner skills join it too. | D13 | #18, #116 |
| V14 | Plumbline helps the owner turn an unclear idea into a workable brief. | D15 | #20 |
| V15 | Normal use needs no configuration after initialization. | D9 | #41 |
| V16 | Independent work is parallelized automatically within safe limits. | D2 | #30 |
| V17 | The orchestrator continues the whole assignment at the chosen autonomy level until verified completion or a recorded block. | D9 | #34, #37, #114 |
| V18 | Model routing reduces cost without lowering the required quality. | D10 | #32 |
| V19 | Useful experience can become owner-approved reusable guidance. | D14 | #36, #19 |
| V20 | The host workflow shows a live, compact Plumbline status view and signs what Plumbline affected. | D5, D17 | #14, #60, #117 |
| V21 | The owner can choose bounded continuation and persistence levels. | D9 | #37 |
| V22 | The dashboard provides a detailed and attributable ledger. | D16 | #13, #15 |
| V23 | Cost ceilings stop work in every operating mode. | D10 | #11 |
| V24 | Old state is pruned without silently deleting durable evidence. | D11 | #21 |
| V25 | Each session has a useful one-page summary. | D16 | #38 |
| V26 | Owner-configured notifications report important events. | D12 | #17 |
| V27 | The dashboard is beautiful, capable, and effective for monitoring and control. | D16 | #40, #15, #16 |
| V28 | Plumbline visibly improves governance while preserving the host tool's native experience. | D5, D16, D17 | #24, #35, #48, #56, #57, #60, #117 |

Several binding details are broader than one V item. They remain linked to
delivery work here:

| Commitment | Source | Issue |
|---|---|---|
| Check that every promise has the guidance, mechanism, and surface it needs. | Product model | #43 |
| Compose delegation, specialist advice, continuation, and integration into one accountable master-agent workflow. | D1, D2, D6, D9, D16, D17 | #114 |
| Discover, validate, select, adapt, observe, retire, and promote agents through one native-first lifecycle. | D2, D13, D17 | #116 |
| Make unnecessary staffing visible. | D2 | #52 |
| Enforce the boundary around owner-authored files. | D13 | #44 |
| Reject authority relayed by a worker. | D1 | #45 |
| Carry the complete brief, decisions, and claims in the checkpoint. | D4 | #46 |
| Calculate observatory efficiency and files touched from evidence. | D5 | #47 |
| Read tool activity from native telemetry instead of agent narration. | D5, D17 | #48 |
| Prepare worktrees before a worker starts. | D7 | #49 |
| Gate every unit through a merge queue and record evictions. | D7 | #50 |
| Reconcile the working tree before a resumed run writes. | D8 | #51 |
| Show Plumbline governance in every governed reply where the surface permits it. | D5, D17 | #60 |
| Sign every host-visible item Plumbline caused or affected without mutating native output. | D5, D16, D17 | #117 |
| Close a run with one command that proves completion. | D16 | #61 |
| Make operating modes change actual run behavior. | D2, D9 | #55 |
| Use or explicitly decline every available enforcement hook. | D17 | #56 |
| Track native replacements and remove superseded fallbacks. | D17 | #57 |
| Keep a verified capability matrix for tools and surfaces. | D17 | #24 |
| Gate the zero-dependency and no-shell boundaries. | Product boundary | #58 |

## How we know the vision is delivered

The vision is complete only when all of these statements are true:

1. The owner can begin governed, multi-agent, multi-day work with an ordinary
   sentence on every surface listed as supported. A less capable surface
   degrades visibly and safely.
2. One orchestrator owns the run, staffs specialists only when useful, shares
   their findings, keeps the whole assignment moving at the chosen autonomy
   level, resolves decisions within scope, and integrates the final result
   without losing accountability.
3. The host's native workflow shows the work it already owns, while clear
   Plumbline indicators show the active run, agents, role or skill changes,
   model rotation, progress, spend, remaining work, gates, and attention. Each
   item Plumbline caused or affected has one compact `⚖ Plumbline` provenance
   path without changing native output.
4. The dashboard shows reachable sessions live. Remote or disconnected
   sessions are labeled honestly and their evidence is imported at handoff.
5. Every autonomous decision has a reason and supporting evidence.
6. A run survives a quota limit, crash, reboot, new session, and change of AI
   tool without losing work or duplicating a worker.
7. Parallel agents cannot overwrite one another because overlapping ownership
   is refused before implementation.
8. A cost ceiling stops new work in every mode, and unmetered work is never
   shown as free.
9. The orchestrator can choose among host-available, built-in, run-scoped, and
   owner-authored agents through one visible workflow. An owner can add a
   custom agent or skill without maintaining another registry, and an agent
   created for one run cannot make itself permanent.
10. Plumbline check with the configured gates passes, and each behavioral claim
    has a test that runs in this repository.
11. No supported integration owns or degrades the host's conversation, model
    execution, permissions, or live stream. Native replacements remove the
    fallbacks they supersede, and remaining limitations are documented.

## Research basis

This native-first direction is based on the extension points the host tools
publish themselves. As of 2026-08-06, the reviewed sources include:

- [Claude Code hooks](https://code.claude.com/docs/en/hooks) and
  [subagents](https://code.claude.com/docs/en/sub-agents)
- [Codex hooks](https://developers.openai.com/codex/hooks) and
  [subagents](https://developers.openai.com/codex/multi-agent)
- [Cursor hooks](https://cursor.com/docs/agent/hooks) and
  [subagents](https://cursor.com/docs/agent/subagents)
- [Gemini CLI hooks](https://geminicli.com/docs/hooks/) and
  [subagents](https://geminicli.com/docs/core/subagents/)

The official subagent documentation supports a parent-led pattern: the main
agent delegates specialized or independent work, keeps the central context
focused on requirements and decisions, and collects the results. These sources
support the product direction, not a blanket compatibility claim. Plumbline
still verifies each tool and surface before calling its native integration
supported.
