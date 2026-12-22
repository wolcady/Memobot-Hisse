# PHASE-13-HANDOFF — NWS

OQT is complete 6/6. Phase close report: docs/v6/PHASE-13-CLOSE.md. In the next phase chat, verify this handoff commit's exact branch HEAD and successful closure CI before any NWS work. V6-OQT-006 implementation CI 51121030138/job 157866392703 and all six task acceptance runs are recorded in TASK_REGISTER.json/CI_EVIDENCE.json. XPH-0010 remains IN_PROGRESS, MEDIUM/nonblocking; its retest shows actual historical chains/entitlement UNKNOWN and does not waive the rejected-candidate archive requirement.

## Phase closure boundaries

- Main SHA d787b3c9808a5fc55255213a3ca35bc1cecc2cf7 remains unchanged. Main/V5 and deployment unchanged.
- QuantLib/Vollib remain OPR synthetic math references only; OQT runtime rejections unchanged. LEAN remains a candidate and was not integrated in OQT-006.
- OQT results are bounded technical contracts and synthetic fixtures. No real-chain, calibrated-probability, profitability, market/OOS, fill or entitlement claim. Paper Only; 0 TL; no broker/PAPER/live orders.
- Dataset register is empty; ODA-005 is synthetic-only; native option backtest is previously admitted virtual-position observation replay, not full historical chain replay. RISK-0001/0002 remain open; resource/host evidence UNKNOWN.
- No new dependencies or source rights were added.

## Next phase / first task

V6-NWS — Haber, KAP, SEC ve olay etkisi (Master Plan V1.1 p.33). Dependencies BDA, UDA, ODA and VAL are DONE. Next task is V6-NWS-001: KAP, SEC, company IR, permitted RSS and macro calendar; source conditions, timestamps, entity matching, duplicate and false-news checks.

Open only NWS-001 after verifying this phase's closure CI and current repo registers. Re-check exact source rights and free access; separate publication time from first-seen/available time; do not assume a source or data entitlement. No paid FMP or LLM API requirement. Preserve untrusted-news boundaries and no raw-content publication.

## Required reading and working rules

Read AGENTS.md; DONANIM.md; RESOURCE_BASELINE.md; MASTER_PLAN.md; PLAN_SCOPE.json; PHASE_REGISTER.json; TASK_REGISTER.json; CROSS_PHASE_REGISTER.json; RISK_REGISTER.json; DECISION_LOG.json; REPO_REGISTER.json; REPO-INTEGRATION-TRACKING.md; CHECKPOINT.json; CI_POLICY.json; CI_EVIDENCE.json; CI_PROTOCOL.md; CLOUD_BACKTEST_PROTOCOL.md; NOTION_TRACKING_PROTOCOL.md; previous phase CLOSE/HANDOFF; NWS task/phase/dashboard Notion records; relevant incoming/outgoing findings. Verify current HEAD, protected Main, latest CI and no active CI. Check all repo candidates before any adoption; new repository installation/integration requires its eight-part review and explicit approval.

## New-chat continuation prompt

Continue MemoBot Hisse V6 Quant in Phase 14 — NWS, one task only: V6-NWS-001.

Repository: wolcady/Memobot-Hisse
Branch: v6-foundation
Master Plan: V1.1, 24 phases / 146 tasks
Protected Main: d787b3c9808a5fc55255213a3ca35bc1cecc2cf7

First verify exact current branch HEAD and successful PHASE-13 closure CI. Read all mandatory governance, hardware/resource, CI, repo-review, risk, cross-phase, checkpoint and Notion sources listed in PHASE-13-HANDOFF.md. Check NWS-001 incoming/outgoing findings, registered candidates and the existing Notion NWS task/phase/dashboard. Do not infer state from this prompt if live registers differ.

NWS-001 exact scope: KAP, SEC, company IR, permitted RSS and macro calendar; source terms/conditions, timestamp, entity matching, duplicate and false-news checks. Preserve publication and first-seen times separately; fail closed on unknown rights, missing provenance, ambiguous entity or invalid timestamps. No paid source, paid FMP or LLM API assumption. No raw untrusted news content in public artifacts. No trading/market effect or performance claim. Paper Only, 0 TL, Main/V5 unchanged.

Use one task/one CI, no push while CI is active. Keep checkpoint at the last accepted task until NWS-001 is accepted. Sync existing Notion task, phase and dashboard on status/CI changes; GitHub registers prevail. End the task only after successful implementation and acceptance-record CI, then prepare a phase-aware handoff. Do not start NWS-002 until NWS-001 is accepted.
