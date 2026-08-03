# Governed-turn activity

> **Obligation:** When a reply works on an open run, show the canonical
> Plumbline activity line once and record each real work boundary once.

## The reply indicator

A reply that starts, continues, or completes work in an open run begins or ends
with exactly one canonical activity line. Copy the ready-made line beginning
with `⚖` immediately before `UNFINISHED RUNS` in the session digest. If run
state changed during the turn, refresh it with `plumb hud
--line`; both commands use the same renderer.
Do not rewrite, expand, or narrate it.

For example:

```text
⚖ acme-api · 20260803-export-fix · 🟢 1 active · 1/3 done · cost n/r · M2 watched
```

The line is a boundary signal, not a running commentary. Do not emit one per
tool call. Omit it for a conversational reply that did not touch a run; use the
classification in `20-prompt-refinement.md` rather than turning every answer
into ceremony.

## Boundary events

Record real boundaries using the command that performs them. Claims, findings,
rotations, decisions, gates, spend, attention, and run lifecycle commands
already write their own events; never duplicate those entries. When no
purpose-built command owns a boundary, use:

```bash
plumb event <verb> --run <runId> --actor <role> --object <unit> --detail <short-text>
```

The fixed vocabulary is `spawn`, `claim`, `finding`, `handoff`, `rotate`,
`skill`, `gate`, `spend`, `decide`, `attention`, `winddown`, `idle`, and `done`.
Emit at boundaries only. Per-tool detail belongs to tool telemetry, never agent
narration.
