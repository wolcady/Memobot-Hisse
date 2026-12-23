# V6-RSK-001 — Motor risk budgets

## Scope

The deterministic TypeScript contract in `shared/risk-budget.ts` keeps BIST, US equity and US options as three distinct engines. BIST is TRY and recommendation-only. US equity and options are USD PAPER engines sharing one account pool. The evaluator counts both engines' allocations and existing reservations once against the shared account capital and risk capacity.

Each engine request carries its V5 capital and risk ceilings. A request above either ceiling blocks the complete snapshot; the budget layer cannot silently raise or replace V5 limits. Missing, invalid, stale or future capital/risk evidence blocks every allocation. Account identifiers and source amounts are caller-provided evidence; this task adds no account data, defaults or broker calls.

Currency conversion is available only for a matching, sourced, positive, fresh FX observation. Native-currency budgets need no conversion. Invalid, stale, future, mismatched or absent FX observations return `null`.

## Verification

`node --test server/us/risk-budget.test.ts`: 8/8 deterministic synthetic tests passed. The full local suite passed 809/815 with 6 existing skips; build and governance validation passed. The exact-task GitHub CI remains pending. Cases cover per-engine pool isolation, shared US capacity aggregation, unknown and stale evidence, ceiling enforcement, BIST recommendation-only mode, incomplete/duplicate engine rosters and FX validation. No synthetic fixture is account, FX-feed or market-performance evidence.

## Limits

The helper is a pure contract and does not yet replace or activate an existing V5 preflight. Verified real account capital, shared account identity, existing open-order/position reconciliation and current risk-capacity evidence are unavailable. Consumers must keep new allocation blocked until those inputs are sourced and validated. Existing V5 gates remain authoritative. No new dependency, runtime, order, data access, model, Main or V5 change.
