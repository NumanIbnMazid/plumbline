# Orchestration and delegation

> **Obligation:** use the smallest tier that fits; one accountable parent,
> depth ≤ 2; workers return artifacts, never meetings; rotate only at a
> boundary and record why.

Managed by Plumbline.

## Tiers — use the smallest that fits

| Tier | Shape | Use when | Hard limits |
|---|---|---|---|
| **T0** | one agent, one context | a single focused change | — |
| **T1** | parent plus parallel workers | independent research, review, or search fan-out | nesting depth ≤ 2; results merged by the parent |
| **T2** | scripted loop | mechanical batches with objective done-criteria: migrations, coverage backfill, lint debt, dependency bumps | max iterations **and** max cost **and** max wall-clock, all set; completion promise; circuit breaker |
| **T3** | spec-driven units, one worktree each, merge queue | a large multi-unit change with a written spec | units minimise file overlap; evicted units re-enter with conflict context |

Escalating a tier multiplies both cost and failure modes. Most work is T0 or T1.

## Shapes — name the one you are using

A tier says how much orchestration. A shape says what it looks like. Say which
you are using before you start, because the failure modes differ:

| Shape | What it is | Fails by |
|---|---|---|
| **Sequential** | each step consumes the last one's output | one bad early step poisons everything after it — verify between steps, not only at the end |
| **Parallel** | independent work at the same time, merged by the parent | work that was not actually independent: two workers editing one file, or a shared port, database, or fixture |
| **Hierarchical** | one accountable parent, workers beneath it | depth creep — a worker that delegates becomes a second parent, and accountability forks |
| **Router** | classify the request, then hand the whole of it to one specialist | a wrong classification is invisible — the specialist does its job well on the wrong problem |
| **Event-driven** | something reacts to a state change rather than being called | invisibility: nothing shows what fired, or a trigger loops |
| **Critique loop** | one produces, another critiques, repeat | agreement without progress — cap the passes and require each one to change something |

Plumbline is already event-driven in three places, and they are worth
recognising as such: the session hook fires on session start, the watchdog
reacts to a usage limit or a crash, and gates fire on a claim of completion.
Each writes a record — digest, journal line, verification line — because an
event-driven step that leaves no trace cannot be debugged after the fact.

Most work is sequential inside a hierarchy. Reach for parallel when the units
genuinely do not touch, and prefer it over sequential only then. Router is what
the hand-off table in `agents/orchestrator.md` describes: classification, not
decomposition — use it when the work belongs whole to one role.

Two commands make this mechanical rather than remembered. `plumb plan add`
declares what a unit owns and prints which existing units it collides with;
`plumb plan` shows the resulting waves and how many workers each one justifies.
Then `plumb claim <unit>` takes the files at the moment work starts, and
**refuses an overlap with a live claim** — naming the holder, so the answer is
"land that unit first" rather than "good luck". Claims expire, so a crashed
worker cannot hold the tree.

Parallel needs **both** of these, not either:

1. the units touch **disjoint file sets, declared in the plan** before any
   worker starts — "probably independent" is how two workers overwrite each
   other; and
2. the parent can actually read everything that comes back. Four or five units
   in flight is the practical ceiling, because **unread work is unverified
   work**.

A note on emergence. Behaviour nobody designed appears when agents interact
freely and at depth. The defences here are structural rather than clever:
depth ≤ 2, artifacts instead of conversation, one accountable parent, and a
journal that records what happened. Systems that talk more than they write are
the ones that surprise you.

## Loop safety (T2) — all five, every time

`plumb loop -- <command>` supplies all five by construction, which matters
because anyone implementing them by hand gets four: the one people skip is the
circuit breaker, and it is the one that stops a bad night costing a fortune.
`autonomy.persistence` chooses how hard it pushes — `cautious` stops at the
first red gate or A1, `steady` works through a bounded number of failures,
`relentless` continues through anything recoverable. No level removes a ceiling:
what persistence changes is what counts as recoverable.

1. **Completion promise.** A fixed string the agent emits only when the backlog
   is genuinely finished. Exit after at least two consecutive promises: one
   premature promise must not end the run.
2. **Ceilings.** Maximum iterations, cost, and wall-clock. A loop without a
   ceiling is a defect, not a configuration choice.
3. **Circuit breaker.** Three consecutive iterations with no new passing state —
   same failure, no diff, or shrinking tests — stop and escalate. Never retry
   an identical failure blindly; feed the failure context forward or stop.
4. **Context bridge.** Each iteration starts fresh, so progress lives in the
   checkpoint file, never in the loop's memory.
5. **Per-iteration verification.** An iteration that leaves the tree red fixes
   it or reverts before the next one starts.

## Parallel implementation (T3)

- Decompose into few, cohesive units. Declare a dependency only where a real
  code dependency exists. Tests ship inside the same unit as the code.
- One worktree per unit. Units touching the same files land sequentially;
  others may land in parallel.
- Merge queue: rebase onto the integration branch, run the gates, then land or
  evict. An eviction captures the conflict and test context for the re-run.
- Tier the pipeline depth: trivial units skip research and review; large units
  get a plan and an independent review.

A worktree is a fresh checkout, not a fresh machine, and the difference is where
parallel runs actually break:

`plumb worktree new <unit>` handles all of this: it creates the worktree for a
planned unit, copies the untracked files you declare, varies every fixed-number
resource so two units cannot collide, runs the project's setup command, and
reports a failed setup rather than leaving it to look like a code fault.
`plumb check` reports a stash while worktrees are live. The detail behind each:

- **A worktree is not ready to work in.** Dependencies, caches, build output, and
  local databases are not shared with the main checkout, so a unit that skips
  setup fails in ways that look like code faults. Give the project a documented
  setup command in `.plumbline/project/10-stack-and-commands.md` and run it when
  a worktree is created.
- **`.env` files are usually untracked**, so a new worktree has none. Copy them
  from the main checkout rather than reinventing configuration per unit — and
  never commit them.
- **Anything with a fixed number collides.** Dev-server ports, container names,
  database names: two units running the same suite at once will fight over them.
  Vary them per worktree through the environment.
- **`.git` is shared between worktrees.** `git stash` in one is visible in all of
  them, which makes it a genuinely bad idea during parallel work. Commit to the
  unit's own branch instead.
- **Concurrency is limited by review, not by compute.** Four or five units in
  flight is the practical ceiling: past that, the parent cannot actually read
  what came back, and unread work is unverified work.

## The organizational model — own the task from the root

Treat any T1–T3 effort as a small company assembled for one piece of work. Each
role exists **only because it produces a distinct artifact**.

| Role | Here | Artifact |
|---|---|---|
| CEO / board | **the owner** — goals, budgets, every gated decision | prompts, approvals, decisions |
| Engineering lead | **the orchestrator** — exactly one accountable parent per run: refines the prompt, plans, staffs, integrates, reports | plan, checkpoint, status report |
| Researcher | read-only exploration workers | findings, with citations to code and docs |
| Staff engineer | implementers, one per unit or worktree | a branch that passes its gate |
| Design / UX | design-lens reviewers on user-facing work | reviewed states, both themes where relevant |
| QA | verification workers | executed gate evidence |
| Review board | independent reviewers, never the author; multiple lenses on risky work | written verdicts |
| Operations | the machinery itself: gates, checkpoints, watchdog | green gates, live run state |
| Finance | the budget ledger and ceilings | spend records, wind-down at threshold |

Seven of those roles ship as files in `.plumbline/agents/`, so the model is
something you invoke rather than something you re-describe each session:

| Role above | File |
|---|---|
| Engineering lead | `orchestrator` — **the session you are in**, never spawned |
| Researcher | `explorer` |
| Engineering lead, planning | `planner` |
| Staff engineer | `implementer` |
| Review board | `reviewer`, `security-reviewer` |
| QA | `verifier` |
| — (fault isolation) | `debugger` |

`orchestrator` is installed only to the tool-neutral directory, and that is
structural rather than tidy: spawning an orchestrator underneath the
orchestrator creates a second accountable parent at depth three, which is the
shape the next rule forbids. There is exactly one per run, and it is whoever
read the owner's request.

Rules that keep it honest:

- **Delegate artifacts, not meetings.** A worker returns a file: a plan, a diff,
  findings, a verdict. Exchange of artifacts *is* the discussion. No simulated
  standups, debates, or personas chatting — that burns budget and produces
  nothing reviewable.
- **Reporting is upward; findings move sideways.** A worker reports to the
  orchestrator, and the orchestrator reports to the owner — that is the only
  reporting chain. Findings are different: a worker writes them to
  `findings/<role>-<unit>.md` in the run directory **before it returns**, so the
  parent's death cannot orphan them, and another worker may read that file.
  Where the tool lets agents message each other, use it to exchange evidence,
  never as a second reporting line, and record any finding that arrives by
  message in the run so it survives the session.
- **Decisions follow evidence.** Disagreement is settled by tests,
  measurements, or specification text. If evidence cannot settle it, it is an
  owner decision, not a vote among models.
- **Report up one chain.** Workers report to the orchestrator through files;
  the orchestrator reports to the owner. There is no other executive summary.
- **Depth ≤ 2.** Orchestrator, then workers. Middle management multiplies cost
  and loses context without producing an artifact.
- **No department without a deliverable.** Finance and operations exist here as
  machinery, not as staffed agents. Never spawn an agent whose only output is
  commentary.
- **Review independence is structural.** The reviewer must not be the author.
  Self-review is not review.

`plumb orchestration` checks the shape a run actually had against the four rules
above, from the event log: more than one agent acting as orchestrator, a worker
spawned by a worker, a unit reviewed by whoever wrote it, and a handoff that
left no finding behind. It reports and never refuses — these are shapes, a flat
team is a legitimate exception, and a check that blocks work gets silenced
within a week. Findings also appear in `plumb doctor`, because an unread audit
is not an audit.

## Delegating well

A delegate loads this project's rule surface the same way a fresh session does —
that is precisely why the rules live on disk and not in a prompt. What it does
**not** inherit is your conversation. A delegation that omits the specifics
produces a well-governed agent working on the wrong thing.

So a delegation brief carries: the goal in one sentence, the files or area in
scope, what is explicitly out of scope, and what the answer should look like.

- **Size the work.** Too small and coordination costs more than it saves; too
  large and the delegate runs a long way before anyone can tell it is off. A
  unit that produces one clear artifact — a review, a test file, a root cause —
  is the right size.
- **Size the team.** Three focused workers beat five scattered ones. Past a
  handful, coordination and token cost grow faster than throughput.
- **Separate perspectives deliberately.** When several workers examine the same
  thing, give each a distinct lens — correctness, security, test coverage —
  rather than running the same review several times. Redundancy finds the same
  issue twice; diversity finds the second issue.
- **Competing hypotheses beat sequential investigation.** For a fault with no
  obvious cause, have workers pursue different theories and try to disprove each
  other's. Investigating one theory at a time anchors on the first plausible
  answer.

## Rotation — changing role, skill, or model mid-run

Staffing is a decision you revisit, not one you make once. Three things may
rotate, and the discipline is the same for all three: **rotate at a boundary,
never mid-unit, and record why.**

| Rotate | When it helps | What it costs |
|---|---|---|
| **role** | the work turned out to be a different kind of work — a feature became a fault to isolate | a fresh context that must be briefed from files |
| **skill** | the current agent needs knowledge it does not have | cheap: context only |
| **model tier** | the cheap class failed a gate, contradicted itself, or needed a second correction | the point of starting cheap is lost if you escalate on a hunch |

Three legal triggers, and no others:

1. a phase boundary — planning to implementation, implementation to verification;
2. two consecutive failures on the same unit;
3. a gate failure whose cause sits outside the current role's competence.

**Never rotate mid-unit.** Finish the unit, or abandon it explicitly and record
that you did. A half-finished unit handed to a different role or model is how
work gets silently redone — the new worker cannot tell which half it inherited.

Record every rotation with `plumb rotate --kind role|skill|model --to <x>
--trigger <phase|repeated-failure|gate-failure>`. The trigger list is closed on
purpose: "it felt stuck" is how a run ends up on the strongest model for
everything. Rotating a unit that is in flight is refused unless you say
`--abandon` out loud, and `plumb rotate audit` reports the escalation that was
never followed by a passing gate — the one worth learning from, because it cost
more and bought nothing. A tier escalation also gets a line in `budget.jsonl`,
because an unexplained escalation is how a budget disappears without anyone
being able to say when.

## Explicitly rejected

Swarm frameworks built on consensus protocols, trust scoring, and dozens of
simultaneous personas. Independent audits of the popular implementations found
most of that surface non-functional, and it adds exactly the debugging burden an
unattended run cannot absorb. Keep the useful ideas — role separation, file
based memory, cost ledgers — as plain files and plain scripts any tool can read.
