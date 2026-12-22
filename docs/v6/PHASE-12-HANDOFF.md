# PHASE-12-HANDOFF — OQT

OPR 6/6 accepted; phase closure and central repo reconciliation are committed. In the new phase chat, verify the current v6-foundation HEAD and the exact successful closure CI before starting. Do not start OQT if that CI is missing or failed. Main SHA remains d787b3c9808a5fc55255213a3ca35bc1cecc2cf7; Main/V5 and deployment remain unchanged.

## Phase closure evidence

Read docs/v6/PHASE-12-CLOSE.md and verify all six OPR task proofs in TASK_REGISTER.json / CI_EVIDENCE.json. The close report summarizes all task decisions, the central candidate reconciliation, remaining limits, and the historical failure/correction trail. OPR acceptance is synthetic mathematical/cost-arithmetic reference only. No real option chain/quote/fill, expected return, market edge, Heston accuracy claim, new dependency or production activation.

## Next phase / first task

V6-OQT — ABD opsiyon bağımsız Quant motoru (Master Plan V1.1 p.32). Dependencies OPR, ODA, UQT and VAL are DONE.

First task V6-OQT-001: “ABD hisse motorundan yalnız yön/horizon/olay verisi al; opsiyon kendi vade, strike, IV, Greeks, risk ve bağımsız veto kararını üretir.”

A medium nonblocking incoming finding is still open for later OQT-006: V6-XPH-0010, source AUD-005, incomplete historical snapshots for rejected option-chain candidates. Before each OQT task, inspect its exact incoming/outgoing findings. Do not claim the OQT-006 archive requirement is satisfied by OPR’s synthetic work. V6-RISK-0001/0002 and data rights remain open/unknown as recorded; missing entitlement or chain coverage blocks real-data claims.

## Required reading and task conduct

Before coding: re-read AGENTS.md, DONANIM.md, RESOURCE_BASELINE.md, MASTER_PLAN.md, PLAN_SCOPE.json, REPO_REGISTER.json, REPO-INTEGRATION-TRACKING.md, PHASE_REGISTER.json, TASK_REGISTER.json, CROSS_PHASE_REGISTER.json, RISK_REGISTER.json, DECISION_LOG.json, CHECKPOINT.json, CI_POLICY.json, CI_EVIDENCE.json, CI_PROTOCOL.md, CLOUD_BACKTEST_PROTOCOL.md, NOTION_TRACKING_PROTOCOL.md, relevant OQT START/incoming records, OPR close/handoff and current Notion OQT task/phase rows. Verify actual HEAD/Main/latest run/jobs and absence of active CI.

Do only OQT-001. Reuse the OPR math evidence without repeating passed tests or installing dependencies. Keep the US equity engine’s direction/horizon/event information separate from OPT-owned expiry/strike/IV/Greeks/risk/independent veto. Any OQT task that uses quote/replay data must preserve feed identity, rights, as-of coverage, synthetic vs indicative vs OPRA separation, and fail-closed missing-data semantics.

Paper Only; 0 TL; Main/V5 unchanged. No paid services, new repo adoption, runtime/model/risk/order/deployment/public change without the applicable evidence and explicit approval. CPU/GPU/cloud and target-PC resource facts remain UNKNOWN until measured. One logical commit and one priority CI; never push while CI is active. Sync existing Notion task/phase after every status/CI change; GitHub registers are authoritative. When OQT closes 6/6, complete the phase close, central integration reconciliation, successful closure CI, and detailed next-phase handoff before opening a new phase chat.

