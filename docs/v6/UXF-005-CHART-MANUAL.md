# V6-UXF-005 — Chart and manual authority design contract
14.12.2026 | Master Plan V1.1 p.27 | entry 4f5cda6bb4fcc2b19c35d3067eb7bfa221c7eaaa / CI 49306416692 / job 151711978242 SUCCESS. Immutable V0.31; design only.
## Chart placement
- trade_chart: OHLC, volume, entry/exit, stop/target, trailing, expand/restore, crosshair; actual timestamp and feed, missing quote no fabricated chart. Legacy routes /, /portfoy, /takip; proposed host in UXF-001 map; V6-UIX-006.
- stock_detail: cache-first price history, range/timeframe, 52-week extrema, MA and verified strategy markers; tracking date/price unknown not guessed; retain legacy detail and financial period comparison. Legacy routes /hisse/:symbol, /fiyatlar, /abd-piyasasi, /izleme-listem; proposed host in UXF-001 map; V6-UIX-002.
- options_detail: underlying vs contract OHLC, expiry/strike/right, multiplier, OPRA/indicative split, IV/Greeks/chain, no invented quote or PAPER enable. Legacy routes /abd-opsiyon; proposed host in UXF-001 map; V6-UIX-003.
- backtest_chart: equity and drawdown, trades, strategy replay, timeframe, actual result provenance, partial/failed distinct. Legacy routes /backtest, /strateji-tekrar; proposed host in UXF-001 map; V6-UIX-005.
- report_chart: journal and report history, daily heatmap, performance and comparison; existing specialized drilldowns retained, measured return type and units. Legacy routes /gunluk-analiz, /performans, /tahmin-performansi, /oneri-hafizasi; proposed host in UXF-001 map; V6-UIX-006.
- model_chart: model portfolio isolated from real/manual/PAPER, revisions and historical performance, no orders. Legacy routes /model-portfoy, /abd-model-portfoy; proposed host in UXF-001 map; V6-UIX-002.
- quant_chart: factor and model evidence, OOS and calibration, UNKNOWN actual values; legacy statistics library remains reachable. Legacy routes /istatistiksel-modeller; proposed host in UXF-001 map; V6-UIX-005.
Source trade chart has 1m/5m/15m/1h/4h/1d, Candles, Regular scale, crosshair, volume, OHLC, grid, last, arrows, path, levels, trailing. Preserve preference controls where supported by valid data; no claim all timeframes available. Existing V5 custom SVG/ResizeObserver and keyboard cursor retained; actual chart interaction/accessibility and precision require browser tests. Source synthetic candles explicitly labeled; quoteUnknown suppresses chart. In production use only licensed actual OHLC with instrument/market/feed/as-of/timezone/adjustment; gaps stay gaps, unknown not zero; entry/exit vs recommendation, actual vs target/stop/expected path separate; no invented exit or forecast ETA. No option underlying/contract confusion, multiplier or FX assumed. 52-week extrema and MAs require sufficient history, label sample coverage. Cache-first detail and original routes retained; financial comparison periods/as-of separate. R44/R45 CANDIDATE, no package install; existing SVG baseline, later compare fidelity, keyboard, CPU/RAM, bundle and exact pin/license/attribution under repo approval protocol.
## Authority migration (important)
Current V5 server/ui-request.ts allows exact trusted Tailscale identity plus origin for portfolioWriteRequest POST; audit confirms portfolio/research/watchdog approve use this exception. This is a real legacy exception, not a V6 permission. UXF-005 does not modify it. V6 target: authorized GET/HEAD only remotely; all server writes denied, including read-like POST until safe authenticated GET contract separately implemented. Local server writes require server-authenticated session, explicit action authorization, same-origin/CSRF checks, input validation, idempotency, audit and critical reauthentication/confirmation; do not trust browser UI state, loopback alone, or forwarded header alone. Browser-only non-sensitive theme/chart preferences may persist without server mutation. Never persist secrets or private ledger in client demo stores. DPAPI stays isolated; no supervisor secret to client. No loss of legacy features: migrate to local controls and remote read-only visibility before retirement. Exact SHA watchdog approval, real order, deploy, model activation, risk/resource change separately gated. No authority expansion in this commit.
## Complete POST path inventory
| Path | Legacy remote exception | V6 target |
|---|---|---|
| /api/settings/connections | No audited exception | Local authorized; remote deny |
| /api/bist/decisions | No audited exception | Local authorized; remote deny |
| /api/bist/fundamentals | No audited exception | Local authorized; remote deny |
| /api/bist/opportunities | No audited exception | Local authorized; remote deny |
| /api/bist/portfolio | YES | Local authorized; remote deny |
| /api/bist/research | YES | Local authorized; remote deny |
| /api/backtest/strategy-replay | No audited exception | Local authorized; remote deny |
| /api/bist/strategies | No audited exception | Local authorized; remote deny |
| /api/bist/strategies/supertrend | No audited exception | Local authorized; remote deny |
| /api/bist/strategies/version | No audited exception | Local authorized; remote deny |
| /api/us/market | No audited exception | Local authorized; remote deny |
| /api/bist/backtests | No audited exception | Local authorized; remote deny |
| /api/watchdog/approve | YES | Local authorized; remote deny |
Scope is known 13 POST paths in 28-path inventory, not exhaustive action-level runtime proof. UIX must audit every action and server response, including US mixed dispatch and research. Existing runtime policy unchanged.
## Manual controls
- **manual_trade** — Confirm actual manual fill; positive finite quantity/prices, correct market/direction, duplicate guard, pending candidate stays candidate.
- **manual_commit** — Demo browser commit is not live; server validation, idempotency and provenance; no broker order.
- **personal_tracking** — Tracking reference not a trade; no guessed price/date; remote server writes denied.
- **risk_draft** — Draft only; never weaken immutable veto/risk gates or silently apply.
- **protection** — Server-side authentication and session required; prototype lock not auth; no secrets in browser.
- **connections** — Local secret store/DPAPI, masking, sanitized errors, provider rights; no live authorization.
- **backup** — Local path validation and explicit authorized action; verified manifest; no actual file write in design.
- **kill_switch** — Block new automatic entries; safe cancellation of pending entry only; protection and position monitoring continue; no automatic liquidation; reset separately authorized.
- **notification** — No actual dispatch; consent, target, delivery state and retry gate; remote read-only.
- **watchdog** — Exact SHA confirmation, separate deployment/rollback approval, no automatic update.
- **research_schedule** — Local authorization, data rights, measured budget; no paid or heavy local fallback.
- **import** — Validate format and preview; local authorized write only; untrusted files cannot change code or risk.
- **appearance** — Non-sensitive browser-only preference allowed remotely; no server write or identity trust.
BIST user-confirmed manual ledger only, no orders. US PAPER broker-verified fill distinct from user-entered manual record; OPT virtual/PAPER disabled. Candidate not selected stays active until explicit archive/expiry; no implicit order, no fabricated actual fill. Real/simulated/model/PAPER ledger isolated. Kill Switch is design-only: block new automatic entries, safely cancel pending entries, maintain protective exits/monitoring, no auto-liquidation; actual latch, broker reconciliation, audit, idempotency, restart and separate authorized reset required. No live command, authentication, broker or backup test here.
## Handoff and evidence
7 chart groups, 13 POST paths, 13 manual/control groups, 12 negative static tests. XPH-0034 HIGH OPEN -> UIX-007 real server authorization migration (legacy exceptions must be removed only in authorized V6 implementation, tested via direct requests and UI), UIX-002/003/005/006 chart/control retests. Existing XPH-0030/0031/0032/0033, OPS/EXE/REL gates retained. UXF-006 prototype browser/keyboard/responsive tests remain mandatory. Host UNKNOWN, GPU NO (documentation and CPU-only CI), no runtime/resource/other bot impact, no dependencies or cost. BDA-001 BLOCKED_LICENSE; no real data or deployment. Main/V5 unchanged, UXF 4/6, 22/146 until accepted.

## Verified scoped acceptance — 14.12.2026
Exact development SHA 48061a914fc663dcae75adebecb8193dbdc7548c, [CI 49307960295](https://github.com/wolcady/Memobot-Hisse/actions/runs/49307960295) / job 151717436538 SUCCESS. Static chart/manual contract 7 chart groups / 13 POST paths / 13 controls / 12 negatives PASS. 329 npm tests / 323 passed / 6 skipped / 0 failed; DPAPI isolated 3/3; build PASS. UXF-005 scoped DONE, UXF 5/6, 23/146, 3/24. XPH-0034 HIGH OPEN UIX-007; legacy trusted Tailscale POST exceptions remain unchanged. Real server authorization, chart/browser and host evidence UNKNOWN; no runtime or authority change. Acceptance record CI separate mandatory gate before UXF-006.
