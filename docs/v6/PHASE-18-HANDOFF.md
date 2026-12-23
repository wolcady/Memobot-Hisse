# PHASE-18-HANDOFF — V6-ORC

## Verified LRN close

LRN technical scope is 6/6 (`docs/v6/PHASE-18-CLOSE.md`). The LRN-006 closure-record CI `51403546235` passed governance, full `npm test` and build. V6-XPH-0008, V6-XPH-0037 and V6-XPH-0011 all retargeted to V6-REL-005 on 2026-12-23 (V6-ADR-0053 / V6-CHG-0027). Verify the exact closure-record HEAD and its CI before any ORC task.

## Next phase preflight

V6-ORC (Phase 19, plan p.38) depends on V6-PRB, V6-RSK, V6-LRN and V6-EXE, all DONE. Output: three independent orchestrators (presumably BIST/US/OPT per engine) and a shared control layer. Review Master Plan p.38 for the exact task breakdown before V6-ORC-001.

Incoming findings at ORC:
- V6-XPH-0041 OPEN, HIGH, blocking → V6-ORC-003: RSK-001..006 and EXE-002/003/004 persisted latch/kill/mismatch, shared pool and broker-unknown no-new-risk runtime hard-veto integration before any activation. This is HIGH and blocking — treat as a hard gate on V6-ORC-003, not a background note.

Outgoing obligations to keep visible: V6-XPH-0039/0040/0042 (V6-OPS-005, VALIDATING pending final owner closure), V6-XPH-0038 / V6-RISK-0012 (V6-REL-001, Riskfolio-Lib/Pillow benchmark-only exception), V6-XPH-0008/0037/0011 (all three now V6-REL-005, real-data retests pending actual bot/broker/data access). Do not close, defer or waive any without evidence and owner approval.

## Mandatory reading and controls

Before ORC-001 verify current GitHub HEAD, Main SHA, CI and no active run. Read AGENTS.md, DONANIM.md, RESOURCE_BASELINE.md, MASTER_PLAN.md, PLAN_SCOPE.json, PHASE/TASK/CROSS_PHASE/RISK/DECISION/CHANGE/DEBT/DEFERRAL registers, CHECKPOINT, CI_PROTOCOL/CI_POLICY/CI_EVIDENCE, CLOUD_BACKTEST_PROTOCOL.md, REPO_REVIEW_PROTOCOL.md, REPO_REGISTER.json, REPO-INTEGRATION-TRACKING.md, NOTION_TRACKING_PROTOCOL.md and this close/handoff. Read existing Notion task/phase/dashboard records and sync on every status/CI change; GitHub registers prevail.

Low-consumption protocol (ADR-0024): one task, one required CI, no push while CI is active, reuse verified unchanged context. CPU/GPU choice per task; target-PC capacity and latency UNKNOWN; no local activation without the OPS-001 measurement gate. Main/V5 protected, Paper Only, 0 TL, no real-money or BIST order, no model activation, no paid resource, no dependency without explicit approval.

Any future retest of V6-XPH-0008/0037/0011 at V6-REL-005 requires actual owner bot/broker/data-provider access that no sandboxed CI/repo session has; do not fabricate or simulate real-data evidence for these in place of that access.

## New-chat continuation prompt

Continue MemoBot Hisse V6 Quant on `wolcady/Memobot-Hisse`, branch `v6-foundation`, Phase 19 V6-ORC. First verify the LRN phase-close commit and its successful CI, current Main SHA, clean checkout, no active CI, and PRB/RSK/LRN/EXE DONE. Read and follow current AGENTS.md, DONANIM.md and all required V6 registers/protocols; compare Notion. Start V6-ORC-001 per Master Plan p.38. Treat V6-XPH-0041 (HIGH, blocking V6-ORC-003) as a hard gate — no runtime hard-veto integration, no activation without it resolved. Keep V6-XPH-0039/0040/0042 (OPS-005), V6-XPH-0038/RISK-0012 (REL-001) and V6-XPH-0008/0037/0011 (all three now REL-005) visible; none closed/deferred/waived without evidence and owner approval. One task/one CI, Notion sync, Paper Only, 0 TL, Main/V5 protected.
