# V6-OQT-001 — Bağımsız karar (START)

22.12.2026 | Master Plan V1.1 p.32 | Implementation and technical contract acceptance recorded in docs/v6/OQT-001-IMPLEMENTATION.md; see accepted SHA/CI there.

## Verified entry

Phase start commit `c60a02d85886df876116a0f49797f5bd85561943`; start CI `51059470581`, job `157651715315`, SUCCESS. Branch `v6-foundation`; protected Main remains `d787b3c9808a5fc55255213a3ca35bc1cecc2cf7`. No OQT-001 implementation or market evidence exists yet. OQT-001 only.

## Exact scope and contract

Use only UQT-005's `direction`, `horizonSessions` and `eventContext`, carried in a versioned envelope with source/feed/hash and as-of, available and observed timestamps. The option engine evaluates one explicitly supplied candidate and owns option checks: contract identity, expiry/DTE, strike and underlying, bid/ask/size, IV, Greeks, policy limits, option lineage and independent veto. It does not rank a chain (OQT-002), estimate net EV (OQT-003), forecast probability/exit (OQT-004), or research complex strategies (OQT-005).

Output keeps equity signal and option analysis separate, labels P-direction context versus Q-option analytics, records stable veto reasons, and is evaluation-only with `NO_ORDER` and `paperAllowed=false`. A positive equity signal may still be vetoed by option-specific spread, freshness, expiry, IV, Greek or provenance failure.

No raw event body is accepted. Event references require their own source and PIT clocks. Synthetic, requested-indicative and OPRA are separate feed labels; unspecified is vetoed. Feed labels do not verify entitlement. No real-data, OPRA, scientific/OOS, fill, profitability or target-PC claim is part of this task.

## Preregistered technical checks

- Deterministic synthetic valid candidate remains evaluation-only.
- Positive UQT direction plus wide option spread must yield independent veto.
- Invalid policy, stale/future timestamps under separate equity and option age limits, unsupported feed, bad option snapshot hash, untimestamped event, unknown feed, crossed quote, expiry/strike/IV/Greek and provenance failures veto with stable codes.
- No OQT-002 strategy selection and no OPR pricing grid rerun.

## Candidate decisions scoped to OQT-001

- QuantLib 1.44.1 (V6-R18) and Vollib 1.0.11 (V6-R19): REJECT for OQT-001 runtime integration. OPR mathematical reference acceptance remains valid; this task is a TypeScript contract/gate, not an independent pricing benchmark. Keep global records CANDIDATE.
- Pandera (V6-R55): REJECT for OQT-001 runtime validation. Input is bounded typed objects, not a pandas table; Python cross-runtime overhead has no demonstrated benefit. Prior comparative evidence is reused, not rerun.
- LEAN (V6-R10), alpaca-py (V6-R02), calendars (V6-R03/R04), Polars (V6-R05), DuckDB (V6-R06): no OQT-001 need; their existing OQT-006 targets are preserved. No dependency, install, service or runtime integration.

## Resource and safety

Scalar validation is CPU-only; GPU NO (no demonstrated benefit); no hosted research job. Target-PC resource impact UNKNOWN pending OPS measurement. Paper Only; 0 TL; no Main/V5 or other-bot changes. One implementation commit and priority CI. Sync existing Notion task/phase/dashboard after status/CI changes; GitHub is technical source of truth.
