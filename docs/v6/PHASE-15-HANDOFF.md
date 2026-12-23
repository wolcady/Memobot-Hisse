# PHASE-15-HANDOFF — V6-RSK

## Verified PRB close

PRB technical scope is 6/6. Its phase-close commit is the current branch HEAD; verify that exact HEAD and its final CI (governance, full `npm test`, and build) before starting any RSK task. PRB-006 implementation CI #579 passed. Corrected closure-record CI [#581](https://github.com/wolcady/Memobot-Hisse/actions/runs/51267034851), job 158362532111, passed all required steps; the earlier #580 schema-field placement error is recorded and corrected.

Owner-approved decision V6-ADR-0049 / V6-CHG-0025 transfers real per-engine PRB calibration and cost-adjusted EV locked-OOS evidence to LRN-004 under V6-XPH-0008. This is not a waiver. No empirical performance claim is permitted without authorized data and a successful one-use locked-OOS retest. XPH-0008 remains IN_PROGRESS, MEDIUM, nonblocking, target V6-LRN-004. It also carries the NWS-006 news/no-news paired comparison.

## Next phase preflight

V6-RSK dependencies are PRB and OPR; verify both are DONE in the current PHASE_REGISTER after closure CI. First task is V6-RSK-001, “Motor risk bütçeleri.” Its master-plan scope: each engine has separate capital/currency/risk budgets; V5 limits are immutable ceilings; BIST stays recommendation/simulated only; US equities/options share the broker-account risk budget. Do not change risk limits or activate execution.

Incoming finding V6-XPH-0003 is OPEN, MEDIUM, nonblocking AFFECTS at V6-RSK-003: current US equity preflight may veto other instruments instead of representing shared equity/options account risk. Preserve it and inspect its exact acceptance/retest before RSK-003. Do not close or defer without evidence and owner approval.

Before RSK-001, verify current GitHub HEAD, Main SHA, CI and no active run; read AGENTS.md, DONANIM.md, RESOURCE_BASELINE.md, MASTER_PLAN.md, PLAN_SCOPE.json, PHASE/TASK/CROSS_PHASE registers, CHECKPOINT, risk/debt/decision/change records, CI policy/evidence/protocol, CLOUD_BACKTEST_PROTOCOL, REPO_REGISTER and REPO-INTEGRATION-TRACKING, and relevant close/handoff docs. Read existing Notion phase/task/dashboard records and sync after every task/status/CI change. Follow repository review protocol; no dependency addition without explicit approval.

Boundaries: one task/one required CI, no push while CI is active, no unnecessary worktree/branch, clean checkout, `v6-foundation` only. Main/V5 protected, Paper Only, 0 TL, no real-money order, no model activation or paid resource. CPU/GPU choice must be task-specific; target-PC capacity/latency remains UNKNOWN and no new local component can be activated without its measurement gate.

## New-chat continuation prompt

Continue MemoBot Hisse V6 Quant on `wolcady/Memobot-Hisse`, branch `v6-foundation`, Phase 16 V6-RSK. Start with V6-RSK-001 only after verifying the exact PRB phase-close commit and its successful closure CI, current Main SHA, clean single checkout, no active CI, and PRB/OPR dependency status DONE. Read and follow current AGENTS.md and all required V6 registers/protocols; compare Notion. Implement only the RSK-001 master-plan scope: separate BIST/US/OPT capital, currency and risk-budget contracts; immutable V5 risk ceilings; BIST recommendation/simulation only; US equity/options shared broker-account exposure. Do not change limits or activate orders. Preserve incoming V6-XPH-0003 at RSK-003. Keep XPH-0008 open at LRN-004 for authorized real-data PRB calibration/after-cost EV locked-OOS and NWS news/no-news comparison; no waiver or empirical claim. Use one task/one CI and sync Notion. Paper Only, 0 TL, Main/V5 protected.
