# PHASE-21-HANDOFF — V6-OPS

## Verified V6-REP close

V6-REP technical scope is 6/6 (`docs/v6/PHASE-21-CLOSE.md`). The V6-REP-006 closure-record CI must pass governance, full `npm test` and build before any V6-OPS task. Three cross-phase findings were **closed with real evidence** in this phase rather than carried or retargeted — V6-XPH-0019 at V6-REP-002, V6-XPH-0005 at V6-REP-003 and V6-XPH-0004 at V6-REP-005 — each the mechanical conclusion of its own retest_plan, which asked for synthetic or fixture evidence this session could produce (V6-ADR-0059/0060/0061, V6-CHG-0033/0034/0035). `scripts/v6-cross-phase.py report --phase V6-REP` returns `closure_ready: true, open_incoming: []`.

## Next phase preflight — read this before V6-OPS-001

V6-OPS (Phase 22, plan p.41, "Kaynak, güvenlik ve Bekçi sertleştirme") depends on V6-CLD, V6-UIX, V6-EXE and V6-REP — all now DONE. Tasks V6-OPS-001 through V6-OPS-006.

**V6-OPS carries by far the heaviest incoming finding set of any remaining phase: eleven records, five of them HIGH and blocking.** Re-verify with `scripts/v6-cross-phase.py report --phase V6-OPS` before starting, since registers may have changed since this handoff. As of this handoff:

| Record | Status | Severity | Target | Nature |
| --- | --- | --- | --- | --- |
| V6-XPH-0001 | IN_PROGRESS | HIGH, blocking | V6-OPS-001 | Real target-host CPU/RSS/VRAM/disk/latency measurement (with V6-RISK-0011) |
| V6-XPH-0015 | IN_PROGRESS | HIGH, blocking | V6-OPS-003 | Real cloud outage/quota/dataset-error and fallback behaviour |
| V6-XPH-0029 | IN_PROGRESS | HIGH, blocking | V6-OPS-003 | Same gate, companion record |
| V6-XPH-0016 | VALIDATING | HIGH, blocking | V6-OPS-002 | Real shared lease / stop / egress enforcement |
| V6-XPH-0022 | OPEN | HIGH, blocking | V6-OPS-005 | Actual runtime inventory and security (from SEC-003) |
| V6-XPH-0039 | VALIDATING | HIGH | V6-OPS-005 | Non-blocking |
| V6-XPH-0042 | VALIDATING | HIGH | V6-OPS-005 | Non-blocking |
| V6-XPH-0040 | VALIDATING | MEDIUM | V6-OPS-005 | Non-blocking |
| V6-XPH-0006 | OPEN | MEDIUM | V6-OPS-002 | Non-blocking |
| V6-XPH-0018 | OPEN | MEDIUM | V6-OPS-002 | Non-blocking |
| V6-XPH-0014 | OPEN | MEDIUM | V6-OPS-004 | Non-blocking |

Read each record's full `acceptance` and `retest_plan` in `CROSS_PHASE_REGISTER.json` *before* writing any V6-OPS code, and classify it honestly:

- **Fixture/synthetic-resolvable** — if a finding's own retest_plan asks for synthetic or fixture evidence, build that evidence and CLOSE it, as V6-REP did three times. Record an ADR+CHG pair for each closure.
- **Real-measurement-gated** — most of the HIGH/blocking records here need actual target-PC measurement, real cloud outage behaviour or real runtime/egress enforcement, which a sandboxed session cannot produce. Do not fabricate, waive or silently defer. Where the finding's own retest_plan names a single later destination, retarget mechanically; where it does not, or where alternatives genuinely differ, ask the owner with explicit options (the V6-XPH-0030/0031/0033/0034 precedent).

Note the hard phase-closure gate: `scripts/v6-ci-gate.py verify`/`self-test` refuses a phase DONE while **any** incoming finding of **any** severity (OPEN/IN_PROGRESS/VALIDATING/REOPENED) still targets it — stricter than the task-level gate, which only blocks on blocking findings. With eleven incoming records, plan for this from the start of the phase rather than discovering it at closure.

V6-OPS-001 in particular is the project's standing real-host measurement gate (`V6-XPH-0001` / `V6-RISK-0011`): no new local component is activated without measurement, and real values stay UNKNOWN until measured on the target PC. The hardware is owner-confirmed as physically installed (18.12.2026) but real load and resource measurement remain UNKNOWN — see `DONANIM.md` and `docs/v6/PC-SETUP-HANDOFF.md`.

Outgoing obligations unchanged by this phase close: V6-XPH-0030/0031/0032/0034/0041 (all V6-REL-002, OPEN/HIGH/blocking — real route-parity, WCAG 2.2 AA, remote read-only auth and broker PAPER-path evidence), V6-XPH-0033/0008/0037/0011 (all V6-REL-005, real-data/model retests), V6-XPH-0038/V6-RISK-0012 (V6-REL-001). Do not close, defer or waive any without evidence and owner approval.

## Mandatory reading and controls

Before V6-OPS-001 verify current GitHub HEAD, Main SHA, CI and no active run. Read AGENTS.md, DONANIM.md, RESOURCE_BASELINE.md, PC-SETUP-HANDOFF.md, MASTER_PLAN.md, PLAN_SCOPE.json, PHASE/TASK/CROSS_PHASE/RISK/DECISION/CHANGE/DEBT/DEFERRAL registers, CHECKPOINT, CI_PROTOCOL/CI_POLICY/CI_EVIDENCE, CLOUD_BACKTEST_PROTOCOL.md, REPO_REVIEW_PROTOCOL.md, REPO_REGISTER.json, REPO-INTEGRATION-TRACKING.md, NOTION_TRACKING_PROTOCOL.md and this close/handoff. Read existing Notion task/phase/dashboard records and sync on every status/CI change; GitHub registers prevail.

Current model-selection guidance (21.12.2026, superseding prior ADRs): Instant default and active development model; only escalate to Luna Medium when Instant is genuinely insufficient, then return to Instant. One task, one required CI, no push while CI is active, reuse verified unchanged context. CPU/GPU choice per task; target-PC capacity and latency UNKNOWN; no local activation without the OPS-001 measurement gate. Main/V5 protected, Paper Only, 0 TL, no real-money or BIST order, no model activation, no paid resource, no dependency without explicit approval.

A resource/security/watchdog hardening phase touches exactly the surfaces the project has protected most carefully all along: process isolation and thread limits, disk guards, secret scanning, dependency/SBOM, access boundaries, egress and permission tests, graceful shutdown and DB backup/restore. Pay particular attention to any task that could create a path toward an actual activation, an actual egress, a weakened security control or a real credential test — V6-OPS-005's scope names secret scanning and egress/permission tests explicitly, and those remain owner-approval gates separate from CI/governance. The V6-REP precedent of fixing a safe value structurally (`actualDispatch`, `actualMailSent`, `modelActivationPerformed` all hardcoded false, never caller-overridable) is the pattern to continue wherever a contract describes a capability it must never exercise.

## New-chat continuation prompt

Continue MemoBot Hisse V6 Quant on `wolcady/Memobot-Hisse`, branch `v6-foundation`, Phase 22 V6-OPS. First verify the V6-REP phase-close commit and its successful CI, current Main SHA, clean checkout, no active CI, and V6-CLD/V6-UIX/V6-EXE/V6-REP all DONE. Read and follow current AGENTS.md, DONANIM.md and all required V6 registers/protocols; compare Notion. **Before writing any V6-OPS code, read all eleven incoming findings targeting V6-OPS** (V6-XPH-0001/0006/0014/0015/0016/0018/0022/0029/0039/0040/0042 — five HIGH and blocking) and classify each as fixture-resolvable (build the evidence and close it, as V6-REP did for V6-XPH-0019/0005/0004) or real-measurement-gated (retarget mechanically where the retest_plan names one destination, otherwise ask the owner with explicit options). Remember the phase-closure gate refuses a phase DONE while any incoming finding of any severity still targets it. Start V6-OPS-001 per Master Plan p.41 — the project's standing real-host measurement gate; real values stay UNKNOWN until measured. Keep V6-XPH-0030/0031/0032/0034/0041 (V6-REL-002), V6-XPH-0033/0008/0037/0011 (V6-REL-005) and V6-XPH-0038/V6-RISK-0012 (V6-REL-001) visible; none closed/deferred/waived without evidence and owner approval. One task/one CI, Notion sync, Paper Only, 0 TL, Main/V5 protected.
