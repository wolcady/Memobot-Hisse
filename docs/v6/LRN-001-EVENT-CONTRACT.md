# LRN-001 — Deterministic learning-event/log contract (Olay sözleşmesi)

Master Plan V1.1 p.37. First task of Phase 18 (V6-LRN, "Otonom öğrenme, deney ve model sicili"). "Olay sözleşmesi": a deterministic, synthetic-evidence event/log contract for learning runs — what gets recorded, how it is keyed, and how it stays separable from the user's own manual trade history, mirroring the privacy pattern already proven at V6-EXE-006. No training run, no model activation, no real data pull without separate approval.

## Contract

New `shared/learning-event-contract.ts`, pure and in-memory, no filesystem/network/process call:

- `LearningEventEnvelope`: `{ engine: 'BIST'|'US'|'OPT', phaseId, kind, subjectId, sequence, payload }`. `kind` is one of seven fixed `LearningEventKind` values covering this task's own self-test plus the envelope shapes the remaining LRN tasks will specialize against (`TRIAL_PROPOSED`, `TRIAL_RECORDED`, `MODEL_CANDIDATE_REGISTERED`, `MODEL_CANDIDATE_APPROVED`, `MODEL_CANDIDATE_ROLLED_BACK`, `DRIFT_DETECTED`).
- `buildLearningEventKey`: deterministic string key over `(engine, phaseId, kind, subjectId, sequence)`; identical inputs always produce the identical key, any differing field changes it; rejects an invalid engine, malformed id, or non-positive/non-integer sequence.
- `assertNoManualTradeHistoryCoupling`: fails closed the moment a payload's serialized form contains any of the same tokens already banned across the EXE-phase separation (`RecordedTrade`, `botAdvice`, `PortfolioTrade`, `origin:'MANUAL'`, and its JSON-serialized form) — called from inside `appendLearningEvent` itself, so a coupled payload is rejected at append time, not merely at a later read.
- `appendLearningEvent` / `validateLearningEventChain`: a pure, hash-chained, append-only log — mirroring `server/backtest/v6-val006-experiment.ts`'s experiment journal's hash-chain mechanics, but as the general envelope the later LRN tasks will specialize rather than the VAL-006 experiment-specific journal. Sequence is numbered per `(engine, phaseId, subjectId)` lineage, independent subjects each starting at 1; a duplicate key or an out-of-order sequence is rejected; the input chain array is never mutated; `validateLearningEventChain` recomputes every link and detects any post-hoc tampering with a record's envelope or its `previousHash`.

## Synthetic proof

18/18 focused tests PASS (`node --test server/learning/learning-event-contract.test.ts`): deterministic key construction and rejection of invalid identity fields; the privacy guard passing a clean payload and failing closed on every EXE-phase forbidden token; append-time rejection of a coupled payload; genesis-hash start, chain-array immutability, duplicate-key rejection, out-of-order-sequence rejection, independent per-subject sequence start; deterministic reproducibility of the same event sequence's final chain hash across independent builds; end-to-end chain validation on a freshly built chain and on the empty chain; tamper detection on both an altered envelope and a broken `previousHash` link; a static source-text guard proving the contract module itself carries none of the forbidden tokens outside its own guard-list declaration; and a small synthetic, multi-kind, multi-engine (`US`/`BIST`) chain exercising the envelope kinds the later LRN tasks will specialize against. No network, no broker, no account, no training, no model activation; pure functions only. Actual target-host CPU/RSS/p95 remain UNKNOWN (DONANIM.md, RESOURCE_BASELINE.md; OPS-001 gate unchanged).

## Repo scope

No new candidate required; native TypeScript generalizing the already-accepted VAL-006 experiment-journal and EXE-006 privacy-contract patterns (REPO_REVIEW_PROTOCOL.md reviewed; no alternative tooling needed for a pure envelope/log contract).

## Boundaries, resources and next step

No dependency, provider, runtime, order, model, Main/V5 or cost change. Paper Only, 0 TL, no real-money or live order, no broker credential or account used, no real data pull. CPU-only bounded in-memory arithmetic; GPU NO; target-PC resource UNKNOWN (OPS-001 gate unchanged). Incoming V6-XPH-0008 (MEDIUM, nonblocking, targets V6-LRN-004) stays open, unaffected by this task. Outgoing V6-XPH-0041 (HIGH, blocking, V6-ORC-003), V6-XPH-0039/0040/0042 (V6-OPS-005) and V6-XPH-0038/V6-RISK-0012 (V6-REL-001) stay visible and unchanged. Next: V6-LRN-002 ("Özel outcome araştırma") after this task's closure CI succeeds.

## Technical acceptance

LRN-001 technical DONE: a pure, deterministic, hash-chained learning-event/log contract (envelope, key, privacy guard, append, validate) for the autonomous-learning phase, generalizing the VAL-006 experiment-journal and EXE-006 privacy-contract patterns. 18/18 focused tests PASS. CI run 51391153709/job 158785834577 SUCCESS; required governance, full `npm test` and build PASS; implementation SHA c9e5bf0c7315d290f4fa5ad4f08ec10aaffb619d. No new dependency, no behavior change to any existing file, no training run, no model activation, no Main/V5 change. Paper Only, 0 TL, GPU NO, target host UNKNOWN. LRN 1/6, 110/146 (75.34%); next V6-LRN-002 (Özel outcome araştırma).
