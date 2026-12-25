# PHASE-22-CLOSE — V6-OPS

Phase 22, "Kaynak, güvenlik ve Bekçi sertleştirme" (Master Plan p.41), closed 25.12.2026.
Tasks 6/6 DONE. Overall **140/146 (95.89%)**, phases **23/24 (95.83%)**.
Closing state: HEAD f6900b29c92b39961fa416f6fbc418cfbc89d599 / CI 51681377222 SUCCESS; the three
validators (`validate-v6-registers.py`, `v6-cross-phase.py self-test`, `v6-ci-gate.py verify`) pass,
and `v6-cross-phase.py report --phase V6-OPS` returns `closure_ready: true, open_incoming: []`.

## Accepted task evidence

| Task | Module | Commit / CI | Tests |
| --- | --- | --- | --- |
| V6-OPS-001 Hedef PC ölçümü | `shared/host-measurement-contract.ts` | 738ab5f / 51533724091 | 46 PASS |
| V6-OPS-002 Kaynak optimizasyonu | `shared/resource-optimization-contract.ts` | 0ab4871 / 51652338452 | 72 PASS |
| V6-OPS-003 Kesinti ve fallback | `shared/interruption-fallback-contract.ts` | 8d6ed41 / 51658106883 | 46 PASS |
| V6-OPS-004 Bekçi ve yedekleme | `shared/watchdog-backup-contract.ts` | 3abaa67 / 51661961432 | 57 PASS |
| V6-OPS-005 Güvenlik | `shared/security-inventory-contract.ts` | 7c33133 / 51670578621 | 40 + 10 PASS |
| V6-OPS-006 Pasif izleme ve recovery | `shared/passive-monitoring-contract.ts` | c7f7863 / 51673096585 | 35 PASS |

`server/ops` total 306/306. Full `npm test` at phase end 1956 pass / 7 skipped, plus the two
pre-existing, unrelated Linux-only renderer failures carried since earlier phases.

This phase is the first to take real measurements rather than only structural contracts. The
owner-approved opt-in CI jobs measured hosted runner capacity (4 vCPU, 15.61 GiB RAM, **85.85 GiB**
free disk — the protocol's "14 GB SSD" reference is badly understated), quant throughput
(1,336,960 samples/s), all three guards ENFORCED against real OS limits in child processes, an
upload reserve of ~6.8 s per 4 MiB (the 4 MiB durable write alone took 4.67 s on the runner against
85 ms in the workspace, ~55×), and a real checkpoint round-trip through GitHub artifact storage —
uploaded, local copy deleted, downloaded, 1,048,576 bytes verified byte-identical.

## Owner decisions in phase

- **V6-ADR-0062/0063** — thermal/SMART closure accepted as residual risk.
- **V6-ADR-0064/0065** (V6-CHG-0038/0039) — V6-OPS-001's acceptance narrowed to the measurement
  framework plus host baseline, after confirming that 0 of 26 `shared/*-contract.ts` modules are
  imported by runtime and the running process is a V5 shell with no `.env`. The removed measurement
  clauses were **moved, not dropped**: new finding V6-XPH-0043 (HIGH, BLOCKS, blocking) to
  V6-REL-004, alongside V6-XPH-0001 and V6-RISK-0011. `DEFERRED` was deliberately not used, since it
  would have silently removed these from the closure blocking set.
- **V6-ADR-0066** (V6-CHG-0040) — opt-in runner budget diagnostic approved; V6-XPH-0016 CLOSED/VERIFIED.
- **V6-ADR-0067** (V6-CHG-0041) — V6-XPH-0015 CLOSED/VERIFIED on the real round-trip.
- **V6-ADR-0068** (V6-CHG-0042) — V6-XPH-0029 closed: public-repo standard runner minutes are not
  metered and never touch the account budget; the five $0.00/$0.00 budgets with "Usage blocked" do
  not restrict this work, and ~15 CI runs this session with the Actions budget still at $0.00 spent
  are the empirical proof. The Overview's dollar amounts and per-repo breakdown were deliberately
  **not** written into this public repo.
- **V6-ADR-0069** — V6-XPH-0022 CLOSED after the owner ran the read-only target-host inventory.
- **V6-ADR-0070** (V6-CHG-0044) — V6-XPH-0039 → V6-REL-002, V6-XPH-0042 → V6-REL-003.
- **V6-ADR-0071** (V6-CHG-0045) — V6-XPH-0006, V6-XPH-0014 and V6-XPH-0018 → V6-REL-004; all three
  turn on V6-OPS-001's real target measurement, which each names in its own record.
- **V6-ADR-0072** (V6-CHG-0046) — a supply-chain gap found while investigating V6-XPH-0040 and
  unrelated to it: the Pillow version sat in both `requirements-borsapy.txt` and
  `requirements-ci-render-win-py312.lock.txt` with nothing keeping them in step. `v6-dependency-licenses.py`
  cannot see such a drift (line 28 leaves runtime manifest rows unresolved), which was verified by
  simulating a legitimate-looking upgrade: the license script passed and the new check caught it.
  `--self-test` went from 13 to 22 checks, enforced in CI via `validate-v6-registers.py:147`.
- **V6-ADR-0073** (V6-CHG-0047) — GHSA-rr9w-vmjp-9cg9 residual risk accepted; see below.

## Cross-phase reconciliation

Eleven findings targeted this phase at entry, five of them HIGH and blocking. **Five were closed on
real evidence** (V6-XPH-0015, 0016, 0022, 0029, 0040) and six were retargeted without being closed,
deferred or waived, each to the task its own `retest_plan` names:

| Finding | Severity | Disposition |
| --- | --- | --- |
| V6-XPH-0015 | HIGH, blocking | CLOSED/VERIFIED — real checkpoint round-trip |
| V6-XPH-0016 | HIGH, blocking | CLOSED/VERIFIED — measured runner capacity and duration budget |
| V6-XPH-0022 | HIGH, blocking | CLOSED/VERIFIED — read-only target-host inventory |
| V6-XPH-0029 | HIGH, blocking | CLOSED — public-repo minutes not metered |
| V6-XPH-0040 | MEDIUM | CLOSED/VERIFIED — owner accepted the residual risk |
| V6-XPH-0001 | HIGH, blocking | → V6-REL-004 (with new V6-XPH-0043 and V6-RISK-0011) |
| V6-XPH-0006 | MEDIUM | → V6-REL-004 |
| V6-XPH-0014 | MEDIUM | → V6-REL-004 |
| V6-XPH-0018 | MEDIUM | → V6-REL-004 |
| V6-XPH-0039 | HIGH | → V6-REL-002 |
| V6-XPH-0042 | MEDIUM | → V6-REL-003 |

**V6-XPH-0040 in detail.** Its acceptance offered two branches. The first — adopt a patched Pillow —
is not merely unreachable but **nonexistent**: PyPI's `pillow/json` was read directly and 13.0.0 of
16.10.2026 is still the latest with nothing after it, which Dependabot confirms with
`first_patched_version: None`. The second branch's evidence half was met and automated:
`v6-python-requirements.py` scans repository code for ImageMath and fails if it finds any, in CI and
on the target host through `watchdog.mjs:82`, and the only PIL use is `render.py` importing
`Image, ImageDraw, ImageFont`. Two further facts were established before the owner decided. The
defect (CVE-2026-137940, MEDIUM) is an `INT32_MIN / -1` overflow in ImageMath's `DIV_I`/`MOD_I`
macros whose outcome is a **crash**, not code execution or disclosure, and it needs both an ImageMath
divide/modulo call and a mode-`I` image from a crafted TIFF. No Python in the repository calls
`Image.open`, handles TIFF or uses `frombytes`/`fromarray` at all, and `render.py` uses Pillow
write-only — JSON on stdin, `Image.new`, PNG out — so the crafted-TIFF precondition has no entry
point. Pillow also cannot be removed: it is not borsapy's dependency but the repository's own, since
`render.py` imports PIL directly and `picture.ts:5` spawns it with `BORSAPY_PYTHON`, feeding the
V6-REP-003 (DONE) Telegram charts. The owner accepted the residual risk on 25.12.2026 after being
shown all of this. The acceptance is bounded: the auditor turns red if ImageMath is ever added, and
a patched release updates the pin — which V6-ADR-0072's agreement check now forces to happen in the
manifest and the CI lock together.

## Boundaries, resources and next step

No runtime, order, risk-gate or activation change in any of the six tasks; no dependency added,
removed or re-versioned; `resource_status` remains UNKNOWN and no budget is treated as verified; no
component was activated; Paper Only and 0 TL throughout; Main/V5 and the working laptop untouched.
GPU: NO — all six tasks are pure deterministic contract code. The V5 watchdog was not modified; its
rules were made invariant around it.

Next and final phase: **V6-REL** (Phase 23, plan p.42), 6 tasks. It now carries the project's whole
remaining evidence debt — see PHASE-22-HANDOFF.md.
