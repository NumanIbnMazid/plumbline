# Work tracker and board

> **This file is yours.** It ships configured for GitHub Issues plus GitHub
> Projects because that is the most common setup, but nothing in Plumbline
> depends on it. If you use Jira, Linear, a plain markdown backlog, or nothing
> at all, rewrite this file — the rest of the harness does not care which
> tracker you name, only that `.plumbline/core/10-process.md`'s requirement
> ("work is tracked before it is done", "status reflects reality") is satisfied
> by whatever you describe here.

## The tracker for this project

**GitHub Issues + GitHub Projects.**

Set `"tracker": "github"` in `plumbline.config.json` (or `jira`, `linear`,
`none`, or any string you like — it is recorded for humans and shown in
`plumb doctor`, and does not change tool behavior).

## Creating work

A tracked item exists **before** implementation starts. For anything
non-trivial:

1. Create the issue with a title that names the outcome, not the task
   ("Exports keep speaker labels", not "fix export bug").
2. Body covers: problem and user impact, scope and explicit out-of-scope,
   acceptance criteria, verification plan.
3. Apply exactly one priority label, one area label, and one type label.
4. Add it to the project board and set **Status** — the only custom field
   Project #9 has. Priority, area, and type live as labels, not as board
   fields; there is no Phase field. An item left without a status is invisible
   on the board that exists to make work visible.

   Epics are the one exception to "exactly one area label": a cross-cutting
   epic has no single area, and inventing a catch-all label to satisfy the rule
   would make the label mean nothing everywhere else.

```bash
gh issue create --title "<outcome>" --body-file <file> \
  --label "P1" --label "area:exports" --label "type:quality"

gh project item-add <project-number> --owner <owner> --url <issue-url>
```

Field values are set with `gh project item-edit`, which needs the project id,
the field id, and — for single-select fields — the option id:

```bash
gh project field-list <number> --owner <owner> --format json
gh project item-edit --id <item-id> --project-id <proj-id> \
  --field-id <field-id> --single-select-option-id <option-id>
```

## Keeping status true

Status changes when the work changes, not at the end of the session. Whenever
work starts, blocks, lands, or completes, update **in the same work boundary**:

- the issue (state, and a comment when context matters);
- every board field that encodes status;
- any local record of the same work.

Then **read the board item back** and confirm it matches. Writing a field is
not the same as the field being set: a silent failure leaves the board lying,
and the board is what the owner trusts when they are not reading code.

If the tracker is unreachable, record the failed command and keep the work
blocked. Never claim synchronization you did not verify.

## Status meanings

| State | Means |
|---|---|
| Todo | scope captured, not started |
| In Progress | someone or something is actively working it |
| Blocked | cannot proceed — the blocker and the needed action are named |
| In Review | landed and awaiting review or QA |
| Done | integrated, verified, and evidenced |

`Done` requires the definition of done in `.plumbline/core/10-process.md`,
including that the change is actually integrated — not merely written on a
branch.

## Agent-run linkage

When a run is created for tracked work, pass the identifier so the two records
point at each other:

```bash
plumb run new export-fix --goal "Exports keep their labels" --ticket ACME-412
```

The run's `manifest.json` records the ticket, and the tracked item should link
back to the run directory when a human will need the evidence trail.

## Swapping this out

Replace the sections above with your own tracker's equivalents. What must
survive the swap, because the core rules assume it:

- work is tracked before implementation;
- status is updated in the same work boundary as the change;
- status is read back and verified, not assumed;
- an unreachable tracker is a blocker, not something to skip silently.

If you use no tracker at all, say so explicitly here and name what replaces it
(for example: "the run checkpoint is the only backlog") so an agent does not
invent a process you never wanted.
