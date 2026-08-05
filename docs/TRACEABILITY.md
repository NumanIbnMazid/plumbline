# Vision to ticket traceability

This document answers one question: where is each part of the product vision
tracked?

[`VISION.md`](../VISION.md) is the canonical product direction. The
[Plumbline Roadmap](https://github.com/users/NumanIbnMazid/projects/9) is the
source for delivery status. This file maps stable decisions and commitments to
issues; it does not copy board columns or claim that an open ticket has shipped.

The vision currently contains decisions D1 through D17 and commitments V1
through V28. Issue [#25](https://github.com/NumanIbnMazid/plumbline/issues/25)
is the delivery epic. If a new binding commitment has no issue, create one and
update this map in the same change.

## Decisions

| Decision | Product rule | Delivery issues |
|---|---|---|
| D1 | One master orchestrator owns the run; workers leave durable findings and cannot relay authority. | [#33](https://github.com/NumanIbnMazid/plumbline/issues/33), [#45](https://github.com/NumanIbnMazid/plumbline/issues/45), [#114](https://github.com/NumanIbnMazid/plumbline/issues/114) |
| D2 | Start with one agent, discover the current catalog, and add workers only when the work justifies them. | [#30](https://github.com/NumanIbnMazid/plumbline/issues/30), [#52](https://github.com/NumanIbnMazid/plumbline/issues/52), [#114](https://github.com/NumanIbnMazid/plumbline/issues/114), [#116](https://github.com/NumanIbnMazid/plumbline/issues/116) |
| D3 | Change role, skill, or model only at a recorded boundary. | [#31](https://github.com/NumanIbnMazid/plumbline/issues/31), [#32](https://github.com/NumanIbnMazid/plumbline/issues/32) |
| D4 | Compile the instruction chain from disk and inject it again after resume or compaction. | [#22](https://github.com/NumanIbnMazid/plumbline/issues/22), [#39](https://github.com/NumanIbnMazid/plumbline/issues/39), [#46](https://github.com/NumanIbnMazid/plumbline/issues/46) |
| D5 | Write each activity boundary once and render it with visible provenance. | [#7](https://github.com/NumanIbnMazid/plumbline/issues/7), [#14](https://github.com/NumanIbnMazid/plumbline/issues/14), [#15](https://github.com/NumanIbnMazid/plumbline/issues/15), [#47](https://github.com/NumanIbnMazid/plumbline/issues/47), [#48](https://github.com/NumanIbnMazid/plumbline/issues/48), [#60](https://github.com/NumanIbnMazid/plumbline/issues/60), [#117](https://github.com/NumanIbnMazid/plumbline/issues/117) |
| D6 | Let agents decide reversible work within scope; escalate owner decisions with evidence. | [#9](https://github.com/NumanIbnMazid/plumbline/issues/9), [#15](https://github.com/NumanIbnMazid/plumbline/issues/15), [#45](https://github.com/NumanIbnMazid/plumbline/issues/45), [#114](https://github.com/NumanIbnMazid/plumbline/issues/114) |
| D7 | Declare file ownership and refuse conflicts before parallel work begins. | [#10](https://github.com/NumanIbnMazid/plumbline/issues/10), [#30](https://github.com/NumanIbnMazid/plumbline/issues/30), [#49](https://github.com/NumanIbnMazid/plumbline/issues/49), [#50](https://github.com/NumanIbnMazid/plumbline/issues/50) |
| D8 | Use the checkpoint as the complete, tool-neutral handoff and reconcile the tree before writing. | [#12](https://github.com/NumanIbnMazid/plumbline/issues/12), [#23](https://github.com/NumanIbnMazid/plumbline/issues/23), [#34](https://github.com/NumanIbnMazid/plumbline/issues/34), [#39](https://github.com/NumanIbnMazid/plumbline/issues/39), [#51](https://github.com/NumanIbnMazid/plumbline/issues/51) |
| D9 | Keep setup minimal, accept natural-language work, and continue the whole assignment within owner-set limits. | [#35](https://github.com/NumanIbnMazid/plumbline/issues/35), [#37](https://github.com/NumanIbnMazid/plumbline/issues/37), [#41](https://github.com/NumanIbnMazid/plumbline/issues/41), [#55](https://github.com/NumanIbnMazid/plumbline/issues/55), [#114](https://github.com/NumanIbnMazid/plumbline/issues/114) |
| D10 | Enforce cost controls and show unknown cost as unknown. | [#11](https://github.com/NumanIbnMazid/plumbline/issues/11), [#13](https://github.com/NumanIbnMazid/plumbline/issues/13), [#32](https://github.com/NumanIbnMazid/plumbline/issues/32) |
| D11 | Remove bulky transient state before deleting durable evidence. | [#21](https://github.com/NumanIbnMazid/plumbline/issues/21) |
| D12 | Send owner-configured notifications without treating replies as authorization. | [#17](https://github.com/NumanIbnMazid/plumbline/issues/17) |
| D13 | Put host-available, Plumbline built-in, owner-authored, and run-scoped agents through one visible native-first lifecycle. | [#18](https://github.com/NumanIbnMazid/plumbline/issues/18), [#24](https://github.com/NumanIbnMazid/plumbline/issues/24), [#44](https://github.com/NumanIbnMazid/plumbline/issues/44), [#116](https://github.com/NumanIbnMazid/plumbline/issues/116), [#117](https://github.com/NumanIbnMazid/plumbline/issues/117) |
| D14 | Let agents propose lessons while the owner controls promotion into rules or skills. | [#19](https://github.com/NumanIbnMazid/plumbline/issues/19), [#36](https://github.com/NumanIbnMazid/plumbline/issues/36) |
| D15 | Turn unclear intent into a short, recorded brief before implementation. | [#20](https://github.com/NumanIbnMazid/plumbline/issues/20) |
| D16 | Make the local dashboard an effective cross-tool control room. | [#13](https://github.com/NumanIbnMazid/plumbline/issues/13), [#15](https://github.com/NumanIbnMazid/plumbline/issues/15), [#16](https://github.com/NumanIbnMazid/plumbline/issues/16), [#38](https://github.com/NumanIbnMazid/plumbline/issues/38), [#40](https://github.com/NumanIbnMazid/plumbline/issues/40), [#61](https://github.com/NumanIbnMazid/plumbline/issues/61), [#117](https://github.com/NumanIbnMazid/plumbline/issues/117) |
| D17 | Preserve native execution and live rendering; use verified host surfaces and remove superseded fallbacks. | [#24](https://github.com/NumanIbnMazid/plumbline/issues/24), [#35](https://github.com/NumanIbnMazid/plumbline/issues/35), [#48](https://github.com/NumanIbnMazid/plumbline/issues/48), [#56](https://github.com/NumanIbnMazid/plumbline/issues/56), [#57](https://github.com/NumanIbnMazid/plumbline/issues/57), [#60](https://github.com/NumanIbnMazid/plumbline/issues/60), [#115](https://github.com/NumanIbnMazid/plumbline/issues/115), [#116](https://github.com/NumanIbnMazid/plumbline/issues/116), [#117](https://github.com/NumanIbnMazid/plumbline/issues/117) |

## Vision commitments

| ID | Outcome | Delivery issues |
|---|---|---|
| V1 | Agents share findings without losing evidence. | [#7](https://github.com/NumanIbnMazid/plumbline/issues/7), [#8](https://github.com/NumanIbnMazid/plumbline/issues/8), [#15](https://github.com/NumanIbnMazid/plumbline/issues/15) |
| V2 | Agent selection, fan-out, parallel work, and rotation are deliberate. | [#30](https://github.com/NumanIbnMazid/plumbline/issues/30), [#31](https://github.com/NumanIbnMazid/plumbline/issues/31), [#116](https://github.com/NumanIbnMazid/plumbline/issues/116) |
| V3 | The instruction chain survives sessions and compaction. | [#22](https://github.com/NumanIbnMazid/plumbline/issues/22), [#39](https://github.com/NumanIbnMazid/plumbline/issues/39) |
| V4 | Activity and provenance are concise and visible. | [#7](https://github.com/NumanIbnMazid/plumbline/issues/7), [#14](https://github.com/NumanIbnMazid/plumbline/issues/14), [#15](https://github.com/NumanIbnMazid/plumbline/issues/15), [#60](https://github.com/NumanIbnMazid/plumbline/issues/60), [#117](https://github.com/NumanIbnMazid/plumbline/issues/117) |
| V5 | One master orchestrator owns delegation, decisions, continuation, and integration. | [#30](https://github.com/NumanIbnMazid/plumbline/issues/30), [#33](https://github.com/NumanIbnMazid/plumbline/issues/33), [#114](https://github.com/NumanIbnMazid/plumbline/issues/114) |
| V6 | The owner can see progress and remaining work. | [#15](https://github.com/NumanIbnMazid/plumbline/issues/15), [#38](https://github.com/NumanIbnMazid/plumbline/issues/38) |
| V7 | The owner can control supervised work safely. | [#16](https://github.com/NumanIbnMazid/plumbline/issues/16) |
| V8 | Work revives without duplicate workers. | [#12](https://github.com/NumanIbnMazid/plumbline/issues/12), [#34](https://github.com/NumanIbnMazid/plumbline/issues/34) |
| V9 | Parallel agents cannot overwrite one another. | [#10](https://github.com/NumanIbnMazid/plumbline/issues/10), [#30](https://github.com/NumanIbnMazid/plumbline/issues/30) |
| V10 | Tool and session handoff is complete and easy to resume. | [#23](https://github.com/NumanIbnMazid/plumbline/issues/23), [#39](https://github.com/NumanIbnMazid/plumbline/issues/39) |
| V11 | Supported tools and surfaces invoke one governed workflow. | [#24](https://github.com/NumanIbnMazid/plumbline/issues/24), [#35](https://github.com/NumanIbnMazid/plumbline/issues/35), [#56](https://github.com/NumanIbnMazid/plumbline/issues/56) |
| V12 | Decisions, specialist advice, and escalation follow one visible authority path. | [#9](https://github.com/NumanIbnMazid/plumbline/issues/9), [#15](https://github.com/NumanIbnMazid/plumbline/issues/15), [#114](https://github.com/NumanIbnMazid/plumbline/issues/114) |
| V13 | Every agent class and owner skill joins one automatic workflow. | [#18](https://github.com/NumanIbnMazid/plumbline/issues/18), [#116](https://github.com/NumanIbnMazid/plumbline/issues/116) |
| V14 | Unclear intent becomes a useful brief. | [#20](https://github.com/NumanIbnMazid/plumbline/issues/20) |
| V15 | Normal use needs no configuration after initialization. | [#41](https://github.com/NumanIbnMazid/plumbline/issues/41) |
| V16 | Independent work is parallelized within safe limits. | [#30](https://github.com/NumanIbnMazid/plumbline/issues/30) |
| V17 | The whole assignment continues until verified completion or a recorded block. | [#34](https://github.com/NumanIbnMazid/plumbline/issues/34), [#37](https://github.com/NumanIbnMazid/plumbline/issues/37), [#114](https://github.com/NumanIbnMazid/plumbline/issues/114) |
| V18 | Model routing lowers cost without lowering required quality. | [#32](https://github.com/NumanIbnMazid/plumbline/issues/32) |
| V19 | Useful experience can become owner-approved guidance. | [#19](https://github.com/NumanIbnMazid/plumbline/issues/19), [#36](https://github.com/NumanIbnMazid/plumbline/issues/36) |
| V20 | The host workflow shows Plumbline status and signs affected items. | [#14](https://github.com/NumanIbnMazid/plumbline/issues/14), [#60](https://github.com/NumanIbnMazid/plumbline/issues/60), [#117](https://github.com/NumanIbnMazid/plumbline/issues/117) |
| V21 | The owner chooses bounded persistence. | [#37](https://github.com/NumanIbnMazid/plumbline/issues/37) |
| V22 | The dashboard provides an attributable ledger. | [#13](https://github.com/NumanIbnMazid/plumbline/issues/13), [#15](https://github.com/NumanIbnMazid/plumbline/issues/15) |
| V23 | Cost ceilings stop work in every mode. | [#11](https://github.com/NumanIbnMazid/plumbline/issues/11) |
| V24 | Retention removes bulk without silently deleting evidence. | [#21](https://github.com/NumanIbnMazid/plumbline/issues/21) |
| V25 | Each session has a useful one-page summary. | [#38](https://github.com/NumanIbnMazid/plumbline/issues/38) |
| V26 | Owner-configured notifications report important events. | [#17](https://github.com/NumanIbnMazid/plumbline/issues/17) |
| V27 | The dashboard is beautiful and effective for monitoring and control. | [#15](https://github.com/NumanIbnMazid/plumbline/issues/15), [#16](https://github.com/NumanIbnMazid/plumbline/issues/16), [#40](https://github.com/NumanIbnMazid/plumbline/issues/40) |
| V28 | Plumbline improves governance without degrading the host's native experience. | [#24](https://github.com/NumanIbnMazid/plumbline/issues/24), [#35](https://github.com/NumanIbnMazid/plumbline/issues/35), [#48](https://github.com/NumanIbnMazid/plumbline/issues/48), [#56](https://github.com/NumanIbnMazid/plumbline/issues/56), [#57](https://github.com/NumanIbnMazid/plumbline/issues/57), [#60](https://github.com/NumanIbnMazid/plumbline/issues/60), [#117](https://github.com/NumanIbnMazid/plumbline/issues/117) |

## Completion proof

The vision has eleven completion statements. They remain outcome tests, not
ticket checkboxes.

| Statement | Main evidence owners |
|---|---|
| 1. Natural language starts governed work on every supported surface, with honest degradation elsewhere. | [#24](https://github.com/NumanIbnMazid/plumbline/issues/24), [#35](https://github.com/NumanIbnMazid/plumbline/issues/35), [#41](https://github.com/NumanIbnMazid/plumbline/issues/41), [#56](https://github.com/NumanIbnMazid/plumbline/issues/56) |
| 2. One orchestrator staffs, shares knowledge, decides, continues, and integrates the assignment. | [#30](https://github.com/NumanIbnMazid/plumbline/issues/30), [#33](https://github.com/NumanIbnMazid/plumbline/issues/33), [#114](https://github.com/NumanIbnMazid/plumbline/issues/114), [#116](https://github.com/NumanIbnMazid/plumbline/issues/116) |
| 3. Native work stays native while Plumbline state and the `⚖ Plumbline` provenance path remain visible. | [#14](https://github.com/NumanIbnMazid/plumbline/issues/14), [#15](https://github.com/NumanIbnMazid/plumbline/issues/15), [#24](https://github.com/NumanIbnMazid/plumbline/issues/24), [#60](https://github.com/NumanIbnMazid/plumbline/issues/60), [#117](https://github.com/NumanIbnMazid/plumbline/issues/117) |
| 4. The dashboard distinguishes live, remote, disconnected, and reconciled evidence honestly. | [#15](https://github.com/NumanIbnMazid/plumbline/issues/15), [#23](https://github.com/NumanIbnMazid/plumbline/issues/23), [#24](https://github.com/NumanIbnMazid/plumbline/issues/24), [#39](https://github.com/NumanIbnMazid/plumbline/issues/39) |
| 5. Every autonomous decision has a reason and evidence. | [#9](https://github.com/NumanIbnMazid/plumbline/issues/9), [#15](https://github.com/NumanIbnMazid/plumbline/issues/15), [#45](https://github.com/NumanIbnMazid/plumbline/issues/45) |
| 6. Runs survive limits, crashes, reboots, new sessions, and tool changes without duplicate work. | [#12](https://github.com/NumanIbnMazid/plumbline/issues/12), [#23](https://github.com/NumanIbnMazid/plumbline/issues/23), [#34](https://github.com/NumanIbnMazid/plumbline/issues/34), [#39](https://github.com/NumanIbnMazid/plumbline/issues/39), [#51](https://github.com/NumanIbnMazid/plumbline/issues/51) |
| 7. Overlapping ownership is refused before parallel implementation. | [#10](https://github.com/NumanIbnMazid/plumbline/issues/10), [#30](https://github.com/NumanIbnMazid/plumbline/issues/30), [#49](https://github.com/NumanIbnMazid/plumbline/issues/49), [#50](https://github.com/NumanIbnMazid/plumbline/issues/50) |
| 8. Cost ceilings stop new work in every mode, and unknown spend is not displayed as free. | [#11](https://github.com/NumanIbnMazid/plumbline/issues/11), [#13](https://github.com/NumanIbnMazid/plumbline/issues/13), [#55](https://github.com/NumanIbnMazid/plumbline/issues/55) |
| 9. All four agent classes and owner skills join one visible lifecycle; temporary specialists cannot promote themselves. | [#18](https://github.com/NumanIbnMazid/plumbline/issues/18), [#44](https://github.com/NumanIbnMazid/plumbline/issues/44), [#116](https://github.com/NumanIbnMazid/plumbline/issues/116) |
| 10. Plumbline check and configured gates pass, with tests for behavioral claims. | [#22](https://github.com/NumanIbnMazid/plumbline/issues/22), [#41](https://github.com/NumanIbnMazid/plumbline/issues/41), [#43](https://github.com/NumanIbnMazid/plumbline/issues/43), [#61](https://github.com/NumanIbnMazid/plumbline/issues/61) |
| 11. Supported integrations preserve native execution and remove the fallback when a verified native replacement exists. | [#24](https://github.com/NumanIbnMazid/plumbline/issues/24), [#35](https://github.com/NumanIbnMazid/plumbline/issues/35), [#48](https://github.com/NumanIbnMazid/plumbline/issues/48), [#56](https://github.com/NumanIbnMazid/plumbline/issues/56), [#57](https://github.com/NumanIbnMazid/plumbline/issues/57), [#117](https://github.com/NumanIbnMazid/plumbline/issues/117) |

## Document synchronization

Issue [#115](https://github.com/NumanIbnMazid/plumbline/issues/115) owns stale
ranges, removed section references, and derived wording that conflicts with the
native-first product boundary. Canonical document rewrites are tracked in
[#113](https://github.com/NumanIbnMazid/plumbline/issues/113), and the roadmap
audit is tracked in
[#112](https://github.com/NumanIbnMazid/plumbline/issues/112).
