# PHASE-17-HANDOFF — V6-LRN

## Verified EXE close

EXE technical scope is 6/6 (`docs/v6/PHASE-17-CLOSE.md`). The EXE-006 closure-record CI [51386432774](https://github.com/wolcady/Memobot-Hisse/actions/runs/51386432774) passed governance, full `npm test` (958 total, 949 pass, 2 pre-existing environment-only fail, 7 skip) and build. V6-XPH-0003 and V6-XPH-0036 both owner-approved CLOSED/VERIFIED on 23.12.2026. Verify the exact closure-record HEAD and its CI before any LRN task.

## Next phase preflight

V6-LRN (Phase 18, plan p.37) depends on V6-CLD, V6-VAL, V6-PRB, V6-RSK and V6-EXE, all DONE. Output: autonomous learning event contract, custom-outcome research, Optuna hyperparameter search, Champion–Challenger evaluation, model registry/drift, candidate approval and rollback. No new repo candidate declared for LRN in the Master Plan beyond existing accepted research tooling (Optuna already reconciled in `REPO-INTEGRATION-TRACKING.md`); review any new alternative under `REPO_REVIEW_PROTOCOL.md` before use.

First task V6-LRN-001 — "Olay sözleşmesi" (event contract): per Master Plan V1.1 p.37, a deterministic, synthetic-evidence event/log contract for learning runs (what gets recorded, how it is keyed, and how it stays separable from the user's own manual trade history, mirroring the privacy pattern already proven at EXE-006). No training run, no model activation, no real data pull without separate approval.

Incoming findings at LRN:
- V6-XPH-0008 IN_PROGRESS, MEDIUM, nonblocking → V6-LRN-004 (Champion–Challenger): actual data OOS/model comparison; AFFECTS; PENDING_VERIFICATION; original acceptance and retest retained; not CLOSED/DEFERRED/waived without evidence and owner approval.

Outgoing obligations to keep visible: V6-XPH-0041 (HIGH, blocking, ORC-003; RSK-001..006 and EXE-002/003/004 runtime hard-veto integration and regressions before any activation), V6-XPH-0039/0040/0042 (OPS-005 dependency security, VALIDATING pending final owner closure), V6-XPH-0038 / V6-RISK-0012 (REL-001, Riskfolio-Lib/Pillow benchmark-only exception). Do not close, defer or waive without evidence and owner approval.

## Mandatory reading and controls

Before LRN-001 verify current GitHub HEAD, Main SHA, CI and no active run. Read AGENTS.md, DONANIM.md, RESOURCE_BASELINE.md, MASTER_PLAN.md, PLAN_SCOPE.json, PHASE/TASK/CROSS_PHASE/RISK/DECISION/CHANGE/DEBT/DEFERRAL registers, CHECKPOINT, CI_PROTOCOL/CI_POLICY/CI_EVIDENCE, CLOUD_BACKTEST_PROTOCOL.md, REPO_REVIEW_PROTOCOL.md, REPO_REGISTER.json, REPO-INTEGRATION-TRACKING.md, NOTION_TRACKING_PROTOCOL.md and this close/handoff. Read existing Notion task/phase/dashboard records and sync on every status/CI change; GitHub registers prevail.

Model use follows the current AGENTS.md section (21.12.2026: Instant default; Luna Medium only when genuinely required). Low-consumption protocol (ADR-0024): one task, one required CI, no push while CI is active, reuse verified unchanged context. CPU/GPU choice per task; target-PC capacity and latency UNKNOWN; no local activation without the OPS-001 measurement gate. Main/V5 protected, Paper Only, 0 TL, no real-money or BIST order, no model activation, no paid resource, no dependency without explicit approval.

## New-chat continuation prompt

Continue MemoBot Hisse V6 Quant on `wolcady/Memobot-Hisse`, branch `v6-foundation`, Phase 18 V6-LRN. First verify the EXE phase-close commit and its successful CI, current Main SHA, clean checkout, no active CI, and CLD/VAL/PRB/RSK/EXE DONE. Read and follow current AGENTS.md, DONANIM.md and all required V6 registers/protocols; compare Notion. Start V6-LRN-001 only: a deterministic learning-event/log contract, synthetic evidence, keeping the user's manual trade history private; no training run or model activation. Keep incoming XPH-0008 (LRN-004) open until its exact acceptance and retest; keep XPH-0041 (ORC-003), XPH-0039/0040/0042 (OPS-005) and XPH-0038/RISK-0012 (REL-001) visible. Review any new LRN repo candidate under the repo protocol before use. One task/one CI, Notion sync, Paper Only, 0 TL, Main/V5 protected.
