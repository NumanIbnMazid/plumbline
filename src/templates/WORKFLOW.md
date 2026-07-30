# Workflow manual

Managed by Plumbline — `plumb upgrade` replaces this file. Project-specific
guidance belongs in `.plumbline/project/`.

This manual is how autonomous work is governed here: interactively, overnight,
or unattended across days. It applies to every tool (Claude Code, Cursor, Codex
CLI, Kimi, Gemini CLI, and whatever arrives next).

## Enforcement

`plumbline.config.json` holds two switches the owner controls:

- **`mode`** — `agentic` (default): this manual governs every session.
  `regular`: the rule surface still applies in full, but the autonomous
  machinery (formal prompt refinement, run directories, ceilings) applies when
  the owner explicitly asks for an autonomous run.
- **`watchdog`** — `on` (default): unattended runs launch under `plumb watch` so
  a usage-limit cut resumes itself. `off`: a cut stops the run until a human
  restarts it.

Agents read these switches. Agents never edit them. A missing or malformed
config fails safe to the stricter setting.

`plumb context` prints the session digest. Tool hooks call it at session start,
on resume, and after compaction — the three moments where remembered rules go
stale. A bridge file that merely asks to be read is a request; an injected
digest is a mechanism.

## The rule surface

Two layers, both mandatory, read from disk every session:

```
.plumbline/core/      managed by Plumbline — universal governance
.plumbline/project/   yours — stack, domain, conventions
```

Read every file in both. Where they conflict, stop at the narrower boundary and
ask the owner. Never hand-edit `core/`: `plumb check` will flag it and the next
upgrade will erase it.

## The lifecycle

```
refine → track → plan → implement → de-sloppify → verify → independent review
       → integrate → report
```

- **Refine** an underspecified prompt before spending on it (`core/20-…`).
- **Track** the work before implementing it (`core/10-…`).
- **Plan** anything multi-file. Decompose large work into ordered units with
  real dependencies only.
- **Implement** one unit at a time, committing when its gate passes.
- **De-sloppify** in a separate pass (`core/70-…`).
- **Verify** with the configured gates, and report exactly what ran.
- **Review** with an agent that did not write the code.
- **Integrate** per project policy; "written" is not "done".
- **Report** in plain language, outcome first.

## Orchestration

Use the smallest tier that fits, and treat the effort as a small organization
with one accountable orchestrator and workers that return artifacts rather than
conversation. Depth never exceeds two levels. Full detail, including the role
table and the rejected patterns, is in `core/30-orchestration.md`.

## Budget

Route models by task shape, keep prompt prefixes cache-stable, compact at phase
boundaries, and wind down at the configured threshold so hitting a ceiling is an
interruption rather than a catastrophe. Detail in `core/40-budget.md`.

## Runs

Unattended work lives in a run directory whose `checkpoint.md` a stranger could
resume from. A supervised run keeps working while scope remains and nothing
blocks it, surviving usage limits and crashes, and stops when the work is done,
the owner is needed, or a ceiling is reached — the full stop-condition table is
in `core/50-runs-and-resume.md`. Create one with:

```bash
plumb run new <slug> --goal "what finished work looks like" --ticket <id>
```

Then, for unattended work:

```bash
plumb watch <runId> -- <your agent command>
```

To survive a terminal close, a logout, or a reboot, register the supervisor
with the platform's own service manager:

```bash
plumb service install <runId> -- <your agent command>
```

That is an explicit command rather than something `init` does, because
installing a background service changes the owner's machine.

The watchdog refuses permission-bypass flags and shell wrappers: an unattended
run is exactly when a scoped permission policy matters most. Detail in
`core/50-runs-and-resume.md`.

## Attention

A0 is a note, A1 parks one thread, A2 stops the run. Every escalation states the
decision as a question and carries your recommendation. Detail in
`core/60-attention.md`.

## When CI itself is unavailable

A billing block, exhausted quota, or provider outage stops the gates from
running without saying anything about your code — on GitHub it looks like jobs
failing in seconds with zero steps executed. That is infrastructure, not a test
result. The provider is not the gate; the evidence is. Restore the provider,
run the same workflow on free infrastructure, or use the owner-authorized
recorded-local-verification protocol — and never report it as CI passing.
Detail in `core/75-blocked-verification.md`.

## Failure

Every failure an unattended run actually hits, with the response, is tabulated
in `core/90-failure-playbook.md`. The three habits behind it: never retry an
identical failure blindly, preserve what you did not create, and escalate with a
recommendation.

## Multi-tool parity

Any tool may start a run and any tool may resume it, because state is plain
files and rules are read from disk. Tool-specific notes:

- **Claude Code** — reads `CLAUDE.md`; a `SessionStart` hook injects the digest.
- **Cursor** — reads `.cursor/rules/plumbline.mdc` (`alwaysApply`) and
  `AGENTS.md`. Do not assume subagents inherit rules; restate the reading chain
  in each subagent definition.
- **Codex CLI, Kimi** — read `AGENTS.md`. Call `plumb context` from a session
  hook where one exists.
- **Gemini CLI** — `.gemini/settings.json` points at `AGENTS.md`.

A tool missing a capability degrades to a lower orchestration tier — never to
skipping gates. A tool that cannot run the verification commands says so; it
does not claim green.

## Checking the harness itself

```bash
plumb check          # is this project actually governed?
plumb check --gates  # also run the verification gates
plumb doctor         # environment, wiring, switches, unfinished runs
plumb status         # runs, spend, anything awaiting the owner
plumb dash           # the local dashboard
```
