# BDA-001 — EOD alternative research and matched-sample dry run
10.12.2026 | V6-BDA-001 BLOCKED_LICENSE | Follow-up to BDA-001-PROVIDER-REVIEW.md.
Entry HEAD 8da295889e955476ed71ca3715a2039430080cb5, CI https://github.com/wolcady/Memobot-Hisse/actions/runs/48430866384, job 148756803632 SUCCESS. Required governance/test/build passed; offline rights guard log: 5 real identities denied, 1 synthetic positive, 15 negative controls. npm 329 total, 323 pass, 6 PostgreSQL skips, 0 fail; isolated DPAPI 3/3. 47 branch runs completed, no active run at entry. Main d787b3c9808a5fc55255213a3ca35bc1cecc2cf7 unchanged.
User 10.12.2026 approved retaining existing borsapy and researching permitted free EOD sources. This is research-only approval, not a new provider, package, live test, data licence, public/cloud, or production authorization.

## Official documentation screening (no market-data API calls)
| Option | Published scope and cost | Rights and limitations | Decision |
|---|---|---|---|
| BIST official daily bulletins/DataStore | EOD and historical files; current specific entitlement/cost UNKNOWN | BIST FAQ describes non-display agreement; DataStore terms require prior written permission for automated collection; manual availability is not retention/ML clearance | Retain as authority and ask for exact free EOD/non-display scope; BLOCKED_LICENSE |
| EODHD Sandbox | EUR 0; 20 API calls/day and 20 requests/min in current pricing table; one-year EOD history, no intraday; one call per single-symbol EOD request | General non-professional terms and official help support private automated acquisition, storage and analysis under subscribed limits. 2018 announcement included Istanbul, but current exchange/ticker API docs did not identify Istanbul/Turkey in retrieved text; actual BIST coverage, exchange-specific non-display rights and exact account eligibility unconfirmed. ML model training rights unverified; public redistribution prohibited. | Conditional small-sample candidate only; no signup/API request; not daily BIST100 fallback |
| DataCedar Explorer | Provider pages advertise 651 BIST listings, one year daily and seven days minute bars on free plan. Exact API allowance and upstream lineage/quality unverified | Terms page/docs/pricing could not be fully retrieved; no proven personal automated non-display/retention permission or BIST licence. Adjusted-series and PIT semantics need evidence. | Conditional second candidate; BLOCKED_LICENSE, no acquisition |
| Twelve Data | Current official exchange list shows XIST EOD under Grow/Venture rather than free Basic | Free BIST entitlement not established; no paid plan | BLOCKED_FREE_DATA |
No new provider identity or repo ID is added before separate approval and reviewed registry migration. Existing R01 stays CANDIDATE; no integration or permission upgrade. Weighted repo/provider score UNKNOWN, real latency/coverage and security not benchmarked.

### Budget implications
EODHD advertised 20/day, one call per symbol: at least 5 daily quota windows to request 100 symbols once; at least 33 for 651. This is arithmetic, not measured throughput or confirmed BIST access. For daily complete BIST100 updates this allowance is insufficient without a permitted bulk endpoint with a compatible free quota; do not rotate accounts or use bonus quota as sustainable capacity. DataCedar real quota UNKNOWN. Do not activate EOD fallback from incomplete universe data; no trade or cloud data.

### Evidence URLs (read-only, 10.12.2026)
- https://www.borsaistanbul.com/sss/veri-dagitim-ve-endeks-lisanslama
- https://www.borsaistanbul.com/veriler/pay-piyasasi-verileri/bulten-verileri
- https://download.borsaistanbul.com/ (prior-written-permission automated collection provision)
- https://eodhd.com/pricing ; https://eodhd.com/financial-apis/terms-conditions ; https://eodhd.com/help/ai-tools ; https://eodhd.com/help/limits ; https://eodhd.com/financial-apis-blog/new-stock-exchanges-60-in-total ; https://eodhd.com/financial-apis/exchanges-api-list-of-tickers-and-trading-hours
- https://datacedar.com/markets/bist ; https://datacedar.com/docs ; https://datacedar.com/pricing ; https://datacedar.com/terms (last three full text unavailable; docs/market snippets only)
- https://twelvedata.com/exchanges ; https://twelvedata.com/exchanges/XIST?group=core

## Matched benchmark dry run
scripts/v6-bda-eod-comparison.py implements an offline comparator for synthetic matched EOD rows only, no provider imports/network. Requires identical explicitly defined symbol/session, currency, adjustment and decision cutoff; ignores no rows silently: duplicate/missing/unexpected/invalid/late/unknown rows counted. Exact Decimal OHLC differences and volume mismatches; coverage denominator fixed by expected keys. Latency metrics not generated from fixtures. This is a test of comparison arithmetic and rejection rules, not real-feed benchmarking or a BDA-003 data contract. No data dataset or experiment registration. Test is in existing governance CI. Real p50/p95, throughput, rate-limit and host usage UNKNOWN.
Next: verify written/free scope or exact provider account terms for BIST, upstream non-display and retention, actual API quota, permitted endpoint and sample scope. Separate user approval before acquisition/integration; only then run bounded matched comparison with verified sources. If no permission, BDA-001 remains blocked and BDA-002 not started. Request BIST confirmation via vyk-marketing@borsaistanbul.com or provider support; no email sent in this change.

## Resources
CPU-only existing CI, synthetic tiny sample. GPU NO (no parallel compute benefit). No runtime dependency, port, schedule or data disk growth; target CPU/RAM/VRAM/disk/latency UNKNOWN, no new local component activation. Existing RAM 4+8 GiB, 4 heavy worker/native threads, VRAM 3 GiB, hot disk 150 GB; no shared writable storage, other bot no runtime changes, actual shared-host impact unmeasured. No paid fallback/public data. XPH-0024 remains HIGH OPEN, RISK-0008 OPEN, no later phase changes. Rollback via reviewed normal V6 revert only.
