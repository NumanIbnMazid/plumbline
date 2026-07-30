# Stack and commands

> Starter file — replace the placeholders with this project's reality, then
> delete this quote block. Everything an agent needs to build, test, and run
> this project should be answerable from here without guessing.

## What this project is

One paragraph: what it does, who uses it, and what "working" means.

## Layout

- `src/` — …
- `test/` — …
- other directories worth knowing, and which ones are generated (never
  hand-edit) versus authored.

## Commands that matter

| Purpose | Command |
|---|---|
| install | `…` |
| build | `…` |
| test (all) | `…` |
| test (focused) | `…` |
| lint / format | `…` |
| typecheck | `…` |
| run locally | `…` |

Use the focused command first; reach for the full suite when the blast radius
justifies it.

## Conventions

- Language and framework versions that matter, and anything that breaks on the
  wrong one.
- Patterns to follow: where a new module goes, how errors surface, how
  configuration is read.
- Patterns to avoid, with the reason. "We tried X and it caused Y" is worth more
  than a rule with no history.

## Boundaries

- Directories or modules that require care, and why.
- Anything an agent must never modify without asking.
- Generated artifacts and their generator command.

## Gates

The commands in `plumbline.config.json` under `gates` are what prove "done"
here. Keep them fast enough to run often and honest enough to trust.
