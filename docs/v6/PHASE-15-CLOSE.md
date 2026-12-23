# PHASE-15-CLOSE — PRB

2026-12-23 — PRB technical scope accepted 6/6. The six tasks have deterministic synthetic technical acceptance; no real-market calibration, net EV, locked-OOS or model-superiority result is claimed.

## Accepted task evidence

| Task | Implementation commit | CI | Scope outcome |
| --- | --- | --- | --- |
| V6-PRB-001 | `a47ef619fd650624d3b1c9eebc5413442731071f` | [#568](https://github.com/wolcady/Memobot-Hisse/actions/runs/51181917750) | Triple-barrier labels, ambiguity, maturity and engine separation; synthetic only. |
| V6-PRB-002 | `2914ebcb5af0e4f7cd1f5e8b2716835eb6a6a5df` | [#571](https://github.com/wolcady/Memobot-Hisse/actions/runs/51251553570) | Raw/Platt/isotonic/Beta-Binomial calibration, sample sufficiency and abstain; synthetic only. |
| V6-PRB-003 | `a1612bc4fd4ec56c303aab5d8221ff04741d3a54` | [#573](https://github.com/wolcady/Memobot-Hisse/actions/runs/51257202908) | Costed EV and uncertainty contracts; synthetic only. |
| V6-PRB-004 | `8934414d33b6c1870b5f405f1e6e6d559b9586a4` | [#575](https://github.com/wolcady/Memobot-Hisse/actions/runs/51262243321) | Research-only logistic/RF meta-label challenger; no base-signal change. |
| V6-PRB-005 | `8ab77e11cee00c3c9ff58a1bd886b92a1cfe5492` | [#577](https://github.com/wolcady/Memobot-Hisse/actions/runs/51264042705) | Brier/ECE, drift and permutation importance contract; no automatic model switch. |
| V6-PRB-006 | `73567141854111c968081bcff199f78a63ca06e3` | [#579](https://github.com/wolcady/Memobot-Hisse/actions/runs/51265922988) | Immutable BQT-006 96-row counterfactual parity; synthetic only. |

All listed implementation CIs passed governance, full npm test and build. PRB-006 closure-record CI #580 failed governance on evidence-field placement; correction CI [#581](https://github.com/wolcady/Memobot-Hisse/actions/runs/51267034851), job 158362532111, passed governance, full npm test and build. The phase-close content was restored in commit `3db91c212705f498c5c6455de57863f824487bed`; CI #584 / run 51283772618 / job 158417558418 passed governance, full npm test and build. CI #582 and #583 failed because the initial tree-API payloads contained truncated large files; the full repository tree and all register contents were restored. This final record-only correction must also pass CI before RSK entry.

## Approved empirical follow-up

On 2026-12-23 the owner approved closing PRB at technical 6/6 and carrying empirical PRB validation to V6-LRN-004 under V6-XPH-0008. V6-ADR-0049 and V6-CHG-0025 record the decision.

At LRN-004, when authorized private data is available, evaluate BIST, US equity and US options separately on immutable snapshots. Report Brier, Log Loss, ECE/reliability, mature-label coverage, net EV after preregistered costs and uncertainty. Include the approved NWS-006 same-candidate news/no-news comparison. Keep locked OOS single-use, do not tune on it, and leave missing evidence UNKNOWN/BLOCKED. XPH-0008 stays IN_PROGRESS, MEDIUM, nonblocking and not waived.

## Cross-phase and boundaries

V6-XPH-0035 is CLOSED/VERIFIED after PRB-006 parity. XPH-0008 targets LRN-004, not PRB, and remains open for actual-data science. No empirical performance claim, training, runtime, model activation, portfolio or order change. Main/V5 unchanged. Paper Only, 0 TL. CPU-only for bounded fixtures; target-PC resource measurement UNKNOWN; no new dependency.

## Phase result and next step

The phase register is DONE for technical scope; the full-tree restoration at `3db91c212705f498c5c6455de57863f824487bed` passed CI #584 (governance, full npm test and build). PRB’s empirical acceptance evidence remains explicitly carried by XPH-0008 to LRN-004. Verify the current HEAD’s record-audit CI before RSK entry. After this commit’s CI succeeds, next phase is V6-RSK; first task V6-RSK-001. Read the RSK task/scope, hardware/resource, risk and repo integration records, verify current HEAD/Main/CI and Notion, then work on one task and one CI.
