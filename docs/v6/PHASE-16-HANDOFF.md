# PHASE-16-HANDOFF — V6-EXE

## Verified RSK close

RSK technical scope is 6/6 (`docs/v6/PHASE-16-CLOSE.md`). The RSK-006 implementation CI [51361754111](https://github.com/wolcady/Memobot-Hisse/actions/runs/51361754111) passed governance, full `npm test` (873 total, 867 pass, 6 skip, 0 fail) and build. Verify the exact closure-record HEAD and its CI before any EXE task.

## Next phase preflight

V6-EXE (Phase 17, plan p.36) depends on RSK, OQT and UQT, all DONE. Output: BIST recommendation and US PAPER equity/option execution safety. Acceptance: mock and permitted PAPER tests; no real money and no BIST orders; option activation needs separate approval. Phase repo candidates: V6-R02, V6-R10 (review per REPO_REVIEW_PROTOCOL; no integration without approval).

First task V6-EXE-001 — "BIST öneri ve hedef/stop izleme; gecikme etiketi ve simülasyon; kullanıcı manuel işlem geçmişi özel kalır."

Incoming findings at EXE:
- V6-XPH-0003 IN_PROGRESS, MEDIUM, nonblocking → EXE-004: combined fail-closed US equity+option preflight using RSK-001 shared pool, RSK-003 same-underlying exposure and RSK-006 guard; legacy veto preserved; EXE regression.
- V6-XPH-0036 OPEN, MEDIUM, nonblocking → EXE-002: US PAPER real fill source vs virtual result separation.

Outgoing obligations to keep visible: V6-XPH-0041 (HIGH, blocking, ORC-003; EXE-002/003/004 must regress persisted latch/kill/mismatch records, shared pool and broker-unknown no-new-risk), V6-XPH-0039/0040 (OPS-005 dependency security), V6-XPH-0038 / V6-RISK-0012 (REL-001). Do not close, defer or waive without evidence and owner approval.

## Mandatory reading and controls

Before EXE-001 verify current GitHub HEAD, Main SHA, CI and no active run. Read AGENTS.md, DONANIM.md, RESOURCE_BASELINE.md, MASTER_PLAN.md, PLAN_SCOPE.json, PHASE/TASK/CROSS_PHASE/RISK/DECISION/CHANGE/DEBT/DEFERRAL registers, CHECKPOINT, CI_PROTOCOL/CI_POLICY/CI_EVIDENCE, CLOUD_BACKTEST_PROTOCOL.md, REPO_REVIEW_PROTOCOL.md, REPO_REGISTER.json, REPO-INTEGRATION-TRACKING.md, NOTION_TRACKING_PROTOCOL.md and this close/handoff. Read existing Notion task/phase/dashboard records and sync on every status/CI change; GitHub registers prevail.

Model use follows the current AGENTS.md section (Instant default; Luna Medium only when genuinely required). Low-consumption protocol (ADR-0024): one task, one required CI, no push while CI is active, reuse verified unchanged context. CPU/GPU choice per task; target-PC capacity and latency UNKNOWN; no local activation without the OPS-001 measurement gate. Main/V5 protected, Paper Only, 0 TL, no real-money or BIST order, no model activation, no paid resource, no dependency without explicit approval.

## New-chat continuation prompt

Continue MemoBot Hisse V6 Quant on `wolcady/Memobot-Hisse`, branch `v6-foundation`, Phase 17 V6-EXE. First verify the RSK phase-close commit and its successful CI, current Main SHA, clean checkout, no active CI, and RSK/OQT/UQT DONE. Read and follow current AGENTS.md, DONANIM.md and all required V6 registers/protocols; compare Notion. Start V6-EXE-001 only: BIST recommendation with target/stop tracking, delay labels and simulation; user manual trade history stays private; no BIST orders. Keep incoming XPH-0003 (EXE-004) and XPH-0036 (EXE-002) open until their exact acceptance and retest; keep XPH-0041 (ORC-003), XPH-0039/0040 (OPS-005) and XPH-0038/RISK-0012 (REL-001) visible. Review phase repo candidates R02 and R10 under the repo protocol. One task/one CI, Notion sync, Paper Only, 0 TL, Main/V5 protected.
