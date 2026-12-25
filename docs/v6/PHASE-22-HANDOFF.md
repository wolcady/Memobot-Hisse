# PHASE-22-HANDOFF — V6-REL

## Verified V6-OPS close

Phase 22 closed 25.12.2026 at HEAD f6900b29c92b39961fa416f6fbc418cfbc89d599 / CI 51681377222
SUCCESS. Tasks 6/6 DONE, overall 140/146 (95.89%), phases 23/24 (95.83%). All three validators pass
and `v6-cross-phase.py report --phase V6-OPS` returns `closure_ready: true, open_incoming: []`.
Read PHASE-22-CLOSE.md for the task evidence, the owner decisions and the cross-phase reconciliation.

## Next phase preflight — read this before V6-REL-001

**V6-REL is the final phase (Phase 23, plan p.42) and it carries nearly all of the project's
remaining evidence debt: 26 open cross-phase findings and 1 open risk, 15 of them HIGH and blocking.**
This is by design — findings were retargeted rather than closed or waived whenever their acceptance
needed access this project has not yet had. Almost none of it can be discharged from a workspace
session alone; most needs real market data, a real broker PAPER path, a real browser, or the target
host. Plan the phase around getting that access, not around writing more contracts.

| Task | Open findings targeting it |
| --- | --- |
| V6-REL-001 Sicil kapanış | **0020, 0021, 0024, 0026, 0027, 0028** (HIGH, blocking) · 0038 (MEDIUM) |
| V6-REL-002 Final regresyon | **0030, 0031, 0032, 0034, 0041** (HIGH, blocking) · 0039 (HIGH) · 0012, 0013 (MEDIUM) |
| V6-REL-003 Onaylı Main dağıtım | **0023** (HIGH, blocking) · 0042 (HIGH) |
| V6-REL-004 Host ve rollback | **0001, 0043** (HIGH, blocking) · **RISK-0011** (HIGH, blocking) · 0006, 0014, 0018 (MEDIUM) |
| V6-REL-005 Model onayı | **0033** (HIGH, blocking) · 0008, 0037, 0011 (MEDIUM) |
| V6-REL-006 Release ve devir | — |

Note that **V6-REL-001, the first task, is itself blocked by six HIGH findings**, and the plan-order
gate (`v6-ci-gate.py:63`) requires every prior task in a phase to be DONE before a later one may
leave PLANNED. So the phase cannot be worked out of order around them.

### V6-REL-004 is the measurement debt in one place

V6-XPH-0001, V6-XPH-0043 and V6-RISK-0011 (all HIGH, blocking) plus V6-XPH-0006, 0014 and 0018 all
reduce to the same thing: **the real target-host measurement that V6-OPS-001 could not take.** The
reason is recorded and verified — 0 of 26 `shared/*-contract.ts` modules are imported by runtime
(`server/`, `src/`, tests excluded), the running process is a V5 shell with no `.env` and does no
work, so CPU throughput, GPU throughput, parity, peak VRAM and latency have nothing to measure. Two
prerequisites are on record: the `cpuMachinePercent` counter is broken (every sample 0 while the host
overall was ~11% the same day) and must be fixed first, and the GPU side needs a separate explicit
dependency approval, since none of the protocol's GPU candidates (CuPy, Numba-CUDA, PyTorch CUDA,
XGBoost GPU, LightGBM GPU, ONNX Runtime GPU) is in any requirements file.

**Wiring the contracts to runtime is the precondition for most of this phase.** Until something
imports them, there is nothing to measure, no regression to run and no model to approve.

### Accepted residual risks to carry forward, not re-litigate

- **GHSA-rr9w-vmjp-9cg9 / CVE-2026-137940** — Pillow 13.0.0 in `requirements-borsapy.txt`, accepted
  by the owner 25.12.2026 (V6-ADR-0073 / V6-CHG-0047, V6-XPH-0040 CLOSED/VERIFIED). Bounded two ways:
  `v6-python-requirements.py` fails if ImageMath is ever used, in CI and on the target host; and a
  patched release updates the pin. Do not treat a future Pillow bump as routine — V6-ADR-0072's
  agreement check requires the runtime manifest and the CI lock to move together.
- **V6-ADR-0052** — the same advisory accepted repo-wide; OSV audit is `ACCEPTED_RESIDUAL_ONLY`.
- **V6-RISK-0012 / V6-XPH-0038** — the Riskfolio-only exception; it does **not** cover
  `requirements-borsapy.txt`. V6-XPH-0038 is still open at V6-REL-001.
- **V6-ADR-0062/0063** — thermal and A400 DRAM-less endurance residual risk.
- **V6-DEBT-0002** — the Windows DPAPI flake, `server/connections/connections.test.ts:37`, 500≠200
  at about the ten-second mark, passing on rerun. It recurred twice during this phase, roughly a 13%
  rate across ~15 runs. **This matters at V6-REL-002**, where a red run is not supposed to be waved
  through with a rerun. Root cause is still not established.

### Measured facts available to this phase

Hosted runner: 4 vCPU, 15.61 GiB RAM, 85.85 GiB free disk (the protocol's "14 GB SSD" reference is
badly understated). Quant throughput 1,336,960 samples/s, ~1.7× slower than the workspace. All three
guards ENFORCED against real OS limits. Upload reserve ~6.8 s per 4 MiB; the 4 MiB durable write
alone is 4.67 s on the runner versus 85 ms in the workspace, ~55×. Artifact retention measured
(`expired=false`). Public-repo standard runner minutes are not metered and never touch the account
budget. Target host 25.12.2026: Windows 11 Pro 26300, Node v22.24.0, npm 10.9.9, 19 top-level npm
deps, two Python 3.12.10 environments (50 and 144 packages), both `manifestVerified=True`.

## Mandatory reading and controls

AGENTS.md, DONANIM.md, `docs/v6/RESOURCE_BASELINE.md`, MASTER_PLAN.md, PLAN_SCOPE.json and the
registers (PHASE/TASK/CROSS_PHASE/RISK/DECISION/CHANGE/TECH_DEBT/DEFERRAL/CI_EVIDENCE/TASK_ID_LOCK),
GOVERNANCE_PROTOCOL.md, CI_PROTOCOL.md + CI_POLICY.json, REPO_REVIEW_PROTOCOL.md + REPO_REGISTER.json,
REPO-INTEGRATION-TRACKING.md, NOTION_TRACKING_PROTOCOL.md, CLOUD_BACKTEST_PROTOCOL.md,
SEC-006-PUBLIC-POLICY.json, HANDOFF_PROTOCOL.md, and PHASE-22-CLOSE.md.

Unchanged and binding: Paper Only; 0 TL, no paid resource; Main/V5 and the working laptop untouched;
no new dependency without explicit approval; no live order, public visibility or activation without
separate approval; raw runtime data, keys and private account or trade information are never written
to the repo or CI logs; one task / one CI, no new push while a run is active; two-commit pattern
(`feat` then `docs`) with the push gated on all three validators passing; Notion sync on every status
and CI change, with the GitHub registers authoritative; `resource_status` stays UNKNOWN and no
component is activated without measurement.

## New-chat continuation prompt

V6-OPS (Phase 22) is closed and verified at f6900b29c92b39961fa416f6fbc418cfbc89d599 / CI 51681377222;
140/146 tasks, 23/24 phases. Continue with the final phase **V6-REL, starting at V6-REL-001 (Sicil
kapanış)**, in plan order. Read PHASE-22-CLOSE.md and PHASE-22-HANDOFF.md first, then the mandatory
registers above, and re-verify the real HEAD, Main and CI state before doing anything. Expect
V6-REL-001 to be blocked by six HIGH findings (V6-XPH-0020, 0021, 0024, 0026, 0027, 0028) and the
phase as a whole to need access this project has not yet had — surface what the owner must provide
rather than writing more contracts around it. Stop only where a decision or an action is genuinely
the owner's.
