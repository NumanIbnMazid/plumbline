# Changelog

All notable changes to Plumbline are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Because `plumb upgrade` replaces the managed rule layer wholesale, every release
notes exactly which managed rules changed. Your `.plumbline/project/` rules and
`plumbline.config.json` are never touched by an upgrade.

## [0.1.0] — 2026-07-30

First public release. The API and the managed rule set should be treated as
unstable until 1.0; pin an exact version if you depend on specific rule text.

### Added

- `plumb init` — installs the two-layer rule surface and wires tool
  entrypoints. Merge-safe: existing `AGENTS.md`, `CLAUDE.md`, and tool settings
  files are edited only between Plumbline's own markers, and invalid JSON is
  refused rather than overwritten.
- `plumb context` — prints the session digest that hooks inject at session
  start, on resume, and after compaction.
- `plumb check [--gates]` — verifies that the project is actually governed,
  reports drift on hand-edited managed rules, and optionally executes the
  configured gates.
- `plumb doctor` — environment, tool wiring, switch state, and unfinished runs.
- `plumb status` — runs, spend, and anything awaiting the owner.
- `plumb run new|show|gate` — run directories with a manifest, a checkpoint, a
  journal, a budget ledger, and gate results.
- `plumb watch <runId> -- <command>` — external supervision for unattended
  runs: usage-limit detection, reset-time parsing, jittered backoff, bounded
  restarts, one crash retry, then escalation. Refuses permission-bypass flags
  and shell wrappers; passes the resume prompt over stdin rather than argv.
- `plumb dash` — loopback-only, read-only dashboard with live run progress,
  budget meters, attention queue, configuration, rule documents, statistics,
  and light/dark/system theming.
- `plumb upgrade` — refreshes the managed layer and rewires entrypoints while
  leaving the project layer and config untouched.
- Managed rules (10): golden rules, work process and capability discovery,
  prompt refinement, orchestration and the organizational delegation model,
  budget and model routing, runs and resume, owner attention, verification,
  security and privacy, and the failure playbook.
- Project starter rules (3): the overlay contract, stack and commands, and git
  and authorship.

### Security

- Gate commands are argv arrays executed without a shell; a gate that tries to
  wrap a shell is rejected at config load.
- A missing or malformed config fails safe to `mode: agentic` and
  `watchdog: on` rather than to the permissive path.
- The dashboard binds to loopback, never writes, sends a restrictive
  Content-Security-Policy, and refuses document paths that resolve outside the
  governance directory.
