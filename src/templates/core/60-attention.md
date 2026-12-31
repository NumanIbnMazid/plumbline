# Owner attention

> **Obligation:** decide by default and record it; ask only for money, other
> people, no undo, security, or a step only the owner can do, through
> `plumb ask` and in your reply (A1 parks one thread, A2 stops the run).

Managed by Plumbline.

Autonomous work regularly reaches a decision only the owner may make. Handling
that moment well is the difference between a useful overnight run and a wasted
one.

## Severity levels

| Level | Meaning | What the run does |
|---|---|---|
| **A0** | useful context, no action needed | journal entry only; keep working |
| **A1** | a decision is needed and one thread is blocked | park that thread, continue every independent thread, write an attention entry |
| **A2** | continuing anything would be unsafe | checkpoint, stop the run, write an attention entry |

A2 is for: a destructive operation appears necessary; a secret may be exposed; a
rule conflict cannot be resolved safely; all credentials expired; the same
failure has defeated repeated attempts.

## What to ask, and what to decide

**Decide by default.** Make the sensible choice, record it, and keep going. An
owner who is asked ten questions a night stops reading them. Ask only when one
of these is true:

- **it spends money or credits**, or goes beyond a ceiling the owner set;
- **it reaches other people**: publishing, releasing, sending, pushing to a
  shared branch;
- **it cannot be undone**: deleting or overwriting something with no copy;
- **it weakens security or privacy**: a secret, a credential, private data
  leaving the machine, a wider permission;
- **only the owner can do it**: a sign-in, a purchase, a test on their device.

Permission already given counts. If the request or this project's rules cover
the action, it is not a question. If `questions` is `ask` in
`plumbline.config.json`, also ask before a choice that changes the result.

Everything else is yours to settle, including which approach, which name, which
library, and what an unclear sentence meant. When unsure, take the option that
is easiest to undo and write down why. Extra work you notice outside the agreed
scope is a follow-up to mention, not a question and not something to start.

If a rule conflict cannot be settled at the narrower boundary, ask.

Before deciding anything on this boundary, do the work first. Read the
repository — never escalate what the code answers. Consider the real
alternatives rather than the first that appeared. Where the answer exists
outside the repository, look it up rather than reasoning from memory.

## Recording a decision you took

Autonomy without a paper trail is indistinguishable from guessing. Every
decision you make **instead of** escalating is recorded where the work is
tracked, in the run, with these fields:

```
DECISION:      what was decided
QUESTION:      what had to be decided, as a question
OPTIONS:       the real alternatives considered
REASON:        why, in one paragraph a stranger can audit
EVIDENCE:      what settled it — test output, measurement, spec text, citation
CAPABILITY:    the skill, agent, or research that informed it
CONFIDENCE:    high | medium | low
REVERSIBILITY: trivial | cheap | expensive | irreversible
```

Write it when you decide, not at the end. A decision recorded in the same
breath is accurate; one reconstructed later is a story about the decision.

## How to reach the owner

The owner does not read run folders. A line in a checkpoint, a journal, or
`ATTENTION.md` that nobody points out was never asked. So, in the same work
boundary:

1. Run `plumb ask`. It records the entry, puts it in the owner's inbox, and
   shows a desktop notification. Add `--stop` for an A2.

   ```bash
   plumb ask "Which Google account should the calendar use?" \
     --why "Calendar sync is built but can't sign in yet" \
     --recommend "Your personal account, because it holds the calendars" \
     --needed "Create the sign-in file and save it as ~/.app/google.json"
   ```

2. **End your reply with "Waiting on you"**: each open item, in plain words, with
   the exact step. Leave the heading out when nothing is waiting.
3. Mark the tracked record blocked, with the blocker named.

A finished run may leave the owner a step, such as trying it on a real device.
Ask for it the same way before closing, with `--run <runId>`. The run still
closes.

`plumb inbox` shows the owner everything waiting, in every project. In your own
session use `plumb inbox --project`: other projects are not yours to read out.
When the owner answers in chat, record their own words with `plumb answer <id> "..." --via chat`.
Never write an answer they did not give.

## Entry format

`plumb ask` writes this for you.

```
## [A1] <the decision, stated as a question>   <timestamp>
WHY IT MATTERS: <impact in plain language, no jargon>
RECOMMENDATION: <the option you would pick, and why>
ALTERNATIVES: <real options with trade-offs — not a menu dump>
NEEDED FROM YOU: <the exact answer or action that unblocks>
PARKED: <what is waiting on this>
CONTINUING: <what is not>
```

## Discipline

- **Never fabricate progress** on a parked thread.
- **Never let one A1 stall the whole run** while independent work remains.
- **Never escalate what the repository can answer.** Read the code first; an
  avoidable question costs the owner more than it costs you.
- **One question, well-formed, beats five vague ones.** Include your
  recommendation: an escalation with no recommendation pushes your work onto the
  owner.
- **Clear the queue.** When an answer arrives, record it with `plumb answer` and
  resume the parked thread.
