# V6-BDA-001 — Approved target data architecture
10.12.2026 | User-approved design, NOT deployed | BDA-001 BLOCKED_LICENSE
2026-12-10 user approved the BIST/US target data architecture and explicitly clarified Bürküt is a secondary validation/fallback source, not primary. User reports existing Bürküt API working and retention permitted; record as user-reported, not independently verified provider contract or benchmark. Main planned BIST routes are borsapy delayed price and Is Yatirim fundamentals; US Alpaca Basic IEX and SEC EDGAR. No repeat broad search, no mandatory Bürküt-only benchmark. BDA-001 still BLOCKED_LICENSE: exact permitted upstream feed scope and genuine matched comparison not evidenced. Architecture approval is not authorization to activate an unverified source.
Entry exact HEAD 23414323af1d1e3dd3f32ff4131aed3fa614159f, CI https://github.com/wolcady/Memobot-Hisse/actions/runs/48529653172, job 149093424961 SUCCESS, required governance/test/build passed; Main d787b3c9808a5fc55255213a3ca35bc1cecc2cf7 unchanged; no active run.
## BIST / TR
```mermaid
flowchart TD
 A[borsapy: primary delayed-price candidate] --> G[BIST data agent]
 B[Is Yatirim: primary fundamental candidate] --> G
 C[Existing SQLite archive: read-only inventory] --> G
 D[Burkut: EOD reconciliation and selective fallback] --> G
 E[borsapy KAP / Midas / Fintables / Info / Gedik] --> G
 F[Osmanli / Burgan mail; TCMB / TUIK / SPK] --> G
 G --> Q[Rights / quota / schema / calendar / PIT / delay / dedup]
 Q -->|usable| S[Local data store and shared cache]
 Q -->|missing / invalid / stale| H[Quarantine; bounded authorized fallback; otherwise unknown]
 H --> Q
 S --> T[15m closed bars; 30m 1h 4h daily weekly monthly yearly; TRY/USD]
 S --> N[Financial period / revisions / TMS29; events and risk metadata]
 T --> R[Technical / regime / quant / risk]
 N --> R
 R --> O[BIST orchestrator: recommendations only]
```
Primary and secondary roles are target roles conditional on source-specific rights, not claims of actual capability. Borsapy is an adapter, not a licence; upstream TradingView route remains denied without written permission. Preserve existing V5; approved delayed price path must identify exact upstream feed. Historical SQLite first, inventory rights/provenance before any reuse; do not bulk-refetch usable data. EOD cannot fabricate missing intraday OHLCV. 15m bar interval and 15m feed delay differ; closed/available/received timestamps required. Use approved TCMB EVDS FX series with as-of conversion; no future FX. Bürküt single shared account; 1000/month, 10/min documented, 8/min planning cap, 200 credit reserve, category ceilings per delayed-data baseline; cost unknown => no request, quotas not targets. User reports connection and retention OK; actual account usage/contract not inspected. No new Bürküt-only research. KAP via borsapy website adapter candidate, Midas/Fintables supplementary, Fintables circuit-breaker and Info VBTS not authoritative real-time status; missing status UNKNOWN. Expired BorsaDirekt, Alnus and paid MKK production/sandbox excluded. Broker opinions shadow only. See NWS-MAIL-SOURCE-ADDENDUM.md for confirmed subscriptions/candidates.
## US
```mermaid
flowchart TD
 A[Alpaca Basic IEX equity OHLCV / quotes] --> U[US equity data agent]
 B[SEC EDGAR submissions / XBRL / filings] --> U
 C[FED / NY Fed / BLS / BEA / Treasury; FRED ALFRED candidate] --> U
 D[SEC / FDIC / OFR / GovInfo RSS / IR / newsletters] --> U
 E[Alpaca indicative options; OPRA only if entitled] --> P[Separate options data agent]
 U --> Q[Feed-aware quality / session DST / PIT / revisions / quota]
 P --> Q
 Q -->|usable| S[Separate equity/options datasets and shared cache]
 Q -->|invalid / unavailable| H[Quarantine / explicit unknown / veto]
 S --> R[Technical / fundamentals / event / macro / quant / volatility / risk]
 R --> O[Separate equity and options decisions]
 O --> X[Alpaca equity PAPER only after existing gates]
 O --> Y[Options PAPER only with OPRA and other safety gates; otherwise disabled]
```
Do not label IEX as consolidated SIP; verify actual Basic entitlement under UDA-001. Indicative not OPRA, no options execution without gates. SEC JSON API for submissions/companyfacts plus filing archive for other forms, not email substitute; SEC institutional mail separate. FRED/ALFRED blocked until rights; official agency releases are alternative candidates. No assumption all subscriptions deliver. No live orders, new deployment or paid services.
## Common collection/storage and acceptance
One producer per approved feed, incremental updates, bounded batches/queues, cache-first UI, canonical ISIN/ticker/CIK mapping, provenance, published/available/received/revision times, source-specific staleness, immutable revision history, quarantine and checksums. SQLite archive protected; DuckDB/Parquet candidates, not approved installations. Local SSD hot storage/HDD archive with snapshot, checksum and single writer; no raw data/keys/mail to Git or CI, even private. Prices from primary route, EOD reconciliation once per finalized session, gap fills only like-for-like, financial refresh on new filing/revision, macro by release, broker bulletins daily when available; schedules remain proposals. BIST recommendations only. US equities/options distinct. Local CPU I/O preferred; GPU NO for collection, target measurements UNKNOWN, 4+8 GiB / 12 total, <=4 heavy workers/native threads, <=3 GiB VRAM, <=150 GB hot disk, shared lease and hardware gate unchanged.
BDA-001 research, offline preflight/comparator and quota tests are complete in code; exact previous CI success does not equal market benchmark or rights. Real matched price comparison NOT RUN, p50/p95/coverage/latency UNKNOWN. No local host/runtime/credential access in this turn. Need exact permitted primary feed evidence and authorized matched sample (existing local archives if rights/provenance permit; secondary EOD only as useful), no broad source rediscovery or invented performance. Existing source policy fail-closed; migration of authorization requires actual evidence and reviewed scoped change. XPH-0024 HIGH OPEN, XPH-0025 OPEN, RISK-0008 OPEN. Do not mark DONE or start BDA-002 until accepted under GOV/CI; no blocker deferral. BDA-002 handoff is conditional. No runtime activation, cost, publication, data acquisition, Main/V5 change or new repo dependency.


## 18.12.2026 price-only dependency decision
18.12.2026: user explicitly excludes external TradingView technical scanner from active V6. Official Borsapy 0.11.0 upstream source retained; local derivative 0.11.0+memobot.1 proposed, hash-pinned wheel transform, isolated offline 5-test regression and exact upstream source fixture pass. Real wheel build, Windows install, provider/host acceptance UNKNOWN. No live activation or status change. See docs/v6/BDA-001-BORSAPY-PRICE-BUILD.md.
The external technical scanner is excluded from V6; fundamental screening and MemoBot Quant logic are unchanged. No new provider activation.
