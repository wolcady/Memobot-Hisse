# V6-LRN-006 — Candidate approval and rollback

## Contract

Master Plan V1.1 p.37: "V6-LRN-006: Aday manifest ve açıklama, kullanıcının açık onayı, atomik
local activation/rollback; hiçbir model kod/risk/anahtar değiştiremez." No acceptance text was
predeclared in `TASK_REGISTER.json`; the acceptance below is this task's own, scoped tightly to
that line.

This is the final decision-layer task of Phase 18: it gates V6-LRN-004's `PROMOTE` decision
behind one more mandatory step before a candidate may actually be activated locally, and provides
the paired rollback path. It reimplements neither V6-LRN-004 nor V6-LRN-005.

Exports (`shared/candidate-activation-contract.ts`):
- `buildCandidateManifest(engine, champion, challenger, promotion)` — the human-readable manifest
  an owner reviews: engine, the promotion decision and its reasons, and both candidates' Brier/Log
  Loss/ECE/net-EV summary. Pure summary of an existing `PromotionResult` — no new computation.
- `activateCandidate(input)` → `ACTIVATED` / `BLOCKED_NOT_PROMOTED` / `BLOCKED_APPROVAL_INVALID`.
  `BLOCKED_NOT_PROMOTED` whenever the manifest's decision isn't `PROMOTE` (SHADOW/REJECT/BLOCKED_*
  never activate, however valid the approval). Otherwise requires the owner's fresh, named
  approval scoped exactly to `candidateActivationScope(candidateId)` — an approval for a different
  candidate, a wrong scope string, a missing approver name, or a stale/future-dated approval all
  block; there is no default-allow path, matching V6-EXE-006's `releaseActivationGate`, V6-LRN-002's
  `researchExportGate` and V6-LRN-003's `gpuUsageGate`.
- `rollbackActivation(candidateId, rollbackResult)` → `ROLLED_BACK` / `NOT_APPLICABLE`.
  Deliberately approval-free: it only ever executes on an already-deterministic V6-LRN-004
  `decideRollback` trigger, so gating the safety net itself behind a human in the loop would keep
  a failing candidate live longer, not safer. See the module's own header comment for the full
  reasoning on why approval gates only the risky direction (activation) and not the protective one
  (rollback).
- `assertNoCodeRiskOrKeyMutation(payload)` — the structural enforcement of "hiçbir model
  kod/risk/anahtar değiştiremez": fails closed the moment a manifest or activation payload
  contains any field resembling source code, a risk-gate/limit setting, or a
  credential/key/secret/token. Activation can only ever flip a candidate's own local-activation
  status, nothing else.
- "Atomic" here means what it can mean in a pure, in-memory, no-I/O contract: every decision
  function returns one single complete result or throws — there is no partially-applied state to
  observe in between, and no caller-visible side effect of any kind.

## Synthetic proof

`server/learning/candidate-activation-contract.test.ts` (14 tests): the no-code/risk/key guard
passes a plain manifest and rejects code/risk-gate/key/secret fields; the manifest correctly
summarizes engine, decision, reasons and both candidates' metrics; a PROMOTE manifest with a
fresh, exactly-scoped, named approval activates; every non-PROMOTE decision is
`BLOCKED_NOT_PROMOTED` regardless of approval validity; missing approval, wrong-candidate scope,
stale/future-dated approval, and an unnamed approver are each blocked with their own reason; invalid
time parameters fail closed; an actual `ROLLBACK` result rolls back with no fresh approval needed;
a `HOLD`/`BLOCKED_NO_REAL_DATA` rollback result is `NOT_APPLICABLE`; the static source-text guard
for manual-trade-history tokens; and one synthetic end-to-end sequence (manifest → approved
activation → drift-triggered rollback). All synthetic; no real market data, no training run, no
real engine activation.

## Repo scope

No new dependency. Composes only V6-LRN-004's `PromotionResult`/`RollbackResult`/`CandidateMetrics`
and V6-EXE-006's `OwnerApproval` type by import; no code duplicated from either.

## Boundaries, resources and next step

Paper Only, 0 TL, no training run, no real engine activation, no code/risk/key mutation of any
kind, no Main/V5 change. Resource status unchanged (`UNKNOWN`).

**Phase closure status.** All 6 V6-LRN tasks (LRN-001 through LRN-006) are now technically DONE.
`PHASE_REGISTER.json`'s `V6-LRN` entry nonetheless **stays `PLANNED`, not `DONE`**, and must not be
flipped: V6-XPH-0008 (MEDIUM, nonblocking, targeting V6-LRN-004) is still `IN_PROGRESS`, and its own
acceptance/retest plan requires an actual authorized real per-engine snapshot and private
news/outcome replay — unavailable in this environment (bot offline) — before it can be closed.
Every original-task instruction and this finding's own history ("this retest is pending, not
waived") are explicit that this is a carry-forward, never a waiver. `scripts/v6-ci-gate.py verify`
would itself reject a `V6-LRN` phase-`DONE` flip while an `IN_PROGRESS`/`OPEN`/`VALIDATING`/
`REOPENED` finding still targets that phase — exactly the same gate that required explicit owner
approval before `V6-EXE` could close against its own XPH-0003/XPH-0036. Closing V6-LRN therefore
requires either (a) the real data XPH-0008's retest needs becoming available so the empirical
V6-LRN-004 comparison can actually run and the finding can be retested to exact acceptance, or (b)
the owner explicitly approving a different disposition for XPH-0008, the same way EXE-phase closure
was only done after an explicit owner approval quote. Neither has happened yet. Next real step is
therefore outside this session's own authority: V6-XPH-0008 stays open pending real data, and
V6-LRN phase closure waits on it.

## Technical acceptance

- Commit (feat): `1e55f14335d20cde8aec00cd32d72bf4a3ce23fa`
- CI run: `51403019366` (https://github.com/wolcady/Memobot-Hisse/actions/runs/51403019366)
- CI job: `158827078777`
- Required steps: Validate V6 governance registers, Run npm test, Run npm run build — all
  `success`
