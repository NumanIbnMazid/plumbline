---
description: Prove a run is finished, then record the completion signal
---

Close out the current Plumbline run$ARGUMENTS — but only if it is genuinely
finished. This command records evidence, it does not manufacture it.

1. **Check the backlog is actually empty.** Read the run's `checkpoint.md`.
   If anything remains under **Not started** or **In flight**, stop here and
   tell me what is left. Do not sign off partial work.

2. **Run the gates and let them decide:**

   ```bash
   plumb check --gates
   ```

   A failing gate means the run is not done. Report the failure and stop.

3. **Confirm the work is integrated**, per `.plumbline/core/10-process.md`.
   Written on a branch is not done. If integration is still pending, say so and
   keep the honest pre-merge status.

4. **Only then write the completion signal** to
   `.plumbline/runs/<runId>/completion.json`:

   ```json
   {
     "completedAt": "<timestamp>",
     "unitsDone": <number>,
     "gates": [{ "name": "tests", "result": "pass" }],
     "integrated": "<commit or PR>",
     "notCovered": "<anything the gates could not prove>"
   }
   ```

   Include `notCovered` honestly — matrix legs, clean-machine installs, manual
   checks nobody ran. A completion record that overstates what was verified is
   worse than none, because it is what the next person will trust.

5. **Update the tracked item** to its final state, and give me a short summary:
   what changed, what it means, what remains, and anything I should look at.

The supervisor stops relaunching once this file exists, so do not write it to
end a loop — write it because the work is done.

## Closing it out

One command does the whole thing, and refuses if it cannot:

```bash
plumb run close <runId>
```

It will not close while the checkpoint still lists work in flight or not
started — say `--incomplete --reason "why"` if the run is genuinely being
stopped short, and it records that as a distinct state rather than dressing an
abandonment up as a completion. It runs the gates and refuses on a red one;
`--recorded` accepts gate evidence already on file when it is recent enough.
Then it writes the one completion record the guard accepts, clears the
heartbeat, releases the supervisor lock, and prints the closing report.

Never hand-write `completion.json`. That is how a bespoke shape got past review
once and the guard mishandled it for a day.
