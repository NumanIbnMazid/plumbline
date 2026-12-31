---
description: Start a governed run for a piece of work, refining the request first
---

Start a governed Plumbline run for this request:

$ARGUMENTS

Work through it in this order, and do not skip the refinement.

1. **Read the rules from disk first.** `.plumbline/core/` and
   `.plumbline/project/`, plus `plumbline.config.json` for the current mode,
   watchdog state, budgets, and gates. Do not rely on anything remembered from
   an earlier session.

2. **Refine the request** per `.plumbline/core/20-prompt-refinement.md`. If it
   is trivial and reversible, just do it and skip the rest of this. If it is a
   question, answer it — do not start building. Otherwise produce the structured
   form: GOAL, CONTEXT (from reading this repository, not from asking me),
   SCOPE with an explicit out-of-scope list, ACCEPTANCE, VERIFICATION,
   ASSUMPTIONS. Ask me at most three questions, and only ones whose answers
   change what you do.

3. **Track it** per `.plumbline/core/10-process.md` and this project's tracker
   rule in `.plumbline/project/`.

4. **Create the run:**

   ```bash
   plumb run new <slug> --goal "<the refined GOAL>" --ticket <id-if-any>
   ```

5. **Fill in the checkpoint backlog.** Open the new
   `.plumbline/runs/<runId>/checkpoint.md` and write the ordered units under
   **Not started**. Write it for a stranger: a fresh session with no history
   must be able to continue from that file alone.

6. **Then begin the first unit.** Keep `checkpoint.md` current as you go — move
   items between Done, In flight, and Not started as reality changes, and
   record assumptions you made without me.

If this run is meant to continue unattended, tell me the exact command to
supervise it (`plumb watch <runId> -- <agent command>`) rather than assuming
which agent I want to run.
