# V6-OQT-001 — Bağımsız karar

Status: DONE — technical contract/gate acceptance only.
Repo: wolcady/Memobot-Hisse · branch: v6-foundation · Paper Only · 0 TL · Main/V5 unchanged.

## Evidence

Implementation commit: `52c37f1510f4bbe4b035e1f9218a1a3f0843cd13`.
CI: [51064021232](https://github.com/wolcady/Memobot-Hisse/actions/runs/51064021232), job `157664487093`, SUCCESS. Governance, `npm test`, and `npm run build` all PASS. OQT-001 focused test cases were six synthetic/offline cases (CI test IDs 106–111).

Earlier attempts are retained in GitHub Actions history: `51058644674` and `51059061953` failed in governance while the checkpoint was being corrected; `51061230449` found a UQT clock-contract false veto; `51061756081` found a test-only TypeScript union annotation issue. These were corrected and the exact final implementation SHA above passed the full required CI. No attempt is counted as acceptance except the final success.

## Implemented boundary

- UQT-005 is represented through a provenance envelope whose predictive payload is limited to `direction`, `horizonSessions`, and `eventContext`. Source task, source/feed identity, source hash, as-of, availability and observation clocks are trace metadata, not extra equity features.
- The OQT module evaluates one option candidate. It owns the candidate's expiry/DTE and strike/underlying checks, quote/depth and spread checks, option feed/source/revision/snapshot-hash checks, IV/Greeks policy checks, and independent veto reasons. It does not rank a chain; that remains OQT-002.
- Signal and option freshness limits are separate required policy values; there are no production defaults. Missing/invalid policy, future or stale context, unsupported feed, bad snapshot hash, crossed/empty quote, expiry, IV or Greeks violations fail closed with stable reason codes.
- The output preserves the UQT context and option snapshot separately, labels equity direction as P-context and option IV/Greeks as Q analytics, and always returns `NO_ORDER` with `paperAllowed=false`.
- A positive UQT LONG context with an option spread beyond the supplied OQT policy is explicitly tested and returns `VETOED`.

IV and Greeks come only from the option candidate snapshot, never from the equity engine. OQT-001 validates and gates those option-side inputs; this task does not claim a newly activated provider, pricing library, historical chain or standalone IV/Greek recalculation runtime. The snapshot hash is an integrity/trace identifier supplied with the fixture; it does not authenticate a provider or prove entitlement.

## Repository decisions

- V6-R18 QuantLib 1.44.1 and V6-R19 Vollib 1.0.11: scoped `REJECT` for OQT-001 runtime integration. Their OPR mathematical-reference results are reused; an independent pricing runtime is unnecessary for this typed gate. Existing global repo statuses remain CANDIDATE.
- V6-R55 Pandera: scoped `REJECT` for OQT-001 runtime validation. This input is a bounded TypeScript object, not a Python/pandas batch table; no incremental benefit justifies cross-runtime dependencies and resource burden. Prior comparative evidence was reused, not rerun.
- LEAN, alpaca-py, calendars, Polars and DuckDB are not needed for OQT-001. Existing OQT-006 targets and prior phase decisions remain intact. No package or dependency was added.

## Limits

All new OQT-001 cases are synthetic/offline. No indicative or OPRA response was accessed. No actual data entitlement, source right, historical coverage, real fill, profitability, scientific locked-OOS merit or production readiness is inferred. Host CPU/RAM/GPU/disk impact remains UNKNOWN; hosted CI is not target-PC measurement. No order path, broker call, persistent archive, deployment, or Main/V5 change.
