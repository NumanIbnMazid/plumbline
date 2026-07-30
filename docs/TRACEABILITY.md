# VISION → ticket traceability

Every implementable commitment in [`VISION.md`](../VISION.md), mapped to the
ticket that builds it or the code that already did. This file exists so "is
everything ticketed?" is a lookup, not an argument — **an unmapped line in the
vision is a bug in this file: open a ticket for the line, then fix the map.**

Status vocabulary: **landed** (merged, cite the PR) · **shipped** (predates the
vision, exists in `main`) · **open** (the ticket builds it) · **rule landed**
(the L1 text is in `.plumbline/core/`; its mechanism/surface ticket is named) ·
**by design** (a "will not build" statement — nothing to implement).

Built in five passes: the 27 owner points → the decisions' own commitments → a
mechanical extraction of all 151 commitment lines → an implication/dogfood pass
→ this line-audit. Epic: #25.

## §1 — What Plumbline is

| Commitment | Status | Where |
|---|---|---|
| Rules survive the session — read from disk, never memory | shipped | session hooks + digest (`src/lib/context.mjs`, `bridges.mjs`) |
| Durable record: checkpoint, journal, ledger, findings, decisions, events | landed #42 + open | #46 adds the brief/claims to the checkpoint |
| Enforcement — hooks and gates that make a rule cost something | shipped (guard) + open | #56 uses the rest of the tools' hooks |
| Visibility and control: digest, status line, dashboard, notifications | open | #14, #15, #16, #17 |
| The 3am test — a dying session loses nothing | open | #41 proves it end to end |
| Not a swarm / not a chat UI | by design | — |
| Not a model runtime — tiers, owner maps them | open | #32 |
| Not a replacement — degrade, never skip gates | open | #24 degradation ladder |
| Not a wrapper — adopt-then-delete, no dependency on any tool | open | #57 register, #58 gates; argument in `PHILOSOPHY.md` |

## §2 — The three layers

| Commitment | Status | Where |
|---|---|---|
| A capability incomplete until L1+L2+L3, and something checks | open | #43 |

## §3 — Principles

| # | Principle | Status | Where |
|---|---|---|---|
| P1 | files beat conversation | landed #42 | events, findings, decisions |
| P2 | evidence beats assertion | shipped (guard) + open | #56, #41 |
| P3 | one accountable parent, depth ≤ 2 | open | #33 checks the shape |
| P4 | smallest sufficient machinery | open | #52 makes over-staffing visible |
| P5 | interruption is normal | open | #34 every stop reason |
| P6 | owner never learns syntax | open | #35 |
| P7 | autonomy with a paper trail | landed #42 | `plumb decide`; #15 shows it |
| P8 | honest by construction — unknown ≠ zero | lib landed #42 + open | #11 fixes the surfaces |
| P9 | owner's layer untouchable, enforced | open | #44 |
| P10 | degrade, never bypass | open | #24 |

## §4 — Decisions

### D1 — findings and reporting

| Commitment | Status | Where |
|---|---|---|
| Reporting upward and singular | rule landed | `30-orchestration.md`; #33 audits |
| Findings are files, written before returning | landed #42 | `plumb finding`, `findings/`; dashboard listing → #15 |
| Messages carrying findings mirrored into events | rule landed | mechanism landed #42 |
| A worker cannot grant permission for the owner | open | #45 |

### D2 / D3 — staffing and rotation

| Commitment | Status | Where |
|---|---|---|
| T0–T3 tiers; plan declares disjoint file sets | open | #30 |
| Concurrency ceilings by mode, zero after wind-down | open | #55 (policy), #30 (consumes) |
| Practical ceiling ~5, unread work is unverified | rule landed | `30-orchestration.md` |
| Rotation: three triggers, three kinds, never mid-unit, recorded | open | #31; rule landed |
| Tier escalation is a ledger line with its trigger | open | #31 → `budget.jsonl` |

### D4 — one compiled context

| Commitment | Status | Where |
|---|---|---|
| Digest injected, not requested | shipped | session hooks |
| Obligation line per rule file, carried by digest | open | #22; re-injection after compaction #39 |
| Checkpoint carries brief, assumptions, decisions, claims | open | #46 |
| `plumb check` maps every obligation to its mechanism | open | #22 `--obligations` |

### D5 — activity vocabulary

| Commitment | Status | Where |
|---|---|---|
| Fixed verb vocabulary, one writer / many readers | landed #42 | `src/lib/events.mjs` |
| Icons (verbs, roles, health) rendered everywhere from one module | open | #14, #15; icon maps landed #42 |
| Observatory rendering: header, per-agent line, warnings | baseline landed #42 (`plumb hud`) + open | #14 wiring/watch, #15 dashboard |
| `85% efficiency` and `files:N` defined honestly | open | #47 |
| `tools:N` / bottleneck from tool telemetry, never narration | open | #48 |
| Emission at boundaries is an obligation; every turn shows the line | open | #60 |
| Notifications render from the same file | open | #17 via #38's summary |
| Docs and digest name the spine commands | open | #62 (closes #7's unshipped half) |

### D6 — escalate vs decide

| Commitment | Status | Where |
|---|---|---|
| Five-part escalation test; research before deciding | rule landed | `60-attention.md` |
| `plumb decide` with the full field set | landed #42 | validation refuses empty reason/evidence |
| low + expensive flagged as should-have-escalated | landed #42 | `readDecisions`; surfaced by #15 |
| Dashboard Decisions view | open | #15 (inherits #9's dashboard criterion) |

### D7 — conflict prevention

| Commitment | Status | Where |
|---|---|---|
| Declared ownership in the plan | open | #30 |
| Advisory claims, overlap refused, expiry | open | #10 |
| Provisioned worktrees, varied resources, no-stash guard | open | #49 |
| Merge queue: rebase, gate, land or evict with context | open | #50 |

### D8 — handoff

| Commitment | Status | Where |
|---|---|---|
| No tool-specific state in a run — enforced by check | open | #23 |
| `plumb handoff` self-contained brief | open | #23 |
| Goal restated at top of checkpoint and on resume | shipped | checkpoint template, `resumePrompt` |
| Tree classified before resume writes; foreign ⇒ A1 | open | #51 |

### D9 — zero config, natural language

| Commitment | Status | Where |
|---|---|---|
| `plumb init`, no answers, safe defaults | shipped + open | #41 asserts it |
| Auto-invocation via hook; hooks verified to fire | shipped + open | #35 `doctor --hooks` |
| Intent test with examples; over-triggering guarded | open | #35 |
| Three entry modes, same behaviour | open | #35 docs |
| Bounded continuation, owner-held loop control | shipped (watch) + open | #34, #37 |

### D10 — cost

| Commitment | Status | Where |
|---|---|---|
| `plumb spend` — whoever knows, writes | open | #11 |
| Unknown is not zero, on every surface | lib landed #42 + open | #11 |
| Ceilings and wind-down in every mode | open | #11 guard, #55 strictness |
| Routing policy, measured saving | open | #32 |

### D11–D15

| Commitment | Status | Where |
|---|---|---|
| D11 retention config + `plumb prune`, evidence never removed | open | #21 |
| D12 notifications: outbound-only, env secrets, categories, mentions | open | #17 (+ session.start/end via #56) |
| D13 drop-in agents and skills, shadow wins, upgrade never touches | open | #18 (+#44 enforcement) |
| D14 lesson → rule → skill, owner promotes | shipped (lessons) + open | #19, #36 |
| D15 `/plumb-interview` + `plumb interview` | open | #20; rule landed |

### D16 — dashboard

| Commitment | Status | Where |
|---|---|---|
| Progress per unit, goal above | open | #15 |
| Live agents observatory | open | #15 (+#47, #48) |
| Decisions view | open | #15 |
| Attention first, across projects | shipped (view) + open | #16 adds answering |
| Full ledger: model, tool, skill, agent, tokens, cost, duration | open | #13, #15 |
| Diff of what a run changed | shipped | `sendDiff` |
| Control: pause, stop, answer, promote, budgets, switches | shipped (settings/promote) + open | #16 (pause/stop/answer) |
| Security boundary: loopback, origin-checked, nothing executable | shipped | `src/lib/dash.mjs`; #16 preserves |
| Worth leaving open — craft pass | open | #40 |
| Closing a run is one command | open | #61 |

## §7 — Definition of done

| Clause | Proven by |
|---|---|
| 1 ordinary sentence, never repeats | #35 |
| 2 see everything, terminal + dashboard | #14, #15 |
| 3 every decision listed with evidence | #15 (record landed #42) |
| 4 survives limit, crash, reboot, tool change, no duplicates | #34, #12, #23, #51 |
| 5 overlap refused before it happens | #10 |
| 6 ceiling in every mode, unmetered says so | #11 |
| 7 custom agent/skill in the workflow, no other action | #18 |
| 8 every claim backed by a test that runs here | #41 |
