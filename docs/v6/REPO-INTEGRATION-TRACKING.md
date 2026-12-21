# Repo integration decision tracking — all phases

Owner request 21.12.2026: retrospective and prospective coverage of all 24 phases. This is a supplementary governance schedule, not a change to Master Plan task count, accepted phase status, existing repo status or approval. Target tasks below are proposed operational assignments based on current task titles and evidence; reconcile with phase-specific plan before execution. No install or activation authorized.

Canonical source: REPO_REGISTER.json. Each row inherits its existing evidence, pin, license and status. At the target task record purpose, exact version, benchmark protocol, existing evidence reused, missing evidence, correctness/parity, resource metrics, license/security/data rights, decision (integrate / retain internal / reject / defer with named owner and task), rationale, commit and CI. Unknown stays UNKNOWN. Scientific candidates require LRN-004 real-data validation; resource-sensitive candidates OPS-001/002; security OPS-005; REL-001 reconciles every candidate and REL-002 tests accepted integration. No production activation without existing approvals. Rejected entries remain rejected unless explicitly reopened. Prior successful scoped tests are not repeated without material change. All phases GOV–REL must consult this register; historical phase records remain intact.

| ID | Repo | Existing status | Proposed benchmark/decision task | Action |
|---|---|---|---|---|
| V6-R01 | borsapy | CANDIDATE | V6-OPS-003 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R02 | alpaca-py | CANDIDATE | V6-UQT-001 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R03 | exchange_calendars | CANDIDATE | V6-OPS-003 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R04 | pandas_market_calendars | CANDIDATE | V6-OPS-003 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R05 | polars | CANDIDATE | V6-OPS-002 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R06 | duckdb | CANDIDATE | V6-OPS-002 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R07 | arrow | CANDIDATE | V6-OPS-002 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R08 | qlib | CANDIDATE | V6-BQT-002 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R09 | vectorbt | CANDIDATE | V6-BQT-004 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R10 | Lean | CANDIDATE | V6-REL-002 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R11 | optuna | CANDIDATE | V6-LRN-003 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R12 | mlflow | CANDIDATE | V6-LRN-005 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R13 | arch | CANDIDATE | V6-OPR-004 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R14 | statsmodels | CANDIDATE | V6-BQT-001 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R15 | hmmlearn | CANDIDATE | V6-LRN-004 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R16 | scikit-learn | CANDIDATE | V6-BQT-003 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R17 | scipy | CANDIDATE | V6-OPR-002 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R18 | QuantLib | CANDIDATE | V6-OPR-001 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R19 | py_vollib | CANDIDATE | V6-OPR-001 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R20 | LightGBM | CANDIDATE | V6-BQT-003 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R21 | xgboost | CANDIDATE | V6-UQT-003 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R22 | catboost | CANDIDATE | V6-UQT-003 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R23 | shap | CANDIDATE | V6-PRB-005 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R24 | alphalens-reloaded | CANDIDATE | V6-BQT-002 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R25 | filterpy | CANDIDATE | V6-BQT-001 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R26 | skfolio | CANDIDATE | V6-RSK-004 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R27 | Riskfolio-Lib | CANDIDATE | V6-RSK-004 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R28 | PyPortfolioOpt | CANDIDATE | V6-RSK-004 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R29 | cvxpy | CANDIDATE | V6-RSK-004 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R30 | river | CANDIDATE | V6-LRN-005 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R31 | ruptures | CANDIDATE | V6-LRN-004 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R32 | finBERT | CANDIDATE | V6-NWS-002 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R33 | transformers | CANDIDATE | V6-NWS-002 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R34 | vaderSentiment | CANDIDATE | V6-NWS-002 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R35 | feedparser | CANDIDATE | V6-NWS-001 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R36 | RD-Agent | CANDIDATE | V6-LRN-003 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R37 | deap | CANDIDATE | V6-LRN-003 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R38 | PySR | CANDIDATE | V6-LRN-003 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R39 | quantstats | CANDIDATE | V6-REP-002 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R40 | numpy | CANDIDATE | V6-OPS-002 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R41 | numba | CANDIDATE | V6-OPS-002 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R42 | pytest | CANDIDATE | V6-REL-002 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R43 | playwright | CI_PASSED | V6-UIX-007 | Mevcut CI kapsamı korunur; entegrasyon kapsamı doğrulanır |
| V6-R44 | recharts | CANDIDATE | V6-UIX-002 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R45 | lightweight-charts | CANDIDATE | V6-UIX-002 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R46 | gitleaks | REJECTED | V6-SEC-001 (historical decision) | REJECT — v8.30.1 MIT: documented report permission weakness; native Git/Python audit retained; no scanner execution. Reopen only safe pin, verified digest/provenance, synthetic detection/false-positive parity and explicit approval. |
| V6-R47 | osv-scanner | REJECTED | V6-SEC-003 (historical decision) | REJECT — v2.7.1 Apache-2.0: binary/toolchain provenance unresolved; direct OSV API approved ADR-0008, 200/200 public identities, no known advisories at observation. Reopen only verified safe binary and demonstrable incremental coverage. |
| V6-R48 | cyclonedx-node-npm | REJECTED | V6-SEC-003 (historical decision) | REJECT — v7.0.1 Apache-2.0: native npm SBOM 191 lock/141 installed, graph refs and license fields covered; no incremental benefit. Reopen only OPS-005 demonstrated schema/semantic coverage gap, verified dependencies and approval. |
| V6-R49 | onnxruntime | CANDIDATE | V6-OPS-002 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R50 | MAPIE | CANDIDATE | V6-PRB-002 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R51 | bist-quant | CANDIDATE | V6-BQT-001 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R52 | OpenBB | CANDIDATE | V6-UQT-001 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R53 | purged-cross-validation | CANDIDATE | V6-LRN-004 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R54 | psutil | REGISTERED | V6-OPS-001 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R55 | pandera | CANDIDATE | V6-OPS-003 | Mevcut kanıtı kullan; eksik benchmark ve karar kaydedilir |
| V6-R56 | jsonschema | CI_PASSED | V6-GOV-001–006 (existing); V6-REL-002 (final regression) | INTEGRATE_NOW — retain existing CI-only integration; no new dependency or approval expansion |
| ALT-FAC-01 | TA-Lib/ta-lib-python | REVIEWED, not adopted | V6-BQT-002 | Verify parity and need |
| ALT-FAC-02 | ta (identity to verify) | REVIEWED per FAC close, not adopted | V6-BQT-002 | Verify exact upstream identity before benchmark |

Additional alternatives found in prior or future phase evidence must be reconciled into this list before REL-001; do not invent historical evidence. FAC narrative and canonical register differ on some candidate names; canonical IDs and phase evidence take precedence. No blanket requirement to install unnecessary or rejected packages.

## GOV retrospective — 2026-12-21
- V6-R56: INTEGRATE_NOW (already integrated, retain only). Draft 2020-12 structural validation complements internal semantic rules; 43 negative project checks, 6/6 GOV acceptance, closure CI [48301438485](https://github.com/wolcady/Memobot-Hisse/actions/runs/48301438485). SEC-003 [48417543891](https://github.com/wolcady/Memobot-Hisse/actions/runs/48417543891): hash-pinned six dependencies, offline guard, SBOM/license evidence, scoped OSV no known advisories. MIT, Python 3.12 Windows CI, CPU only; peak CPU/RSS/disk UNKNOWN, no live engine/GPU effect, zero paid dependency. Files: workflow, governance lock, validators and schemas; no changes needed. No financial model claim. REL-002 reuse final regression: schema/reference/negative gates and build PASS, pinned hashes and offline guard intact; reject drift/failure, benchmark only if material change. No host/runtime/CLD/LRN expansion authorized. Existing status CI_PASSED unchanged.
- ALT-GOV-01: [python-fastjsonschema](https://github.com/horejsek/python-fastjsonschema) — REJECT for GOV-001/002: AUD review documented draft-04/06/07 focus, no demonstrated Draft 2020-12 parity or bottleneck; migration risk outweighs unmeasured speed benefit. No installation or benchmark; license/security/peak resource evidence UNKNOWN in this scope. Reopen only if measured bottleneck and full schema parity, security/license review and explicit approval. Research-only identifier, not an addition to the 56 canonical candidates.
- Evidence: docs/v6/REPO-REVIEW-R56.md, PHASE-00-CLOSE.md, requirements-ci-governance-win-py312.lock.txt. No task/phase status, XPH-0008, Main/V5 or activation change. No new integration approval requested because no new integration proposed.

## SEC retrospective — 2026-12-21
Historical scoped decisions; SEC remains DONE, no new package, test, activation, approval expansion or phase/task change. Base HEAD 1af077c0ed0d4519f5c2ff491ba5f137292b12cb.

- V6-R46: REJECT, V6-SEC-001. v8.30.1 MIT: documented report permission weakness; native Git/Python audit retained; no scanner execution. Reopen only safe pin, verified digest/provenance, synthetic detection/false-positive parity and explicit approval. [Historical CI 48403338296](https://github.com/wolcady/Memobot-Hisse/actions/runs/48403338296).
- V6-R47: REJECT, V6-SEC-003. v2.7.1 Apache-2.0: binary/toolchain provenance unresolved; direct OSV API approved ADR-0008, 200/200 public identities, no known advisories at observation. Reopen only verified safe binary and demonstrable incremental coverage. [Historical CI 48416419808](https://github.com/wolcady/Memobot-Hisse/actions/runs/48416419808).
- V6-R48: REJECT, V6-SEC-003. v7.0.1 Apache-2.0: native npm SBOM 191 lock/141 installed, graph refs and license fields covered; no incremental benefit. Reopen only OPS-005 demonstrated schema/semantic coverage gap, verified dependencies and approval. [Historical CI 48417543891](https://github.com/wolcady/Memobot-Hisse/actions/runs/48417543891).
- V6-R56: INTEGRATE_NOW, V6-SEC-003. Retain existing jsonschema 4.23.0 MIT CI-only integration, six hash-pinned wheel identities, offline reference guard and negative tests; no new installation or runtime expansion. REL-002 regression only if relevant; reject drift, external ref retrieval or failed checks. [Historical CI 48417543891](https://github.com/wolcady/Memobot-Hisse/actions/runs/48417543891).
- ALT-SEC-01 [Betterleaks](https://github.com/betterleaks/betterleaks), v1.10.1 — REJECT, V6-SEC-001. Conditional ADR-0004 did not authorize execution after dependency security gate FAIL; actual binary digest/provenance/reachability UNKNOWN. No install or benchmark. Reopen only verified patched pin, isolated synthetic secret detection/false positives, no egress, explicit approval. Evidence: REPO-REVIEW-BETTERLEAKS.md, SEC-001-AUDIT.md, CI 48403338296 (native audit, not scanner test).
- ALT-SEC-02 [Syft](https://github.com/anchore/syft), v1.57.2 — REJECT, V6-SEC-003. Extra binary (~30.3 MB Windows archive) and unverified provenance/coverage; no demonstrated advantage over native inventory. License/security and measured resource evidence UNKNOWN in this scope. Reopen only OPS-005 demonstrated multi-ecosystem gap, verified pin/hash/license, complete identity/graph/license parity and explicit approval. Evidence REPO-REVIEW-R48.md, CI 48417543891 (native baseline only).
- Non-repo alternatives: direct OSV API INTEGRATE_NOW (retain ADR-0008 scope only, 200 public identities, CI 48416419808); native npm SBOM + Python stdlib inventory INTEGRATE_NOW (retain existing CI only, CI 48417543891); native Git/Python audit INTEGRATE_NOW (retain scoped audit, CI 48403338296, 3 inaccessible logs and other unknown surfaces not certified). No new execution or approval. npm audit was comparison only, not a new approved integration; REJECT additional duplicate scan absent demonstrated coverage gap.
- All candidates are security/metadata CPU/IO work, GPU NO, existing standard CI preferred; actual peak CPU/RSS/disk/time UNKNOWN, no financial mathematics or BIST/US/options runtime impact, 0 TL additional budget. No scientific success claim. Reuse prior evidence; no repeat benchmark absent material change. Existing RISK-0003/0004, XPH-0008 and all other gates preserved. REL-002 final regression and OPS-005 existing security gates unchanged. R56 GOV decision retained; 56 canonical IDs unchanged. Six repos: 1 retain existing, 5 reject, 0 later, 0 benchmark required; no new integration proposal.
