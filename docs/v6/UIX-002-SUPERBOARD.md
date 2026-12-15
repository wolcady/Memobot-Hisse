# UIX-002 — Superboard stock detail (V0.33 design candidate)
15.12.2026 — user requested TradingView-style Superboard instead of notes in recommendation-stock detail reached from open positions. Design revision only; no live V5 or UIX implementation authorization.

UXF stays DONE; V0.31 and V0.32 approved source/golden remain unchanged. V0.33 is a user-requested isolated design candidate; UIX-002/UIX-007 remain PLANNED. No source, order, model, runtime or Main/V5 modification. No new repo/dependency or GPU use; CPU-only offline builder. No copying TradingView UI assets or accessing its service; screenshot provided by owner is layout inspiration only.

## Interaction
Open positions → select BIST/US recommendation-linked stock → Overview. Existing Chart remains. Review & Notes is relabeled Superboard for eligible open stock, existing review and error tags embedded in collapsible section. Closed, unlinked manual and options retain existing tabs and opening behavior. Demo BIST manual-confirmed examples represent recommendation-following fixtures only; actual eligibility must require authoritative signal ID. A linked manual execution may have no quote; do not fabricate last price/P&L. No extra agent/order control.

## Cards and data contracts
| Card | Required actual source/semantics |
|---|---|
| Recommendation summary | Immutable signal ID/version, decision as of, direction, confidence, score evidence, entry/target/stop, horizon, invalidation, reasons and changes; keep original plan separate from updates. |
| Price and trend | Authorized bars/quotes, market currency, time/feed freshness; real candles/MA/52-week extrema only with adequate coverage. |
| Technical | Actual strategy/factor outputs by 15m/1h/4h/1D/1W where available; RSI/MACD/ADX/EMA/RVOL, no unsupported aggregate recommendation. |
| Fundamental/valuation | PIT financial reports, peer benchmark with exact sector/period, metrics/score; meaningful N/A for unavailable or invalid ratios. |
| Analyst targets | Licensed/authorized consensus, mean/min/max/count/date; never substitute bot target. |
| News/catalysts | Authorized KAP/SEC/news, headline/source/timestamp/importance, sentiment with provenance; unavailable not neutral. |
| Levels | Separate original signal entry/stop/target from computed support/resistance, 52-week extremes and current risk; directional reward/risk only for valid plan. |
| Volume profile | VAH/POC/VAL from suitable authorized volume-price data with window/timeframe/method; not synthetic OHLC or invented histogram. |
| Quant/strategy | Actual factor and strategy evidence, calibrated confidence, OOS net EV, sample size, risk/reliability gates; unknown if unproven. |
| Risk | Current regime, ATR/volatility, risk veto, invalidation/horizon and stale data; no automatic order/change. |

## Implementation and acceptance
Existing UIX-002: stock recommendation-linked open-position detail, Overview/Chart/Superboard (replaces Review & Notes tab label only for eligible BIST/US stocks; preserve review functionality inside). Use immutable V0.32 baseline and V0.33 candidate. Live eligibility must use authoritative recommendation/signal link; no inference from symbol or manual origin. Price/technical/fundamental/analyst targets/news/volume profile/quant/risk and recommendation explanation source-specific, PIT, dated, rights-gated, unknown if absent. Bot plan targets distinct from analyst targets and market structure. UIX-007 retest stock switch, no cross-symbol bleed, closed/manual unlinked/OPT unchanged, keyboard/mobile/five themes, old review behavior and remote read-only. No new task or provider.
Prototype uses existing demo plan values only; all absent indicators display VERİ YOK/—. Synthetic price preview explicitly marked. All layouts derive from existing theme variables; full browser, visual and WCAG acceptance remain UIX-007. Build locally from approved repo clone: node scripts/v6-uxf-build-superboard.mjs --write-preview memobot-v0.33-preview.html (new output only). Existing governance CI runs a focused deterministic build/fixture check, no extra workflow. No claim of real integration or complete visual/browser validation.

## Preview and CI correction
15.12.2026: CI 49555567558 / job 152581066832 FAILURE at 14bc8d5: V0.31 source mismatch due to Windows checkout newline conversion. Source git blob exact SHA-256 285abe95b5dbdd3b4d8e4dac68a34fd2cbf430a8a84202105227896bb07fff76; confirmed accepted V0.32 hash 6c688a7f5ceafee4c469f8c7820897fca7319a4172ba0179164028e6cdc509ef is reproduced only with CRLF overlays. V0.33 builder uses git show raw base and explicit CRLF overlay normalization, existing V0.32 builder default remains unchanged. Space interactive preview published and read back, generated from same pinned source/transformations: 716238 bytes SHA-256 6600f0e99a9cbbae7bcf58cee2c128806252fee53e6bc8c5aeab817672d956b6; rendered browser behavior not verified. User requested visual review in existing Space; V0.31 archive and V0.32 approved source/goldens unchanged. One corrected CI pending, no new task/phase or runtime change.
