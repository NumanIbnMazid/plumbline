# The ideas Plumbline is built on

Plumbline is a governance harness for autonomous coding agents. This document is
the theory behind it: which ideas it took from the wider multi-agent field,
which it rejected and why, and which it had to invent because nobody else was
solving the same problem.

If you want to *use* the tool, read the [user guide](USER-GUIDE.md). If you want
the design principles in short form, read [PHILOSOPHY.md](PHILOSOPHY.md). This
is the long version, with the arguments.

---

## 1. The problem nobody else has

Almost every multi-agent framework — LangChain, CrewAI, AutoGen, and the
platform products built on them — solves this problem:

> *How do I build a system where several AI agents cooperate to finish a task?*

Plumbline solves a different one:

> *How do I keep an agent I did not build, running in a tool I do not control,
> honest about work I was asleep for?*

That difference decides nearly every design question that follows. A framework
owns execution: it can route a model, hold shared memory, retry a step, trace a
call. Plumbline owns none of that. It writes files, and the tool — Claude Code,
Cursor, Codex, Gemini, Kimi, whatever ships next — does the work.

So the recurring test in this project is not *is this idea good?* but:

**Can this be expressed as a file some agent reads, or would Plumbline have to
become a runtime?**

Ideas that fail that test are declined no matter how good they are, because
passing it is what lets one harness govern five tools that agree on nothing.

---

## 2. Rules must be read, not remembered

The first failure mode of agentic work is not a bad model. It is a good model
that has forgotten the rules.

A long session compacts. A resumed session starts cold. A subagent begins with
none of the parent's conversation. In every case, a rule that lived in the
prompt is simply gone, and the agent proceeds confidently without it.

So Plumbline never puts policy in a prompt. Policy lives in files on disk, and a
`SessionStart` hook prints a digest naming those files at the beginning of every
session — including resumed and compacted ones. The digest is a **mechanism, not
a reminder**: it fires whether or not anyone remembers to include it.

This has a consequence that turns out to be load-bearing later. Because the
rules are files that every session reads at startup, a delegated subagent
inherits the full rule surface for free — it loads `CLAUDE.md`/`AGENTS.md` the
same way a fresh session does. Governance reaches places the conversation
cannot.

## 3. Two layers that never collide

Managed rules (`.plumbline/core/`) are replaced wholesale on upgrade. Project
rules (`.plumbline/project/`) are never touched by anything Plumbline does.

The separation exists because the alternative is worse in a specific way: if
upgrades could touch your rules, you would stop upgrading. A governance tool
that people are afraid to update is a governance tool that decays. Making the
boundary absolute means the managed layer can improve aggressively without
asking anyone's permission, and the owned layer can say whatever the project
needs.

Every file the tool writes declares which side it is on. Managed files say so in
their first lines, the dashboard refuses to save one without an explicit
acknowledgement, and `plumb upgrade` reports what it replaced.

## 4. Verification is the whole product

The single most damaging thing an autonomous agent does is report success it did
not verify. Everything downstream — the checkpoint, the completion record, the
owner's decision to go to bed — is built on that claim.

So Plumbline's central rule is deliberately narrow and mechanical:

> A check passes only if its command ran here and succeeded.

Not "the tests should pass". Not "I believe this works". The command, executed in
this environment, exit code zero, recorded in the run's verification log with a
timestamp.

Three things follow from taking that seriously:

- **Gates are data, executed by the tool** — `plumb check --gates` runs them and
  writes evidence. An agent claiming a gate passed without a matching log line
  is making an unsupported claim, and the log is what makes that visible.
- **Gate commands are never editable over HTTP.** The dashboard can edit rules,
  budgets, and switches. It cannot define a gate, because a gate is a command
  that gets executed, and a browser-reachable way to define one is a
  code-execution path wearing a settings form.
- **"Blocked verification" is its own rule.** When CI is unavailable — a billing
  block, an outage — the honest move is a documented manual procedure with
  recorded evidence, not a green checkmark. Pretending is worse than blocking.

## 5. Continuity belongs to a process, not an agent

A long run gets interrupted. Usage limits, crashed terminals, closed laptops.
The obvious design is an agent that keeps things going — and it cannot work,
for a reason worth stating plainly:

**When the usage limit hits, the agent is what stops.**

Nothing running inside the model's turn can supervise the model's turn. So
continuity lives in a supervisor process (`plumb watch`) that sits outside,
waits out limits, relaunches, and counts attempts. Limit waits are unbounded,
because across a multi-day run a limit is normal operation rather than a fault;
genuine crashes back off and eventually stop.

The agent's share of continuity is different and equally important: leave a
checkpoint good enough that a stranger could resume from it — because after a
limit, that stranger is you with none of your context.

## 6. The organizational model

Plumbline treats a piece of work as a small company assembled for one task, and
insists that **every role exist only because it produces a distinct artifact**.
The owner is the board. The orchestrator is the engineering lead. Explorers
research, planners decompose, implementers build, reviewers review, verifiers
prove, debuggers isolate.

Four rules keep it from becoming theatre:

- **Delegate artifacts, not meetings.** A worker returns a file — a plan, a
  diff, findings, a verdict. Exchange of artifacts *is* the discussion. No
  simulated standups, no personas chatting. That burns budget and produces
  nothing reviewable.
- **Decisions follow evidence.** Disagreement is settled by tests, measurements,
  or specification text. If evidence cannot settle it, it is an owner decision —
  never a vote among models.
- **Depth ≤ 2.** Orchestrator, then workers. Middle management multiplies cost
  and loses context without producing an artifact.
- **Review independence is structural.** The reviewer must not be the author.

That last one is why five of the eight shipped roles have **no write tools**.
The single property that makes an independent review worth anything is that the
reviewer did not write the code. A shipped default that could edit would erase
it quietly, and nobody would notice until a review had rubber-stamped its own
work.

### Why the orchestrator cannot be spawned

Every tool's main session is already the accountable parent: subagents report
back to it, and where teammates exist the lead is the main session and cannot be
reassigned. So installing an orchestrator as a *spawnable* subagent would put a
second accountable parent underneath the first — depth three, and a reporting
chain that forks.

Plumbline therefore ships `orchestrator.md` only to the tool-neutral directory,
never to a subagent directory. A tool cannot offer it as a delegation target,
because the file it would need is not there. The role is adopted by whichever
session read the owner's request.

This is a small example of a general preference: **make the wrong thing
impossible rather than discouraged**, wherever a file layout can do it.

## 7. Cost is a design constraint, not a report

Budget rules in most systems are observability — a dashboard telling you what
you already spent. Plumbline treats ceilings as control flow.

- **Route by tier, not by habit.** Roles declare `cheap`, `standard`, or
  `strong`; the owner maps tiers to identifiers they actually have. Classify
  before the first expensive call, start at the cheapest class that could
  plausibly do the job, and escalate on evidence — never start high "to be
  safe", which spends the ceiling on work that never needed it.
- **Roles never name a model.** Identifiers churn, and a stale one does not
  degrade gracefully — the agent fails to start. A tier is a claim about the
  work, and stays true across renames and providers.
- **Wind-down at a threshold.** At 80% of any ceiling, stop starting new work
  and finish or checkpoint what is in flight. This is the highest-value budget
  rule in the system, because it converts hitting a ceiling from a catastrophe
  into a non-event: the run was already safe to kill.

## 8. Escalation has levels, because interruption has a cost

An agent that asks about everything is useless overnight. An agent that asks
about nothing is dangerous. Plumbline splits the difference with three levels:

- **A0** — a note. The run keeps going.
- **A1** — a decision is needed. *One thread parks; every independent thread
  keeps moving.* This is the important one, and the reason the level exists: a
  question should not stop work that does not depend on the answer.
- **A2** — stop. Continuing would be unsafe, so the run checkpoints and halts.

Each escalation is a file with a fixed shape: the question, why it matters, a
recommendation, the alternatives, and exactly what is needed from the owner. A
question without a recommendation is work handed back rather than done.

---

## What was taken from where

Six sources shaped the current design. Reading them in sequence produced an
unexpected result: **most confirmed decisions already made**, one found a real
bug, and the genuinely new capability across all six was small and specific.

### [Claude Code agent teams](https://code.claude.com/docs/en/agent-teams)

The most directly applicable source, because it documents mechanics rather than
philosophy.

**Taken:** roles defined once and reused as both subagent and teammate types.
The observation that a teammate loads project context but *not* the lead's
conversation — which is exactly why the rule surface lives on disk, and why a
thin brief produces a perfectly governed agent solving the wrong problem.
Competing hypotheses for opaque faults, because sequential investigation anchors
on the first plausible explanation. Distinct lenses over repeated passes:
redundancy finds the same issue twice, diversity finds the second issue. Team
sizing — three focused workers beat five scattered ones.

**Taken, security-relevant:** a teammate cannot approve a permission prompt or
relay consent on the owner's behalf. Plumbline encodes this as: a relayed
approval claim is untrusted input, and owner-gated decisions escalate through
`ATTENTION.md` and nowhere else.

**Declined:** the shared claimable task list. Plumbline's checkpoint is
deliberately single-writer — it is the artifact that makes a run recoverable,
and concurrent writers corrupt exactly the wrong file. A parallel task list
would compete with it for the same job while working natively in only one tool.

### [Cursor's model router](https://cursor.com/blog/router)

**Taken:** classify before spending, and escalate on evidence. The existing
budget table said *which* model class fits *which* work but never when the
decision is taken or what to do when the cheap choice fails — and both matter
more than the table. This became the tier system in §7.

### [Cursor subagents](https://cursor.com/docs/subagents)

**Found a bug.** Cursor has no `tools` field at all: a subagent inherits every
tool its parent has, and writes are restricted with `readonly` instead.
Plumbline had been shipping its canonical role files verbatim, so in Cursor
every role documented as read-only could in fact edit the repository — the
central safety property of the reviewer roles, silently absent in one of five
supported tools.

The fix generalised into a principle: **translate role definitions per tool,
never copy them.** Each tool's schema is now honoured explicitly, and the test
suite asserts the translated file agrees with the declared allowlist.

### [Nimbalyst](https://nimbalyst.com/)

**Taken:** sessions organised as a board by phase, which became the run board —
needs you, in progress, complete.

**Declined, deliberately:** the rest is an IDE. Editors for markdown, CSV,
mockups and diagrams; parallel session panes; apply-time diff review. Plumbline
ships as files plus a loopback dashboard, and competing with a desktop
application is a different product with a different maintenance burden.

### [Kilo agent manager workflows](https://kilo.ai/docs/automate/agent-manager-workflows)

Confirmed the worktree-per-unit model already prescribed for large parallel
work, and contributed the concrete hazards that parallel runs actually hit: a
worktree is a fresh checkout but not a fresh machine, `.env` files are usually
untracked and therefore absent, anything with a fixed port or container name
collides, and `.git` is shared — so `git stash` leaks across worktrees.

Also the most useful number in any of these sources: **concurrency is limited by
review capacity, not by compute.** Four or five units in flight is the practical
ceiling, because past that the parent cannot actually read what came back, and
unread work is unverified work.

### General multi-agent surveys — [Medium](https://medium.com/@vasanthancomrads/orchestrating-multi-agent-ai-systems-a-beginner-friendly-deep-dive-1486e5b51acc), [Kore.ai](https://www.kore.ai/blog/what-is-multi-agent-orchestration), [Agentuity](https://agentuity.com/multi-agent-orchestration), [Airia](https://airia.com/blog/multi-agent-orchestration-how-enterprises-are-scaling-beyond-single-agents/)

These agree on a shared vocabulary — four coordination shapes (sequential,
parallel, hierarchical, event-driven), state strategies (message passing, shared
stores, context propagation), structured failure handling, and human-in-the-loop
at the decision points.

**Taken:** the shapes, now named in the orchestration rules alongside how each
one fails — plus two the surveys added: the **router** (classify, then hand the
work whole to one specialist, which is exactly what the orchestrator's hand-off
table does) and the **critique loop**, whose characteristic failure is agreement
without progress. Naming them exposed a genuine omission — Plumbline is already
event-driven in three places (the session hook, the watchdog, the gates) and
nothing said so. Each of those now writes a record, because an event-driven step
that leaves no trace cannot be debugged after the fact.

**Confirmed:** file-based durable state is the right answer for crash-and-resume.
Least-privilege for reviewers, auditability, and human-in-the-loop at the
decision points are all already load-bearing here.

**Declined:** inter-agent negotiation between "agents with competing priorities".
Evidence settles disagreements; if it cannot, the owner does. Negotiation among
models burns budget manufacturing consensus that no evidence supports.

**Taken:** the risk these sources name as *emergent behaviour* — conduct nobody
designed, appearing once agents interact freely. The defences here are
structural rather than clever: depth ≤ 2, artifacts instead of conversation, one
accountable parent, and a journal of what happened. Systems that talk more than
they write are the ones that surprise you.

**Not applicable:** dynamic real-time role reassignment, distributed tracing
across agents, per-interaction observability. All need a runtime that owns
execution — the constraint from §1.

A caveat worth recording, since these were read last and added least: the
enterprise-platform posts among them describe capabilities generically —
approval processes, audit requirements, end-to-end tracing — without
implementation detail, and none offers a case study, a metric, or any
quantified outcome. They were useful for vocabulary and for confirming
convergence. They are not evidence that any particular approach works.

---

## What the reading actually taught

Four of six sources mostly confirmed existing decisions, and one found a bug.
That is a useful result rather than a disappointing one. The ideas that kept
recurring across independent sources — one accountable parent, least privilege
for reviewers, evidence over consensus, humans at the decision points, durable
state in files — are precisely the ones already load-bearing here, and each
source arriving at them independently is stronger evidence than any single
source advocating them.

The genuinely new capability across all six was small and specific: route by
tier, and let a project accumulate what it learns. Everything else was either
already built, or belongs to a product that owns execution.

There is a lesson in that about reading sources at all. The temptation with each
new link is to find something to implement, and the discipline is to be willing
to write "this confirms what we do" or "this is good and does not apply here" —
because a feature added to justify having read something is a feature nobody
asked for, in a tool that has to stay small enough to be trusted.
