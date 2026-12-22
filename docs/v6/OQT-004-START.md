# V6-OQT-004 — Olasılık ve çıkış (START)

22.12.2026 | Master Plan V1.1 p.32 | Paper Only | 0 TL | Main/V5 korunur.

## Verified entry

- Repository: `wolcady/Memobot-Hisse`, branch `v6-foundation`.
- Entry HEAD: `bc95f2f471ee6ba1ad5f598592f04fe89c0d8fb6`; latest CI [51092558049](https://github.com/wolcady/Memobot-Hisse/actions/runs/51092558049) SUCCESS. Branch run inspection: no active or queued CI.
- Protected Main: `d787b3c9808a5fc55255213a3ca35bc1cecc2cf7`.
- OQT-001, OQT-002 and OQT-003 are DONE with accepted task-specific code and CI evidence. OPR, ODA, UQT and VAL prerequisites are DONE.
- OQT-003 accepted evidence is preserved: `5ae56a73fa4c4f4bc8b69fb523c9c7a16517c9e6` / CI 51091515001, 12 focused synthetic tests. The later record-alignment commit is already verified at the entry HEAD.
- This task alone is opened. OQT-005 advanced strategy research and OQT-006 chain replay remain out of scope.

## Exact scope

Master Plan V1.1 / PLAN_SCOPE.json p.32:

“Olasılık, breakeven, hedef/stop gerçekleşme ve vade öncesi çıkış; delta kazanma olasılığı olarak kullanılmaz; kalibre edilmiş ayrı hedefler.”

## Reused evidence and boundaries

- Reuse OQT-001 independent candidate veto, OQT-002 selected-contract and snapshot identity, OQT-003 scenario economics, and accepted OPR-001/002 mathematical-reference evidence. Do not repeat successful OPR grids or change the OQT-001–003 decisions.
- QuantLib 1.44.1 and Vollib 1.0.11 are accepted in OPR for scoped synthetic mathematical-reference roles only. Their runtime integration for OQT-001 was specifically rejected. OQT-004 adds no pricing dependency and uses the accepted native TypeScript/OQT arithmetic contracts.
- Reuse only the single OQT-002 selected contract and matching snapshot hash from OQT-003. No chain lookup, reselection, provider, database, broker, order or runtime path.
- OQT-001–003 passing tests prove bounded synthetic contract behavior only. They do not establish calibrated probabilities, market EV, realized exit rates, data rights, fill quality or profitability.

## Preregistered implementation boundary

- Add a bounded native TypeScript OQT-004 evaluation module and deterministic synthetic/offline tests.
- Calculate expiry breakeven from explicit premium, fees, exercise/settlement cash flows and contract multiplier. Report the break-even underlying level and the probability threshold implied by separately supplied net win/loss outcomes; reject undefined or non-positive denominators. Never infer a win probability from delta.
- Keep the following targets distinct: probability of reaching the configured profit target, probability of reaching the configured stop, and probability of an eligible pre-expiry exit. Each forecast must identify its own target label, horizon, model/version and calibration-evidence reference. Do not substitute one forecast for another or treat the three as complements unless the supplied outcome definition proves that relationship.
- Treat absent, invalid, uncalibrated, stale, mixed-cohort or unsupported forecast evidence as UNKNOWN/blocked. The synthetic test harness may verify validation and arithmetic, but must label any injected probability values as synthetic fixtures, not calibrated estimates or market evidence.
- Evaluate a deterministic pre-expiry exit policy from explicit target/stop/time rules and supplied scenario/exit marks. Preserve OQT-003 costs and American early-exit veto; do not assume delta is a probability, a stop guarantee, or an executable fill.
- Output remains evaluation-only: `NO_ORDER`, `paperAllowed=false`. Preserve separate synthetic, indicative and OPRA cohorts. No market-data access, training/calibration claim, scientific/OOS claim, host-resource claim, production dependency or activation.
- Preserve all existing risk gates, the caller's long-only restriction, and OQT-003's explicit unsupported-case vetoes.

## Planned verification

- Golden tests for call/put expiry breakeven, multiplier and fees, and break-even probability threshold from explicit net outcomes.
- Separate probability target identity/horizon/model/evidence validation; no delta-to-probability mapping; missing calibration evidence fails closed.
- Target, stop and time-exit cases with deterministic tie/ordering rules; costs and net outcomes reconcile with OQT-003 assumptions.
- Negative tests for nonfinite/out-of-range probabilities, invalid outcomes, stale or mismatched evidence, duplicate target IDs, wrong contract/snapshot identity, mixed cohorts, unsupported American early exit, malformed clocks and excessive scenario count.
- Reuse OQT-001–003 successful CI evidence; run only focused OQT-004 checks plus the single required CI. Do not repeat prior successful tests without a new regression reason.

## Risks and limits

- Actual probability calibration, real historical option-chain coverage and execution-quality evidence are not supplied by synthetic fixtures; keep these UNKNOWN. XPH-0008 remains with LRN-004 for authorized real-data locked OOS and multiple-testing control; XPH-0010 remains with OQT-006 for historical chain coverage; XPH-0028 remains blocking at REL-001 for entitlement/PAPER gates; XPH-0036 remains open at EXE-002 for fill provenance. This task does not close them.
- Target-PC CPU/RAM/GPU/disk and latency remain UNKNOWN; no local component activation. CPU is sufficient for small deterministic arithmetic; GPU NO (no demonstrated batch advantage); hosted CI only.

## Start gate

This governance-only start change must pass the existing single CI before OQT-004 implementation begins. Keep CHECKPOINT on the last accepted task until OQT-004 acceptance. Do not push while any branch CI is active.
