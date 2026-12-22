# PHASE-11-HANDOFF — OPR

UQT 6/6 teknik DONE; XPH-0009 CLOSED/VERIFIED for the UQT contract, related XPH-0036 remains OPEN at EXE-002 for actual PAPER fill provenance. Read PHASE-11-CLOSE.md and verify the closure-record CI for this exact branch HEAD before starting OPR. Main/V5 protected; Paper Only; 0 TL.

## Next phase

V6-OPR — Opsiyon matematiksel fiyatlama ve volatilite yüzeyi (Master Plan p.31). Dependencies ODA, FAC and VAL are DONE. Keep OPR PLANNED until UQT closure CI is confirmed; then start only V6-OPR-001.

## OPR-001 start

Benchmark existing candidates QuantLib and Vollib against an independent Black-Scholes-Merton reference, plus American exercise binomial/finite-difference where appropriate. Include dividends, rates, calendar and contract multiplier. Candidate/repo decisions must follow the existing REPO_REGISTER and REPO-INTEGRATION-TRACKING decisions; no package installation, new dependency, license/data transfer, paid resource, runtime or production integration without its own evidence and approval. Preserve accepted prior comparisons; no redundant reruns.

Before implementation: verify current branch/Main/CI and read AGENTS.md, DONANIM.md, RESOURCE_BASELINE.md, MASTER_PLAN.md, PLAN_SCOPE.json, CHECKPOINT.json, PHASE-11-CLOSE.md, this handoff, OPR scope and relevant repo/decision/risk/cross-phase/CI records plus current Notion phase/task rows. One task, one priority CI, no push while a CI is active. Keep actual option data and rights UNKNOWN if not verified; mathematical model price is not a fill. Report evidence and limitations.

## Binding boundaries

Paper Only, 0 TL, Main/V5 unchanged; no broker/order/model activation or other bot changes. GPU suitability is decided from measured workload only. Default project model/workflow rules in AGENTS.md apply; don't repeat accepted UQT work. XPH-0036 actual US PAPER fill provenance is assigned to EXE-002 and must be retained for its later retest.
