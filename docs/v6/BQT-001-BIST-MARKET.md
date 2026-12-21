# V6-BQT-001 — BIST market and regime snapshot

## Technical scope

`server/backtest/v6-bqt001-bist-market.ts` builds a deterministic, bounded BIST-only snapshot. It reports separate BIST100/BIST30 TRY index direction, USD-converted direction and CPI-adjusted direction; BIST100, BIST30 and broad-universe advance/decline breadth; broad minus BIST100 median relative strength; sector breadth, median/mean return and relative volume.

Every market and macro row carries `at`, `knownAt` and a session sequence where applicable. The implementation enforces chronological, finite, positive-value and bounded-input checks, ignores observations not known at the requested as-of time, refuses horizon returns across a session-sequence gap, and uses macro vintages known by each comparison endpoint. Missing CPI, FX, cross-section, history or trained FAC parameters returns explicit `UNKNOWN`. BIST member histories are caller-supplied; complete point-in-time membership and survivorship proof are not asserted.

When approved training-only FAC parameters and complete index OHLC are supplied, the snapshot calls the existing FAC regime classifier under the BIST namespace and requires `trainingCutoff <= asOf` plus a SHA-256 training lineage. The task does not fit or select model parameters. Absent this evidence, regime is `UNKNOWN`; no synthetic or latest-fit parameter is silently substituted.

## Reused baseline and repo decisions

Native TypeScript and the existing FAC regime module are the baseline. No package, provider, persistent store, workflow, order path or runtime activation was added.

- R03 `exchange_calendars`: BENCHMARK_REQUIRED at BQT-001, bounded to official XIST session parity and Python/runtime/security/resource gates. No package installation or benchmark was authorized/performed.
- R14 `statsmodels`: BENCHMARK_REQUIRED at BQT-001. Existing FAC filtered Markov synthetic/native evidence is reused, not repeated; future comparison needs matching training-only folds, filtered probabilities, state alignment and resource evidence.
- R25 `filterpy`: REJECT for current BQT-001 scope; no Kalman-specific BIST gap or incremental evidence beyond FAC's existing causal regime set, with added NumPy/SciPy/Matplotlib dependencies.
- R51 `bist-quant`: REJECT for current BQT integration. Retrieved v0.5.0 upstream metadata declares Python >=3.13, incompatible with this Python 3.12 project contract, and a broad provider/data/research stack; no import, installation, dependency audit or performance claim.
- R08/R09/R16/R20/R24 and BQT-002 candidates stay scoped to their recorded future tasks. See [central integration tracking](REPO-INTEGRATION-TRACKING.md) and [repo register](REPO_REGISTER.json).

All candidate evaluations use correctness/PIT parity before speed; future approved comparisons must measure p50/p95, process-tree RSS, CPU, disk, GPU where relevant, maintenance, exact pins, license and direct/transitive security. Actual candidate package performance and target-host usage are UNKNOWN. GPU is NO for this bounded calendar/aggregation workload; no GPU activation is needed.

## Validation and limits

Focused tests use deterministic synthetic fixtures only. They cover separate TRY/USD/CPI calculations, BIST100/BIST30/broad breadth, sector output, relative volume, future-observation invariance, late macro releases, missing-data `UNKNOWN`, duplicate identities and future-trained FAC rejection. They do not establish real market performance, complete historical membership, source entitlement, data quality, source-specific revision history or scientific validity.

XPH-0007 remains OPEN for selected/rejected/unopened BIST counterfactual coverage at BQT-006. XPH-0008 remains IN_PROGRESS at LRN-004 for authorized real data, complete experiment-family/multiple-testing correction and a single-use locked OOS. XPH-0001, OPS-001/002/005, XPH-0024 and REL gates are unchanged. Paper Only, 0 TL, no BIST orders, and Main/V5 protection remain in force.
