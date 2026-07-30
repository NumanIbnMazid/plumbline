# Philosophy

## The instrument

A plumb line is a weight on a string. It is the oldest instrument in
construction, and it has never been improved, because it cannot be. Hang it and
it tells you which way is down — not from memory, not from the last time someone
checked, but from gravity, now, again.

Masons trusted it for five thousand years for one reason: **it does not
remember. It measures.** A wall built to a plumb line is true whether the mason
is fresh or exhausted, whether it is the first course or the fortieth, whether
anyone is watching.

That is the property autonomous coding agents lack, and the one this project
supplies.

## The problem

An agent that has been working for six hours is not the agent that started. Its
context has been compacted, its earlier reasoning summarised, its instructions
paraphrased through several generations of its own notes. Ask it at hour six what
the rules were and it will tell you — fluently, confidently, and slightly wrong.
Then it will act on that.

Every serious failure of long-running agent work traces back to the same root:
**the agent was navigating by memory instead of by reference.** Rules drift.
Assumptions calcify. A constraint stated once at 9pm is a vague impression by
3am. And unlike a human, the agent has no felt sense of having forgotten.

The usual response is to write better instructions. That does not work, because
the problem is not the quality of the instruction; it is the decay of the
channel. A perfect rule read once still decays.

## The stance

Plumbline takes four positions.

**1. Read, don't remember.** Rules live in files and are read from disk at the
start of every session, every resume, and every recovery from compaction. There
is no privileged moment of instruction. The digest that opens a session is not a
reminder — it is the measurement, taken fresh.

**2. Mechanism over etiquette.** A file that politely asks to be read is a
request, and requests are followed unevenly. A hook that injects the rules into
the session is a mechanism, and mechanisms hold when nobody is watching. Wherever
a tool offers a hook, Plumbline uses it. Where it does not, the entrypoint is
still there — but the difference is named honestly rather than papered over.

**3. Evidence over narrative.** An agent's account of its work is a story it
tells; the files it left behind are what happened. Checkpoints, journals, ledgers,
gate results. If a claim exists only in a conversation, it does not exist. This
is also what makes work resumable: a stranger — a different agent, a different
tool, or you on Monday — can pick up a run from its files alone, because those
files were never a summary of the work. They were the work.

**4. Authority stays with the owner.** The harness never decides what only a
person should decide. It escalates with a recommendation and stops. An
autonomous system that quietly makes irreversible calls is not autonomous; it is
unsupervised. The mode switch, the budget ceilings, the project's own rules — all
of them belong to the owner, and the agent may read them but never edit them.

## What follows from that

**Two layers, never one.** Universal governance is managed and replaceable;
your project's rules are yours and untouchable. They live in separate
directories so that upgrading the first cannot endanger the second. Most
harnesses fail here: they mix vendor policy with project policy, and the first
upgrade forces a choice between staying stale and losing your own work.

**Plain files, no daemon, no database, no cloud.** Any tool can read them. Any
editor can fix them. Nothing rots behind an API. When the harness itself fails,
you are left with markdown and JSON in a directory you understand — the worst
case is legible.

**Wind down before you hit the wall.** A run that stops spawning work at 80% of
its budget turns a hard cut at 100% from a catastrophe into an interruption. The
same discipline applies to usage limits, which arrive on someone else's schedule:
prepare for the cut and the cut stops mattering.

**Structure, not simulation.** Roles exist to produce artifacts — a plan, a
diff, a verdict. Not to hold meetings. An orchestrator with specialised workers
is sound engineering; a dozen agents role-playing a company in a chat log is
theater that bills by the token. Depth is capped at two for the same reason
middle management is suspicious: it adds cost and loses information without
producing anything.

## What this is not

Not a model provider. Not a hosted service. Not a swarm framework. Not a
replacement for judgment. Plumbline does not make an agent smarter; it makes an
agent's work *checkable*, and it keeps the expensive failures — the silent drift,
the lost night, the confident wrong claim — from being possible in the first
place.

A trellis does not grow the vine. It decides which way the vine can go.

## True by construction

The phrase is borrowed from engineering, where it means a property guaranteed by
how a thing is built rather than verified after the fact. A wall built to a plumb
line does not need to be inspected for plumb.

That is the aim here. Not an agent that is asked to follow the rules and usually
does, but a working environment where following them is the path of least
resistance, drifting from them is visible, and the evidence of either is on disk
when you wake up.
