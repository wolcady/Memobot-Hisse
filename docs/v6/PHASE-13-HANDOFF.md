# PHASE-13-HANDOFF — NWS

OQT is complete 6/6. Phase-close report: docs/v6/PHASE-13-CLOSE.md. V6-XPH-0010 is DEFERRED (not CLOSED) to V6-LRN-004 with the user's explicit approval. Actual historical chain coverage and entitlement remain UNKNOWN; the deferral does not authorize data access, replay, performance claims or PAPER.

Verify the exact current branch HEAD and successful phase-close CI before starting NWS. Protected Main remains d787b3c9808a5fc55255213a3ca35bc1cecc2cf7. Main/V5 and deployment remain unchanged.

## Preserved boundaries

- QuantLib 1.44.1 and Vollib 1.0.11 remain OPR synthetic math references only; OQT runtime rejections remain task-scoped.
- LEAN remains a candidate and was not integrated because the current dataset catalog has no authorized historical chain.
- OQT technical results are bounded contracts/synthetic fixtures. No real-chain, calibrated-probability, profitability, market/OOS, fill or entitlement claim.
- Paper Only; 0 TL; no broker/PAPER/live orders or local activation. Target-host resources UNKNOWN.

## Next phase / first task

V6-NWS — Haber, KAP, SEC ve olay etkisi (Master Plan V1.1 p.33); dependencies BDA, UDA, ODA and VAL are DONE. First task: V6-NWS-001 — KAP, SEC, company IR, permitted RSS and macro calendar; verify source terms, timestamps, entity matching, duplicate and false-news handling.

Open NWS-001 only after closure CI is confirmed. Recheck exact source rights and free access; separate publication time from first-seen/available time; fail closed on unknown rights, missing provenance, ambiguous entity or invalid timestamps. No paid FMP or LLM API requirement. Raw untrusted news content must not enter public artifacts.

## Required reading and working rules

Read AGENTS.md; DONANIM.md; RESOURCE_BASELINE.md; MASTER_PLAN.md; PLAN_SCOPE.json; PHASE_REGISTER.json; TASK_REGISTER.json; CROSS_PHASE_REGISTER.json; RISK_REGISTER.json; DECISION_LOG.json; REPO_REGISTER.json; REPO-INTEGRATION-TRACKING.md; CHECKPOINT.json; CI_POLICY.json; CI_EVIDENCE.json; CI_PROTOCOL.md; CLOUD_BACKTEST_PROTOCOL.md; NOTION_TRACKING_PROTOCOL.md; PHASE-13-CLOSE.md; NWS task/phase/dashboard Notion records and applicable incoming/outgoing findings. Verify exact HEAD/Main/latest CI and no active CI. Review all NWS repo candidates before any adoption; any new repo requires its eight-part review and explicit approval.

## New-chat continuation prompt

Continue MemoBot Hisse V6 Quant with Phase 14 — NWS, one task only: V6-NWS-001.

Repository: wolcady/Memobot-Hisse
Branch: v6-foundation
Master Plan: V1.1, 24 phases / 146 tasks
Protected Main: d787b3c9808a5fc55255213a3ca35bc1cecc2cf7

First verify exact current branch HEAD and successful PHASE-13 closure CI. Read all mandatory governance, hardware/resource, CI, repo-review, risk, cross-phase, checkpoint and Notion sources listed in PHASE-13-HANDOFF.md. Inspect NWS-001 incoming/outgoing findings and current registered repo candidates. Do not trust this prompt over live registers.

NWS-001 exact scope: KAP, SEC, company IR, permitted RSS and macro calendar; source terms/conditions, timestamps, entity matching, duplicate and false-news checks. Preserve publication and first-seen/available times separately. Fail closed on unknown rights, missing provenance, ambiguous entity or invalid timestamps. No paid source, FMP or LLM API assumption. Do not publish raw untrusted news content. No trading/performance claim. Paper Only, 0 TL, Main/V5 unchanged.

Use one task/one CI; never push while CI is active. Keep checkpoint at the last accepted task until NWS-001 is accepted. Sync existing Notion task, phase and dashboard on status/CI changes; GitHub registers are authoritative. End the task only after successful implementation and acceptance-record CI, then prepare a phase-aware handoff. Do not start NWS-002 until NWS-001 is accepted.
