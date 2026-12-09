# V6-AUD-006 — V5 synthetic comparison and backup/restore scenario
09.12.2026 | Master Plan V1.1 p.20 | V5 immutable main d787b3c9808a5fc55255213a3ca35bc1cecc2cf7; accepted AUD-005 53649129445f0fb81e161ceb91f398f434df5250 CI 48324017492 job 148374088948. New fixture docs/v6/fixtures/aud-006-v5-reference.json, test server/backtest/v6-aud-reference.test.ts, already included by existing npm test glob. No new dependency/workflow, no production data/credentials, no broker requests. Test results pending own CI. Source goldens are derived from existing V5 tests and inspected implementation, not backtest performance. Fixture is synthetic test vector, not V6 research dataset or model artifact; do not register false data coverage.

## 1 Reference scenarios
| Scenario | Golden / fail-closed | Scope |
|---|---|---|
| BIST decision V2 | BUY_CANDIDATE/FIRST_SETUP, RISK_VETO and WAIT_DATA | decisionV2, not actual trade |
| US decision V2 | AL/85/stop100/target106, risky regime BEKLE/null plan | decideUsScan; no order |
| BIST breakout replay | pre-decision candle ignored, ambiguous stop9, fill10.2, cost formula; no hindsight | replayPlan |
| US limit replay | intra-bar entry10, no same-bar target credit, next target12, missing label null | replayPlan; synthetic only |
| OPT replay | entry ask1, qty2×100, bid1.1 trailing close, gross20 cost3.02 net16.98 | option observed trace, no actual fill |
| OPT daily report | one entry/closure, OPRA gross20, indicative null, Markdown heading | actual report builder, synthetic source |
| Backup/restore | closed synthetic SQLite, SHA256 manifest, separate target, integrity_check, replay/report equality, corrupt bytes rejected, source hash unchanged | temporary filesystem only |

Existing V5 regression coverage remains: server/bist/closing-integration.test.ts (schema2, actual-vs-model attribution, fake Gmail MIME JSON/MD), server/us/option-closing-report.test.ts (feed/unknown, historical as-of), server/backtest/strategy-replay.test.ts, server/us/decision-v2.test.ts, server/us/forward.test.ts, server/us/option-backtest.test.ts. Combined schema3/holiday/coverage issues remain REP-001/005, UI behavioral acceptance REL-002. No claim of full V5 vs V6 behavioral parity or runtime restore.

## 2 Six skipped PostgreSQL tests
AUD-005 CI logs confirm exactly six skips, source gates all `{ skip: !database }`, database = `process.env.BIST_TEST_DATABASE_URL`. CI workflow does not provision that database. Missing test DB is the source condition; no assertion failure or proven production bug.
| Source | Skipped scope |
|---|---|
| server/backtest/runtime.test.ts:39–41 | HTTP/PostgreSQL reproducible returns, archived decision/KAP versions and paging |
| server/bist/agent.test.ts:73–76 | closed UTC OHLCV, idempotency, coverage, native bars, quota backoff |
| server/decision/runtime.test.ts:36–38 | interval combined records and KAP revision preservation |
| server/fundamental/runtime.test.ts:64–66 | normalized KAP/technical immutable snapshots |
| server/news/news.test.ts:115–117 | isolated history/revisions/cursor/Istanbul count/issuer filtering |
| server/strategy/runtime.test.ts:27–29 | provider scope, exact candles, no prior recalculation |

V6-DEBT-0001 and RISK-0007 evidence updated; remain OPEN for actual isolated PostgreSQL run, not waived or closed. XPH-0012 → REL-002: use disposable synthetic PostgreSQL DB, distinct test role and database, no live connection string, assert 6/6 integration tests executed and pass, no skips silently accepted; provision strategy subject to SEC-003/004 zero-cost and dependency review. No CI workflow change here.
 
## 3 DPAPI stability
GOV-006 first attempt 48299549552/148287867926 two near-10s credential failures, same SHA attempt2 passed; closure run 48300775715/148292156754 one HTTP500 near10s. Existing isolated serial connection tests (3) then other suites, same required npm test job. AUD-001/002/003/004/005 CI evidence supports 3/3 on successful runs; last AUD-005 log explicit. No encryption code, timeout or test expectation modification. Root cause UNKNOWN, runner load hypothesis only. V6-DEBT-0002 remains OPEN; XPH-0013 → REL-002 retest fresh Windows runner and isolated credentials; OPS-004 restore under correct Windows account, never export plaintext or DPAPI keys. Do not count successful rerun as root-cause proof.

## 4 Actual backup/restore runbook — OPS-004 / REL-004, not executed
1. Confirm exact deployed SHA/OS/account/schema, source paths, permissions, free space, broker positions/open orders and reconciliation/Watchdog safe-update gate; if unknown or unsafe no deploy/restore. No live operation authorized.
2. Inventory each SQLite DB including monitor, US and option shared ledger, closing reports, manual and research state, version metadata; PostgreSQL logical dump and schema/version, separately scoped DPAPI ciphertext/settings; do not store raw secrets in Git or artifacts. Use approved SQLite online backup or clean shutdown + checkpoint and consistent snapshot, never copy live DB alone ignoring WAL/SHM. Quiesce writers only under explicit approval; no broker actions here.
3. Encrypted/access-controlled local backup with versioned manifest (SHA256 per file, size, engine/schema, capture UTC, source SHA), disk capacity and retention approved; no unapproved cloud/public export. PostgreSQL use consistent dump, verify restore in separate instance/role; account-bound DPAPI remains same authorized Windows identity or secure reconfiguration, no plaintext.
4. Restore to separate isolated directory/database first; verify manifest hash, SQLite integrity_check, foreign key and application schema invariants, counts, timestamps, idempotency and deterministic decision/fill/report checks. Tamper, partial backup, missing WAL/version, disk-full, stale ledger or broker mismatch block release. No real orders, notifications or auto-enablement during test.
5. Only after explicit production approval and valid reconciliation, stop/replace/start via documented Watchdog gate; preserve old snapshot and SHA, check read-only health/three engines, report/notification safety, broker and resource state. On failure restore old approved code plus matching snapshot, never blindly revert broker reality. Real backup and rollback UNKNOWN.
XPH-0014 → OPS-004 tracks proof gap. Synthetic closed-file copy is not a production backup mechanism and does not establish PostgreSQL/DPAPI/online/WAL restore.

## 5 Repo and handoff
AUD plan R54 reviewed and user approved isolated OPS-001 benchmark (ADR-0003, REGISTERED, not installed); R56 existing CI usage only, transitive security SEC-003. Additional windows_exporter rejected current scope, pywin32 research-only OPS-002 candidate; no extra repo adoption. Real target hardware, resource and runtime UNKNOWN; hardware blocker XPH-0001 and all outgoing AUD findings preserved. Phase closure only after AUD-006 CI success and separate closing commit/CI with SEC handoff. Main/V5 unchanged. 
