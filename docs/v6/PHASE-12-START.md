# PHASE-12-START — OPR

22.12.2026 | Master Plan V1.1 p.31 | Opsiyon matematiksel fiyatlama ve volatilite yüzeyi.

Predecessors ODA, FAC and VAL are DONE; UQT phase closure CI 50980134088 SUCCESS. Phase OPR and task OPR-001 are being started with this record. Do not perform benchmark execution before this start-record CI succeeds.

## Scope

- OPR-001 only: compare QuantLib (V6-R18) and Vollib / canonical repository candidate py_vollib (V6-R19) against a separately specified Black-Scholes-Merton reference.
- Exercise domain: European analytic values; American exercise via binomial/finite-difference reference where the library and instrument support it.
- Explicit conventions: underlying/option price units, rate and dividend yield, calendar/day count, expiry timestamp, contract multiplier and deliverable; distinguish model value from observed premium or fill.
- Record no-arbitrage bounds, input validation, numerical tolerances, stability, runtime and memory; unsupported cases are documented instead of silently extrapolated.

## Current decisions and limits

R18 QuantLib and R19 py_vollib are existing Master Plan candidates only. They have no approved pin or production adoption in the repo register; the exact package version, license/security, transitive dependency tree, Windows compatibility, resources and comparative benefit remain UNKNOWN. No installation, dependency lock change, data transfer, paid resource, runtime integration or production use is authorized by this task start. Reuse prior ODA static review; do not repeat the ODA-001 metadata audit or previously accepted UQT work.

CPU is expected for small scalar/vector option math; GPU has no demonstrated use. Actual market option chain, entitlement and observed IV/Greeks remain separate ODA gates. Paper Only; 0 TL; Main/V5 and other bots unchanged.

## Acceptance criteria

A reproducible, deterministic benchmark contract with independent analytic/numerical references, preregistered supported domains and tolerances; equivalent instrument/input conventions; candidate-specific package/security/license/resource findings based on authoritative current evidence; explicit failures/unsupported behavior and measurable value. No candidate is adopted by parity alone. Report exact result and any recommendation without implying actual fills or live performance.

