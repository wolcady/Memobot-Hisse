# NWS-003 — Event study

Status: implemented for deterministic synthetic validation; market-data/OOS evaluation is not yet available. This module is research-only and is not connected to news collection, portfolio decisions, or order execution.

## Method

For each event, the first bar timestamped at or after the event timestamp begins the event window. The immediately preceding `estimationBars` observations form the estimation window. The market model is fit by OLS on that pre-event window:

`assetReturn[t] = alpha + beta * marketReturn[t] + error[t]`

`abnormalReturn[t] = assetReturn[t] - (alpha + beta * marketReturn[t])`

`CAR = sum(abnormalReturn[t])` over the requested horizon. Return inputs are decimal simple returns, so `0.01` means 1%. Each event is estimated separately. The caller declares cadence through the supplied bars and horizon; 15-minute, daily, or weekly interpretation must not be inferred from timestamps alone.

Event types cover earnings, dividends, macro releases, and corporate actions. A percentage earnings surprise is produced only when actual and consensus values are supplied and consensus has a timestamp no later than the event timestamp. Consensus value zero, absent consensus, or absent market data does not create a zero surprise; the result is null or the input is rejected. Macro surprise can use the same caller-provided as-of values in later work, but is not labeled as earnings surprise by this module.

## Guardrails and limits

- Strictly increasing, valid UTC ISO timestamps and finite returns are required.
- Estimation observations precede the event window; insufficient bars and zero benchmark variance fail closed.
- This version does not adjust total returns for cash dividends, identify overlapping/confounding events, provide cross-event inference, model intraday market sessions, or select a benchmark. These remain explicit data/method limitations for future validation.
- The caller must provide point-in-time event timestamp and an appropriate benchmark series. No collection, storage, provider, or runtime wiring is added.
- Synthetic fixture outputs validate formulas and window boundaries only. They are not historical results, significance tests, trading-edge evidence, or OOS impact proof.

## Synthetic acceptance fixture

`server/news/event-study.test.ts` constructs 8 estimation bars from a known alpha of 0.001 and beta of 1.5, followed by two event bars with injected abnormal returns of +0.03 and -0.01. Expected CAR is +0.02. It also checks missing/late consensus, insufficient observations, unordered timestamps, and a flat market benchmark.

## Resource and activation

Pure TypeScript OLS on a short event window is CPU-suitable; no GPU, external package, network, or raw feed is required. Runtime resource impact is not measured (`UNKNOWN`). No new local heavy component is activated. Main/V5 and paper/live permissions are unchanged.
