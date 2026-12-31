---
name: plumb-done
description: Prove a run is finished, then record the completion signal
---

Close out the current Plumbline run — but only if it is genuinely
finished. This command records evidence, it does not manufacture it.

1. **Check the backlog is actually empty.** Read the run's `checkpoint.md`.
   If anything remains under **Not started** or **In flight**, stop here and
   tell me what is left. Do not sign off partial work.

2. **Confirm the work is integrated**, per `.plumbline/core/10-process.md`.
   Written on a branch is not done. If integration is still pending, say so and
   keep the honest pre-merge status.

3. **Hand over what only I can do.** If something still needs me, such as a
   sign-in or a test on my device, ask for each one now, before closing, and
   name this run. Once it is closed, an ask without a name goes to whichever
   other run is open:

   ```bash
   plumb ask "<the step, as a question>" --run <runId> --why "..." --needed "..."
   ```

   List them at the end of your reply under "Waiting on you". A note in the
   checkpoint does not count.

4. **Use the canonical close command.** It runs the configured gates, refuses
   a failure, writes the completion signal, clears the heartbeat and lock, and
   prints the same evidence-derived one-page summary used by `plumb summary`:

   ```bash
   plumb run close <runId>
   ```

5. **Update the tracked item** to its final state. Read it back before calling
   the run Done.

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
heartbeat, releases the supervisor lock, and prints the outcome-first summary.

Never hand-write `completion.json`. That is how a bespoke shape got past review
once and the guard mishandled it for a day.
