# When verification infrastructure is unavailable

> **Obligation:** when hosted CI cannot run, the evidence obligation moves —
> restore the provider, substitute equivalent runs, or use the owner-authorized
> recorded-local protocol; never report infrastructure failure as tests passing.

Managed by Plumbline.

Hosted CI stops for reasons that have nothing to do with your code: a failed
payment, an exhausted spending limit, a provider outage, a quota reset hours
away. On GitHub this looks like jobs that complete as *failed* within seconds
with **zero steps executed**, annotated with something like:

> The job was not started because recent account payments have failed or your
> spending limit needs to be increased.

That is not a test failure. Treating it as one blocks shipping indefinitely;
treating it as permission to skip verification ships unverified code. Neither is
acceptable.

## The principle

**The provider is not the gate. The evidence is.** A green check is a proxy for
"the gates ran and passed". When the proxy is unavailable, the obligation does
not disappear — it moves. You must still produce the evidence, by other means,
and record it where a reviewer can check it.

## Never acceptable

- Merging with no verification at all.
- Claiming CI passed, or letting a summary imply it, when no job ran.
- Deleting, disabling, or permanently weakening branch protection, required
  checks, or hooks to get a merge through.
- Force-pushing a protected branch.
- Removing or trivialising a gate so it "passes".
- Bypassing review. A billing problem is not a review exemption.

## Order of preference

Work down this list; stop at the first option available to you.

1. **Restore the provider.** Fix the billing or spending limit and re-run. This
   is always the cheapest correct answer, and it is usually a two-minute
   settings change. Ask the owner before assuming it cannot be done.
2. **Run the same workflow on free infrastructure.**
   - A **self-hosted runner** consumes no GitHub-metered compute, so a
     spending limit has nothing to act on. Two conditions matter: jobs must
     target the self-hosted labels, because a job pinned to `ubuntu-latest`
     stays blocked; and the exemption rests on current billing policy, so
     verify a queued job actually starts rather than assuming it will.
     **Never attach a self-hosted runner to a public repository** — any
     stranger's pull request would then execute on your machine.
   - **`act`** runs the workflow locally in Docker (`act -j <job>`,
     `act pull_request`). Useful, and honestly partial: there are no real
     macOS or Windows images, no OIDC endpoint, and `timeout-minutes`,
     `continue-on-error`, `concurrency`, environment-scoped secrets, and step
     summaries are ignored. Record what it could not cover.
   - Standard hosted runners are free and unmetered for **public**
     repositories (larger runners are billed regardless). Making a repository
     public is a consequential decision the owner makes, never the agent.
3. **Run the gates locally and record it.** The fallback below.

## The recorded-local-verification protocol

Permitted **only** when all six conditions hold:

1. **The owner authorized this specific merge**, in writing, in the pull request
   or its tracked item. Not a standing permission, not inferred from an earlier
   merge, not the agent's own judgment.
2. **The provider block is documented** — quote the provider's exact message and
   note that zero steps ran, so a reader can distinguish "infrastructure was
   down" from "we skipped the tests".
3. **Every gate the blocked workflow would have run was executed locally**, at
   the exact commit being merged, in a clean working tree. Not a subset. Not
   "the ones that matter".
4. **The exact commands and results are recorded** in the pull request:
   command, exit status, and the decisive output lines. `plumb check --gates`
   plus the project's own suite is the usual form, and it writes gate results
   into the run's `verification.jsonl`.
5. **The coverage gap is stated explicitly.** Local execution cannot prove
   clean-machine dependency resolution, other operating systems in the matrix,
   or jobs that need secrets you do not hold locally. Name what was not
   covered rather than letting the reader assume full parity.
6. **A follow-up item exists** to re-run the full suite once the provider is
   restored, and to revert anything the fallback could not verify.

Branch protection stays configured. Prefer satisfying the required check with
real evidence over removing the requirement: the **Commit Status API**
(`POST /repos/{owner}/{repo}/statuses/{sha}`) needs only push access, so a
local run can report its true result under the required context name. (The
Checks API is not an alternative here — it requires a GitHub App, not a
personal token.) Where a status cannot be posted, use the provider's audited
administrator override for that single merge; GitHub records the bypass in the
audit log. Never delete or relax the rule itself.

## Recording template

```markdown
## Verification (hosted CI unavailable)

Provider block: <exact provider message>. Jobs completed as failed with zero
steps executed; no test ran. Not a code failure.
Owner authorization: <link to the comment authorizing this merge>
Commit verified: <sha> (clean tree, same commit as the merge)

| Gate | Command | Result |
|---|---|---|
| tests | `npm test` | pass — 412 passed, 0 failed |
| lint | `npm run lint` | pass |
| typecheck | `npm run typecheck` | pass |

Not covered locally: <matrix OS / clean-machine install / secret-dependent jobs>
Follow-up: <link> re-run the full suite when billing is restored.
```

## Why this is written down

Under pressure, "CI is broken, just merge it" is the most reasonable-sounding
sentence in software. Deciding the rules in advance, while nobody is blocked, is
what keeps the answer honest at the moment someone is.
