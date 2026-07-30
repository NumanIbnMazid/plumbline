# Owner attention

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

## Where an entry goes

An A1 or A2 writes, in the same work boundary:

1. `ATTENTION.md` in the run directory — the machine-checkable queue;
2. the tracked record — marked blocked, with the blocker named;
3. a notification when the owner is away and needs the context outside the repo.

## Entry format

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
- **Clear the queue.** When a decision arrives, record it, remove the entry, and
  resume the parked thread.
