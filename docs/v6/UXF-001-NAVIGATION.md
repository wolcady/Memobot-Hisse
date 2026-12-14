# V6-UXF-001 — V5 / V0.31 navigation and function contract
14.12.2026 | Master Plan V1.1 p.27 | approved V0.31 immutable reference | CI_PENDING after push.
Entry 3e5ecf72ab813d1aeb41234c23742adb1f47f34b / CI 49293803758 / job 151667808052 SUCCESS; governance, npm test and build passed. Main d787b3c9808a5fc55255213a3ca35bc1cecc2cf7 unchanged. GOV/AUD/SEC DONE; UXF in progress; BDA-001 BLOCKED_LICENSE, BDA-002 PLANNED. No UXF incoming cross-phase blocker at entry.

## Existing front-end
package.json React/ReactDOM ^19.1.0, React Router ^7.6.0, TS ~5.9.3, Vite ^7.1.0, lucide ^0.468.0, Inter variable and IBM Plex Mono; declared versions, not an installed inventory. src/main.tsx HashRouter, Shell, WorkspaceProvider; src/workspace.tsx monitor feed/watchlist/technical profile/toasts. src/styles.css imports dashboard.css, pages.css, overview.css; page CSS includes OverviewMarkets, DailyAnalysis, ModelPortfolio, Portfolio, RecommendationMemory, UsOptions, research. Existing SVG charts in src/components/Charts.tsx use ResizeObserver and keyboard cursor; preserve behavior. Theme/rail persistence, mobile drawer, skip link, Ctrl+K and symbol search, ticker, session clock, toast remain requirements.

## Approved design and migration
V0.31 source and screen map remain unchanged. Dashboard / three-market switch and sidebar use approved design. All legacy hash URLs, query strings, symbol parameters, back/forward, reload, wildcard and /firsatlar replace redirect retained; no redirect of a specialized feature to a generic screen without feature parity. A design_view is a proposed host/location, not a new URL or evidence of implemented functionality; missing standalone views must be reachable by drill-down/legacy access until UIX parity. No UIX runtime work here.
Market context BIST/US/OPT independent, default from explicit route/query before last selection; no implicit cross-market symbol conflation; invalid/unavailable state explicit; no switch-triggered orders, scans or writes. Retain existing control state; no credentials/private state in URL. Exact new paths and implementation details remain UIX design choices. Top-level market summaries remain visible regardless of selected market.
Set 1R, Import, Add Trade, risk, kill switch, Watchdog and model activation: design intent only. Server authorization is authoritative; Tailscale target read-only, existing manual write exception must be reviewed before migration; do not weaken existing guards or silently remove local actions. BIST advice/manual only, US PAPER separate, OPT PAPER disabled. Missing quotes/rights/telemetry UNKNOWN; demo never live. BIST cached financial period comparison and authorized sources only; BorsaDirekt expired, no KAP paid/sandbox.
## Coverage
Machine-readable UXF-001-ROUTE-MAP.json maps every 32 router entry (31 non-wildcard), 22 menu entries, 28 API paths and report anchors against AUD-003. V5 route and nav anchors and target view identifiers were checked from current source; API methods/handlers inherited from AUD-003 and checked by existing baseline guard in CI. Actual E2E/backend behavior remains UNKNOWN.
| Legacy route | Existing component | Design view / fallback | UIX target |
|---|---|---|---|
| / | Overview | dashboardScreen | V6-UIX-001 |
| /gunluk-analiz | DailyAnalysis | reportsScreen | V6-UIX-006 |
| /istatistiksel-modeller | ModelLibrary | statLibScreen | V6-UIX-005 |
| /portfoy | Portfolio | journalScreen | V6-UIX-006 |
| /model-portfoy | ModelPortfolio | modelScreen | V6-UIX-002 |
| /abd-model-portfoy | UsModelPortfolio | modelScreen | V6-UIX-002 |
| /fiyatlar | MarketPrices | dashboardScreen | V6-UIX-002 |
| /abd-piyasasi | UsMarket | dashboardScreen | V6-UIX-002 |
| /abd-opsiyon | UsOptions | dashboardScreen | V6-UIX-003 |
| /abd-temel-filtre | UsFundamentalFilters | fundamentalScreen | V6-UIX-002 |
| /abd-teknik-tarama | UsTechnicalScan | fundamentalScreen | V6-UIX-002 |
| /abd-paper-risk | UsPaperRisk | riskScreen | V6-UIX-006 |
| /abd-bildirimler | UsNotifications | notifyScreen | V6-UIX-006 |
| /firsatlar | Navigate | dashboardScreen | V6-UIX-001 |
| /kapanis-listeleri | Opportunities | reportsScreen | V6-UIX-006 |
| /tarama | Scanner | dashboardScreen | V6-UIX-002 |
| /izleme-listem | Watchlist | personalWatchScreen | V6-UIX-006 |
| /ajanlar | Agents | controlScreen | V6-UIX-006 |
| /temel-stratejiler | FundamentalStrategies | fundamentalScreen | V6-UIX-002 |
| /teknik-stratejiler | TechnicalStrategies | fundamentalScreen | V6-UIX-002 |
| /backtest | Backtest | backtestScreen | V6-UIX-005 |
| /strateji-tekrar | StrategyReplay | manualBTScreen | V6-UIX-005 |
| /bildirimler | Notifications | notifyScreen | V6-UIX-006 |
| /performans | Performance | weeklyScreen | V6-UIX-006 |
| /gelismis-tarama | Research | dashboardScreen | V6-UIX-002 |
| /takip | Research | journalScreen | V6-UIX-002 |
| /tahmin-arsivi | Research | journalScreen | V6-UIX-006 |
| /oneri-hafizasi | RecommendationMemory | journalScreen | V6-UIX-006 |
| /tahmin-performansi | Research | weeklyScreen | V6-UIX-006 |
| /ayarlar | Settings | settingsScreen | V6-UIX-006 |
| /hisse/:symbol | StockDetail | dashboardScreen | V6-UIX-002 |
| * | section | 404 fallback | V6-UIX-007 |
## Acceptance and cross-phase
Static mapping coverage, duplicate/loss tests and existing V5 baseline guard in the same CI. Preserve all AUD-003 feature/API/report/Telegram contracts including report schema and Gmail/Telegram compatibility; REP-001/003/005 still own behavioral tests. UIX-007 must test every path, child link, query, authorization, loading/empty/stale/error, back/forward, keyboard, mobile/theme, and visual/feature parity; no removal before evidence. XPH-0030 created for this release blocker. Actual browser/performance/target host UNKNOWN; UXF-006 separately owns visual regression. R43/R44 and R45 review is preliminary, no integration/approval.
GPU NO: static source/JSON validation, CPU-only existing CI, no local runtime or shared host resource impact. Host UNKNOWN, no budget or dependency change, no additional paid resource. DPAPI isolation unchanged. Progress 18/146, 3/24, UXF 0/6 until actual acceptance evidence. Return to BDA-001 after UXF.

## Verified scoped acceptance — 14.12.2026
Exact development SHA 5a564d055daf54ba2141967df754c6f0b3625e0c, [CI 49295404563](https://github.com/wolcady/Memobot-Hisse/actions/runs/49295404563) / job 151673341007 SUCCESS. Static coverage 32/22/28 + 6 negative controls, AUD-003 + 3 negative loss checks PASS. npm 329 tests / 323 passed / 6 PostgreSQL skipped / 0 failed; DPAPI isolated 3/3; build PASS. UXF-001 scoped DONE, UXF 1/6, 19/146, 3/24. XPH-0030 HIGH OPEN; no browser/backend parity claim, no runtime change. Acceptance record commit CI separate mandatory gate before UXF-002.
