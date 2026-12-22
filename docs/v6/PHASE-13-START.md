# PHASE-13-START — OQT

22.12.2026 | Master Plan V1.1 p.32 | ABD opsiyon bağımsız Quant motoru.

Confirmed branch HEAD: `6ba351e4e4e5a2b12fe6f30ce3d737632b3e9af2`; OPR closure CI [51047590774](https://github.com/wolcady/Memobot-Hisse/actions/runs/51047590774), job 157611209709, SUCCESS. No active or queued branch CI. Protected Main: `d787b3c9808a5fc55255213a3ca35bc1cecc2cf7`.

Predecessors OPR, ODA, UQT and VAL are DONE in PHASE_REGISTER. OQT begins with V6-OQT-001 only. This start-record commit must pass CI before OQT-001 implementation begins.

## Phase task scope (Master Plan V1.1, p.32)

- OQT-001: “ABD hisse motorundan yalnız yön/horizon/olay verisi al; opsiyon kendi vade, strike, IV, Greeks, risk ve bağımsız veto kararını üretir.”
- OQT-002: Long CALL/PUT V5 strategy inventory and trend/breakout/reversal/event-avoidance plus delta/DTE/moneyness/liquidity/expiry selection experiments.
- OQT-003: Contract-level net EV including PnL distribution, spread, fee, slippage, theta, IV crush and exercise/expiry.
- OQT-004: Separately calibrated probability, breakeven, target/stop and pre-expiry exit; delta is not win probability.
- OQT-005: Research-only volatility arbitrage, gamma scalping, dispersion, skew/term and multileg strategies; no orders outside the existing long-only limit.
- OQT-006: LEAN or existing event replay; historical-chain scan only where real chain coverage exists, otherwise forward monitoring and covered-contract replay with synthetic data separately labelled.

OQT phase acceptance remains: preserve V5 risk gates, separate indicative/OPRA cohorts, and return WAIT where net-EV evidence is absent. Do not enter OQT-002 or later tasks during OQT-001.

## OQT-001 boundaries

UQT may provide only a versioned, point-in-time direction/horizon/event context with source identity, as-of/known-at timestamps and explicit validity. It cannot provide an option contract choice, option price, IV/Greeks, liquidity/risk approval, or an instruction to buy. OQT independently chooses whether an eligible contract can be evaluated, computes or validates its expiry/strike/IV/Greeks and option-specific risks, and may veto a positive UQT direction.

Missing, stale, future-known, invalid, mixed-feed, incomplete or unsupported inputs fail closed with stable, traceable reason codes. Keep synthetic, indicative, OPRA, historical-chain and virtual-fill records as separate cohorts. Q-measure pricing stays separate from P-measure direction/realized-volatility inputs. Record decision/as-of identity and rejection reasons; do not claim market edge, scientific validation, real fills or entitlement.

Reuse accepted OPR mathematical evidence and native TypeScript implementations where sufficient. OPR synthetic evidence is not a new benchmark or market-success proof. QuantLib/Vollib remain mathematical reference candidates, not approved runtime dependencies. No new dependency or production integration is authorized by this start record.

## Incoming findings and risks

- XPH-0010 remains IN_PROGRESS for OQT-006 historical rejected-candidate snapshots; it does not block OQT-001.
- XPH-0008 remains IN_PROGRESS for LRN-004 real-data/locked-OOS validation.
- XPH-0001 remains HIGH/blocking for OPS-001 target-host resource acceptance; no local activation claim.
- XPH-0028 remains HIGH/blocking for REL-001 options entitlement and OPRA/PAPER gates.
- XPH-0036 remains OPEN for EXE-002 real paper-fill provenance.
- RISK-0001 and RISK-0002 remain OPEN. No actual option-data entitlement or historical coverage is inferred.

## Resource, safety and repository rules

Paper Only; 0 TL; Main/V5 and other bots unchanged. No paid service, live order, broker call, production activation, new dependency or scope expansion. Target-PC CPU/RAM/GPU/disk measurements remain UNKNOWN. OQT-001 is small deterministic contract/decision work: CPU is sufficient; GPU NO (no demonstrated workload advantage); no cloud job is warranted. Hosted CI is not target-host measurement. Keep CI serial and never push while one is active.

Read the mandatory OQT-related repo decisions in REPO_REGISTER and REPO-INTEGRATION-TRACKING before implementation; preserve prior phase decisions. GitHub registers are authoritative. Read and sync existing Notion task, phase and dashboard records at each status/CI change. This work loop uses one logical commit and one priority CI per change; no repeated successful OPR test grid.

## Start status

V6-OQT and V6-OQT-001 are IN_PROGRESS. The current commit is a governance-only start record. OQT-001 acceptance and its implementation CI are still pending. Do not start implementation until this start-record CI succeeds.
