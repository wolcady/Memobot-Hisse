# V6-OQT-003 — Net EV (START)

22.12.2026 | Master Plan V1.1 p.32 | Paper Only | 0 TL | Main/V5 korunur.

## Verified entry

- Repository: `wolcady/Memobot-Hisse`, branch `v6-foundation`.
- Entry HEAD: `02e0880d8f71083cf26f4eaed44aaba935d26e57`; latest CI [51073619096](https://github.com/wolcady/Memobot-Hisse/actions/runs/51073619096) SUCCESS. Active/queued branch CI: 0.
- Protected Main: `d787b3c9808a5fc55255213a3ca35bc1cecc2cf7`.
- OQT-001 and OQT-002 are accepted. OPR, ODA, UQT and VAL prerequisites are DONE.
- Only OQT-003 is opened. OQT-004 probability calibration and target/stop/pre-expiry exit are outside this task; OQT-006 historical chain replay is also outside.

## Exact scope

Master Plan V1.1 / PLAN_SCOPE.json (p.32):

“Sözleşme bazlı net EV: PnL dağılımı, spread, fee, slippage, theta, IV crush, exercise/expiry; senaryo tabanlı beklenen getiri.”

## Reused evidence and boundaries

- Reuse OPR-001 standard-library BSM European pricing, OPR-002 Greeks/IV domain and OPR-006 synthetic premium-gap/spread/fee arithmetic. OPR-006 accepted synthetic arithmetic only; its quoted scenarios are not observed market quotes or fills.
- OQT-001 owns per-candidate data and independent-veto checks; OQT-002 owns supplied-subset selection. OQT-003 prices one already supplied/eligible contract only and cannot select candidates or bypass either gate.
- ODA feed separation remains binding: synthetic, indicative and OPRA never mix. This task uses synthetic-only fixtures. Feed labels do not establish entitlements.
- XPH-0008 remains IN_PROGRESS at LRN-004 for authorized real-data locked OOS and multiple-testing control. XPH-0010 remains IN_PROGRESS at OQT-006 for historical rejected-chain snapshots. XPH-0028 remains HIGH/blocking at REL-001; RISK-0001/0002 remain OPEN. XPH-0036 remains OPEN at EXE-002; no real paper-fill claim. None is closed by synthetic economics.

## Preregistered implementation boundary

- Isolated native TypeScript research module with deterministic synthetic contract and scenario fixtures; no provider/network/database/order/runtime path and no V5/Main change.
- Require explicit contract multiplier/deliverable assumptions, entry quote, fee, slippage, risk-free/dividend assumptions, expiry, and scenario inputs with valid clocks/lineage. Missing, nonfinite, negative, inconsistent, unsupported or mixed-feed values fail closed.
- Per scenario calculate long-option cash PnL after entry/exit bid-ask and adverse slippage, per-side fees, and contract multiplier. At expiry, long exercise value is intrinsic-only; out-of-the-money expiry value is zero. Before expiry, use native European BSM repricing with explicit remaining time and scenario IV; report time-decay and IV-shock effects as deterministic sensitivities.
- Report the per-scenario gross/net PnL distribution and an explicitly scenario-weighted mean only when caller-supplied weights are valid and sum exactly within a documented tolerance. These weights are assumptions, not learned/calibrated probabilities. This is conditional scenario arithmetic, not a market-calibrated EV claim.
- QuantLib/Vollib accepted math references do not require runtime integration: OPR evidence already supports BSM for the stated European scope. Reuse native TypeScript arithmetic; no new dependency. Do not approximate American early exercise, adjusted deliverables, or unsupported contract features; veto them.
- Output remains evaluation-only: `NO_ORDER`, `paperAllowed=false`. No recommendation, execution, fill, real quote, profitability, scientific/OOS, host-resource, or entitlement claim.

## Planned verification

- Golden hand calculations for expiry intrinsic, call/put, contract multiplier, premium cash flows, fees, spread and adverse slippage.
- Deterministic recompute and scenario-weight normalization; long-only PnL sign, loss bounded by paid premium plus costs where supported.
- Theta-only, IV-crush-only, combined and expiry scenarios; verify direction and cost identities, no accidental use of delta as probability.
- Negative tests for stale/future/missing clocks, invalid quotes, fee/slippage, weights, unsupported deliverable/exercise style, and mixed or non-synthetic feed.
- Reuse existing OPR regression evidence; do not rerun previous OPR grids or add probabilities, targets/stops, strategy comparisons or historical replay.

## START CI correction

Initial START CI [51082217390](https://github.com/wolcady/Memobot-Hisse/actions/runs/51082217390) failed in governance handoff self-test: CHECKPOINT must continue to match the prior accepted task evidence until OQT-003 is accepted. The failed check exposed an incorrect task-transition assumption, not an implementation/test failure. Preserve the OQT-002 accepted checkpoint during OQT-003 work; update it only with the final accepted OQT-003 evidence.

The first correction attempt [51082548457](https://github.com/wolcady/Memobot-Hisse/actions/runs/51082548457) failed for the same handoff assertion because its checkpoint blob was inadvertently copied from the failed first START commit. The correction now restores the checkpoint directly from the accepted OQT-002 baseline; both failed START runs remain visible and are not acceptance evidence.

## Repo and resources

- OQT-specific repo review: V6-R10 LEAN remains CANDIDATE for OQT-006 replay; no need in this bounded TypeScript scenario arithmetic. QuantLib/Vollib OPR mathematical reference acceptance remains; neither becomes an OQT runtime dependency.
- CPU-only bounded arithmetic; GPU NO; no heavy workers or cloud job. Hosted CI figures are not target-PC measurements; resource status UNKNOWN. No package install, paid service, quota or budget change.
- Any newly discovered cross-phase issue must be registered with source/target task, owner, severity, acceptance and evidence; do not silently transfer scope.
