# Plumbline philosophy

## Why the name

A plumb line does one simple job. You hang it, let it settle, and check the
wall against it. It does not rely on yesterday's measurement.

That is the useful idea behind this project. An AI agent can begin a session
with clear instructions and gradually drift as the conversation grows,
compaction rewrites earlier context, or another session takes over. The agent
may sound just as certain after losing a detail. Plumbline gives it something
outside the conversation to check again.

## The motivation

I do not want to replace the AI tools I already use. Claude, Codex, Cursor,
Gemini, Kimi, and the tools that follow will keep adding better models,
subagents, skills, hooks, session handling, telemetry, and interfaces.
Plumbline should make those tools easier to trust during serious work without
making them feel less like themselves.

The project therefore starts with instructions and documents. They describe how
to plan, when to delegate, how long to continue, what evidence to keep, when to
ask the owner, and how another session can take over. The host tool reads and
acts on that guidance through its own systems.

Some rules need machinery. A budget ceiling cannot depend on goodwill. Two
agents should not be allowed to claim the same file and hope for the best. A
crashed session needs a checkpoint outside its context window. Plumbline uses
small hooks, gates, scripts, and optional local supervision for those jobs.
They support the workflow without becoming another agent runtime.

## The beliefs behind the product

### Read the rule again

Long-running work should not depend on remembered instructions. Rules live in
files and are read at session start, resume, and recovery from compaction. The
run checkpoint carries the current brief and open work.

This is intentionally repetitive. Reading the current source again costs less
than recovering from a confident decision based on a stale summary.

### Give checkable rules a mechanism

Prose is good for judgement. It can explain when a decision is sensitive, how
to choose an orchestration tier, or what a useful handoff contains. Code is
better for a boundary that has an exact answer.

Plumbline uses both. A hook can inject rules. A claim can refuse a file
collision. A gate can check that a command ran. A supervisor can stop at a
budget ceiling. The written rule explains why the mechanism exists and what to
do when the situation is ambiguous.

### Keep evidence outside the conversation

An agent's final account is useful, but it is not enough. The checkpoint,
findings, decisions, event record, ledger, diff, and gate output show what
happened.

Files also make the work portable. A different agent, tool, or person should be
able to resume from the run directory without reconstructing the night from a
chat transcript.

### Leave authority with the owner

Agents should make ordinary, reversible decisions inside the agreed scope. If
they ask about every detail, autonomy becomes another form of supervision.

The master agent remains accountable for the entire assignment. It may ask a
specialist to study a decision, compare options, or challenge an assumption.
That specialist advises the master agent. It does not create a second authority
chain.

The boundary matters more than the volume of decisions. Irreversible,
outward-facing, sensitive, or scope-changing choices belong to the owner.
Plumbline records the decisions an agent makes and gives the owner a clear
place to answer the ones it cannot make.

An agent can propose a new rule or skill after learning something useful. It
cannot promote that proposal into its own future instructions. The owner
controls the rule surface, budgets, modes, and permissions.

### Stay beside the host tool

Plumbline should not sit between the person and the AI tool. It does not need
to own the chat, model calls, permission prompts, or live output. Those are the
host's job.

This choice is practical. Host tools are changing quickly and have direct
access to their own models and interfaces. Rebuilding their features would
slow down adoption and create a second implementation to maintain. Plumbline
instead uses native hooks, subagents, skills, telemetry, and status surfaces
where they are available.

The native stream stays native. Plumbline can add a separate sign that a run
started, a worker was assigned, a skill changed, a gate failed, or the owner is
needed. It should never hide, reorder, restyle, or materially delay what the
host already shows.

### Bring a bench, not another runtime

Native subagents should be the first choice when they fit. They know their own
host, inherit its improvements, and appear in the interface the owner is
already watching. Plumbline should not hide them behind a competing worker
system.

Native catalogs will never cover every project. Plumbline therefore brings a
small bench of dependable roles for exploration, planning, implementation,
review, security review, verification, and debugging. These are job
descriptions that the host can run, not processes that Plumbline owns. The
project owner can add specialists of their own, and those agents should appear
in the same catalog without another registration step.

A role earns a place on that bench through research and repeated need, not a
clever title. Before adding one, Plumbline should check the current native
catalogs, official host capabilities, and failures from real runs. If the host
now offers the right specialist, Plumbline should use it instead of preserving
a duplicate.

Sometimes the right specialist does not exist yet. The master agent may study
the work, explain the missing capability, and create a focused agent for that
run. That freedom needs a firm edge. The temporary agent gets one parent, one
bounded assignment, the least access it needs, a required handoff, and a clear
end. It cannot make itself permanent. If it proves useful beyond the run, the
owner decides whether to keep it.

This gives the system room to adapt without letting improvised prompts turn
into hidden architecture.

### Keep the durable state plain

The work record uses readable files rather than a required Plumbline cloud or
database. That lets desktop tools, CLIs, IDEs, and people inspect the same
state. It also leaves a useful record when a particular integration fails.

Plumbline may run an optional local supervisor for unattended work and a local
dashboard for monitoring. Neither changes who owns the model session. Remote
sessions appear live in the dashboard only through a connection the host
supports. Otherwise Plumbline labels the gap and reconciles the evidence at
handoff.

### Adopt the native feature and remove the fallback

A fallback can be useful while a host lacks a capability. It should remain
small and easy to remove.

When the host provides a suitable native feature, Plumbline should use it and
delete the old substitute in the same piece of work. Keeping both paths feels
safer in the moment, but it creates permanent compatibility work and makes
behavior harder to explain.

## What this means in practice

Governance has two ownership layers. Plumbline maintains universal rules and
roles. The project owner maintains project rules, custom roles, skills, and
configuration. An upgrade can replace the first layer but cannot rewrite the
second.

The agent catalog makes that ownership visible. An agent available through a
host may belong to the vendor, the user, an organization, a plugin, or the
project. Plumbline labels that origin separately from the host that executes
it. It also labels roles supplied by Plumbline, persistent roles written by the
owner, and temporary specialists created for one run. They share a portable
contract for purpose, scope, access, limits, evidence, and handoff. The host
may express that contract differently or support only part of it. Plumbline
records the difference instead of pretending the behavior is identical.

Multi-agent work has one accountable master agent, called the orchestrator. It
owns the goal, breaks the assignment into useful units, staffs specialists,
shares their findings, resolves decisions within scope, and integrates the
whole result. Workers exist to return an artifact such as research, a plan, a
change, or an independent verdict. They do not simulate meetings. Parallel
work is used only when ownership is disjoint and the orchestrator can verify
every result. The orchestrator itself is never a spawnable role in the catalog.

The orchestrator owns continuation as well as delegation. At the autonomy level
the owner chose, it keeps the full assignment moving through implementation,
review, correction, and verification. It should not stop because one unit
finished or one agent returned. It stops when the agreed outcome is verified,
a budget or safety boundary is reached, or a genuine blocker requires the
owner.

Autonomous work stays bounded. Loops have a completion condition, cost and time
ceilings, a circuit breaker, a checkpoint between attempts, and verification.
The system prepares for interruption instead of treating a long uninterrupted
session as normal. "Perfect" work means it meets the agreed acceptance criteria,
passes its gates, and survives review. It is not permission to polish forever.

Visibility should reduce uncertainty, not add noise. The host remains the best
place to watch one live session. Plumbline adds the governance facts the host
does not know and gives the owner a dashboard for work that spans tools,
sessions, and projects.

The owner should never have to guess whether Plumbline had a hand in something.
An agent it selected, a skill it loaded, a model it changed, or a gate it ran
gets one small `⚖ Plumbline` signature. The mark belongs on the native item
when the host provides a proper place for it. Otherwise it appears in the
nearest Plumbline status line and in the dashboard. It is provenance, not a
watermark, so it does not belong on work Plumbline merely watched.

Honesty is a product behavior. Unknown cost is shown as unknown. A hook that
cannot run on a web surface is named as unavailable. A test is reported as
passing only after it ran successfully. A disconnected session is not drawn as
live.

## The tradeoffs

This approach will not produce identical integration everywhere. A desktop app
may expose hooks and live subagents that its web version does not. A newly
released tool may begin with instruction-file support and gain deeper
integration only after its extension points have been tested.

Plumbline also gives up the control that comes with a full wrapper. It cannot
promise a custom rendering for every host event or silently repair every host
limitation. That is deliberate. Preserving the original tool and adopting its
new features quickly matter more than making every surface look uniform.

Plain files and local processes are less convenient for a live remote dashboard
than a hosted service would be. The project accepts that limit rather than
creating a private cloud dependency that changes its nature.

## The standard

If Plumbline is working, the AI tool still feels like the tool the owner chose.
The added workflow is easy to see and easy to inspect. One orchestrator keeps
the complete assignment moving, uses specialists where they help, and remains
accountable for the result. Work can continue without constant supervision,
stop at the right boundaries, survive a change of session or tool, and leave
enough evidence for another person or agent to understand exactly what
happened.
