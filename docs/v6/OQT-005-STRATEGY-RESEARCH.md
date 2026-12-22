# V6-OQT-005 — Advanced strategy research

Scope: Master Plan V1.1 p.32. Native TypeScript metadata gate for volatility arbitrage, gamma scalping, dispersion, skew, term structure and multi-leg research candidates.

The evaluator checks structural metadata and family prerequisites. It does not price, rank, calibrate, replay market data, infer profitability, or build broker instructions. All outputs remain NO_ORDER, paperAllowed=false and longOnlyExecutionEligible=false. Short legs receive SHORT_LEG_OUTSIDE_LONG_ONLY even where the strategy remains a research candidate.

Feed and snapshot consistency are required within a candidate. No new dependency, market source, runtime activation, or QuantLib/Vollib integration is introduced. The OPR synthetic mathematical-reference decision and OQT-scoped runtime rejections remain unchanged.

Verification: deterministic synthetic tests cover all six families, short legs, missing prerequisites, feed/snapshot mismatch, duplicate/malformed legs and structural failures. Empirical performance, market/OOS evidence, calibration, entitlement and target-host resources remain UNKNOWN.
