# PHASE-20-HANDOFF — V6-REP

## Verified V6-UIX close

V6-UIX technical scope is 7/7 (`docs/v6/PHASE-20-CLOSE.md`). The V6-UIX-007 closure-record CI must pass governance, full `npm test` and build before any V6-REP task (one flaky, unrelated `server/connections/connections.test.ts` failure was seen and confirmed non-reproducible by rerun on that same commit — verify the exact closure-record HEAD and its final green CI before any V6-REP task). V6-XPH-0030/0031/0032/0034/0041 retargeted from V6-UIX-001/007 to V6-REL-002 during this phase, preserving OPEN/HIGH/blocking. V6-XPH-0033 retargeted from V6-UIX-005 to V6-REL-005, same treatment. V6-XPH-0019 (MEDIUM, non-blocking) deliberately left open against V6-UIX-004, carried to V6-REP-002.

## Next phase preflight

V6-REP (Phase 21, plan p.40) depends on V6-UXF (satisfied via V6-UIX), V6-LRN and V6-ORC — all now DONE. Title: "Raporlama, Telegram ve proje takibi" (reporting, Telegram and project tracking). Tasks V6-REP-001 through V6-REP-006. Review Master Plan p.40 for the exact task breakdown before V6-REP-001.

V6-REP-002 explicitly carries forward V6-XPH-0019's retest_plan ("UIX-004/REP-002 sentetik incomplete, timeout, failed, retry, complete") — read that finding's full record in `CROSS_PHASE_REGISTER.json` before starting V6-REP-002, since it is this phase's one still-open incoming item from V6-UIX.

Incoming findings at V6-REP: re-verify with `scripts/v6-cross-phase.py self-test` / the `report()` helper for `V6-REP` before starting, since registers may have changed since this handoff. As of this handoff, V6-XPH-0019 is the only record with `target_phase_id: "V6-UIX"` still OPEN (non-blocking); confirm whether any record targets `V6-REP` directly once V6-REP tasks are read.

Outgoing obligations to keep visible, unchanged by this phase close: V6-XPH-0030/0031/0032/0034/0041 (all V6-REL-002, OPEN/HIGH/blocking, real route-parity/WCAG/remote-auth/broker-PAPER-path evidence), V6-XPH-0033/0008/0037/0011 (all V6-REL-005, real-data/model retests pending actual bot/broker/data access), V6-XPH-0039/0040/0042 (V6-OPS-005, VALIDATING), V6-XPH-0038/V6-RISK-0012 (V6-REL-001), V6-XPH-0019 (V6-UIX-004, non-blocking, retest named at V6-REP-002). Do not close, defer or waive any without evidence and owner approval.

## Mandatory reading and controls

Before V6-REP-001 verify current GitHub HEAD, Main SHA, CI and no active run. Read AGENTS.md, DONANIM.md, RESOURCE_BASELINE.md, MASTER_PLAN.md, PLAN_SCOPE.json, PHASE/TASK/CROSS_PHASE/RISK/DECISION/CHANGE/DEBT/DEFERRAL registers, CHECKPOINT, CI_PROTOCOL/CI_POLICY/CI_EVIDENCE, CLOUD_BACKTEST_PROTOCOL.md, REPO_REVIEW_PROTOCOL.md, REPO_REGISTER.json, REPO-INTEGRATION-TRACKING.md, NOTION_TRACKING_PROTOCOL.md and this close/handoff. Read existing Notion task/phase/dashboard records and sync on every status/CI change; GitHub registers prevail.

Current model-selection guidance (21.12.2026, superseding prior ADRs): Instant default and active development model; only escalate to Luna Medium when Instant is genuinely insufficient, then return to Instant. One task, one required CI, no push while CI is active, reuse verified unchanged context. CPU/GPU choice per task; target-PC capacity and latency UNKNOWN; no local activation without the OPS-001 measurement gate. Main/V5 protected, Paper Only, 0 TL, no real-money or BIST order, no model activation, no paid resource, no dependency without explicit approval.

A reporting/Telegram phase likely touches outbound notification and project-tracking surfaces (what gets sent, to whom, and what gets logged where) — pay particular attention to any task that could expose, or create a path toward, an actual dispatch/send capability (the V6-UIX-006 manual-controls precedent hardcoded `actualDispatch: false` for exactly this reason), and treat any real send/dispatch as its own explicit-approval gate per the standing safety rules, separate from the CI/governance gates above.

## New-chat continuation prompt

Continue MemoBot Hisse V6 Quant on `wolcady/Memobot-Hisse`, branch `v6-foundation`, Phase 21 V6-REP. First verify the V6-UIX phase-close commit and its successful CI, current Main SHA, clean checkout, no active CI, and UXF/LRN/ORC all DONE. Read and follow current AGENTS.md, DONANIM.md and all required V6 registers/protocols; compare Notion. Start V6-REP-001 per Master Plan p.40. Keep V6-XPH-0030/0031/0032/0034/0041 (V6-REL-002), V6-XPH-0033/0008/0037/0011 (V6-REL-005), V6-XPH-0039/0040/0042 (V6-OPS-005), V6-XPH-0038/V6-RISK-0012 (V6-REL-001) and V6-XPH-0019 (V6-UIX-004, non-blocking, retest named at V6-REP-002) visible; none closed/deferred/waived without evidence and owner approval. One task/one CI, Notion sync, Paper Only, 0 TL, Main/V5 protected.
