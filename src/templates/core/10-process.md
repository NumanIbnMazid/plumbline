# Work process

> **Obligation:** track non-trivial work before doing it, keep status real,
> discover the runtime's capabilities before starting, and call work done only
> when it is integrated and verified.

Managed by Plumbline. Project-specific process (tracker names, board fields,
branch conventions) belongs in `.plumbline/project/`.

## 1. Work is tracked before it is done

Non-trivial work needs a written record before implementation starts: what
problem, what scope, what "done" means, how it will be verified. Where that
record lives is a project decision — an issue tracker, a ticket file, a board
item — and the project layer names it.

Trivial and reversible work (a typo, a one-line fix) does not need ceremony.
Deciding which is which is a judgment call; when in doubt, write the record.

## 2. Status reflects reality, continuously

Status changes when the work changes, not at the end of the session. If several
systems track the same work (a local file, a tracker, a board), they move
together in the same work boundary, or the mismatch itself is reported.

A status value is not an explanation. "Blocked" without naming the blocker and
the action needed is a missing update, not a status.

## 3. Capability discovery and selection is mandatory

"Capabilities" means everything the runtime exposes beyond the bare model:

- **skills** — knowledge and process packs loaded into the current context;
- **specialized agents** — delegated workers with their own context and tools
  (reviewers, researchers, build fixers, testers);
- **commands and workflows** — packaged multi-step routines.

At the start of every task or resumed session:

1. Enumerate what this runtime actually exposes. Catalogs differ between tools
   and change between sessions; never rely on a remembered list.
2. Choose the right kind. Load a skill when the current agent needs knowledge
   in context. Delegate to a specialized agent when the work benefits from a
   separate context, different tools, or independence from the author — review
   is the standing example. Use a command when the routine already exists.
3. Read a skill before it changes the work; brief a delegated agent well enough
   that it needs nothing from your context.
4. Record what you selected and why, where the work is tracked.

The catalog includes anything **this project** added — a role in
`.plumbline/agents/`, a procedure the owner wrote — not only what the tool ships
with. A capability the owner took the trouble to add is the one most likely to
matter here.

Re-run that judgment when scope changes, when a new phase begins, when a
blocker appears, and when the current approach stalls. A capability that suited
planning is not automatically right for verification or release. Changing your
selection mid-run is expected; doing it silently is not. Record the change and
what forced it, under the rotation rules in `30-orchestration.md`.

Load only what earns its place. Spawning agents for work the current agent
could do in place is a cost with no product.

## 4. Write for the owner, not for the system

Everything an owner reads — updates, handoffs, reviews, decisions — follows
this standard:

- Lead with the outcome, decision, or user impact. Do not make the reader
  decode a command log to learn what happened.
- Plain language, short sentences, concrete nouns. Explain a term the first
  time it matters, then give the exact detail.
- For a decision you need: state what must be decided, why it matters, your
  recommendation, the real alternatives, and the exact next action.
- For progress: what changed, what it means, what remains, who acts next.
- Keep machine-readable values exact, but pair unfamiliar ones with a
  human-readable explanation.

Reread it as the owner before sending. Accuracy comes first: friendly wording
must never soften a blocker, risk, or failure.

## 5. Definition of done

Work is done only when every one of these is true:

- the acceptance criteria are met;
- the verification gates ran here and passed (`70-verification.md`);
- documentation and comments that the change makes wrong are updated;
- follow-up work is captured as its own tracked item, not a TODO in a comment;
- the tracked record and any board reflect the final state;
- the change is integrated where the project requires it — not merely present
  in a working tree or an unmerged branch.

Until integration is real, keep the honest pre-merge status. "Done" is not a
synonym for "written".
