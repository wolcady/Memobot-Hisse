# PHASE-19-HANDOFF — V6-UIX

## Verified ORC close

ORC technical scope is 6/6 (`docs/v6/PHASE-19-CLOSE.md`). The ORC-006 closure-record CI (this commit) must pass governance, full `npm test` and build before any V6-UIX task. V6-XPH-0041 retargeted from V6-ORC-003 to V6-REL-002 on 2026-12-23 (V6-ADR-0054/V6-CHG-0028), preserving OPEN/HIGH/blocking. Verify the exact closure-record HEAD and its CI before any UIX task.

## Next phase preflight

V6-UIX (Phase 20, plan p.39) depends on V6-UXF, V6-CLD, V6-BQT, V6-UQT, V6-OQT, V6-LRN and V6-ORC — all now DONE. Title: "V5 arayüzünün tamamının yenilenmesi" (full renewal of the V5 interface). Review Master Plan p.39 for the exact task breakdown before V6-UIX-001; this is a UI-surface phase, likely with its own distinct risk profile (what gets displayed/exposed vs. what gets activated) — read the plan text carefully before assuming the ORC-style pure-contract pattern transfers directly.

Incoming findings at UIX: none currently found targeting V6-UIX in `docs/v6/CROSS_PHASE_REGISTER.json` as of this handoff — re-verify with `scripts/v6-cross-phase.py self-test` / the `report()` helper for `V6-UIX` before starting, since registers may have changed.

Outgoing obligations to keep visible, unchanged by this phase close: V6-XPH-0041 (now V6-REL-002, OPEN/HIGH/blocking, real broker/PAPER-path integration), V6-XPH-0008/0037/0011 (all V6-REL-005, real-data retests pending actual bot/broker/data access), V6-XPH-0039/0040/0042 (V6-OPS-005, VALIDATING), V6-XPH-0038/V6-RISK-0012 (V6-REL-001). Do not close, defer or waive any without evidence and owner approval.

## Mandatory reading and controls

Before V6-UIX-001 verify current GitHub HEAD, Main SHA, CI and no active run. Read AGENTS.md, DONANIM.md, RESOURCE_BASELINE.md, MASTER_PLAN.md, PLAN_SCOPE.json, PHASE/TASK/CROSS_PHASE/RISK/DECISION/CHANGE/DEBT/DEFERRAL registers, CHECKPOINT, CI_PROTOCOL/CI_POLICY/CI_EVIDENCE, CLOUD_BACKTEST_PROTOCOL.md, REPO_REVIEW_PROTOCOL.md, REPO_REGISTER.json, REPO-INTEGRATION-TRACKING.md, NOTION_TRACKING_PROTOCOL.md and this close/handoff. Read existing Notion task/phase/dashboard records and sync on every status/CI change; GitHub registers prevail.

Current model-selection guidance (21.12.2026, superseding prior ADRs): Instant default and active development model; only escalate to Luna Medium when Instant is genuinely insufficient, then return to Instant. One task, one required CI, no push while CI is active, reuse verified unchanged context. CPU/GPU choice per task; target-PC capacity and latency UNKNOWN; no local activation without the OPS-001 measurement gate. Main/V5 protected, Paper Only, 0 TL, no real-money or BIST order, no model activation, no paid resource, no dependency without explicit approval.

A UI-renewal phase likely touches what the person sees and controls, not just backend contracts — pay particular attention to any task that could expose, or create a path toward, a live activation/order control, and treat that as its own explicit-approval gate per the standing safety rules, separate from the CI/governance gates above.

## New-chat continuation prompt

Continue MemoBot Hisse V6 Quant on `wolcady/Memobot-Hisse`, branch `v6-foundation`, Phase 20 V6-UIX. First verify the ORC phase-close commit and its successful CI, current Main SHA, clean checkout, no active CI, and PRB/RSK/LRN/EXE/ORC all DONE. Read and follow current AGENTS.md, DONANIM.md and all required V6 registers/protocols; compare Notion. Start V6-UIX-001 per Master Plan p.39. Keep V6-XPH-0041 (now V6-REL-002), V6-XPH-0008/0037/0011 (V6-REL-005), V6-XPH-0039/0040/0042 (V6-OPS-005) and V6-XPH-0038/V6-RISK-0012 (V6-REL-001) visible; none closed/deferred/waived without evidence and owner approval. One task/one CI, Notion sync, Paper Only, 0 TL, Main/V5 protected.
