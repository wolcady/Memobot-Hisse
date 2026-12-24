import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  assertCommitLinksWellFormed, assertRunLinksWellFormed, assertEveryRunLinkHasCommitLink,
  assertNoDuplicateModelLinks, assertNoDuplicateExperimentLinks,
  assertDeploymentStateHasOwnEvidence, assertDeploymentNeverExceedsCi, computeProgressTotals,
  assertNoPrivateTradeResultInPublicIssue, buildProjectTrackingSnapshot,
  ALLOWED_PUBLIC_CONTENT, DENIED_PUBLIC_CONTENT,
  type CommitLink, type RunLink, type ModelLink, type ExperimentLink,
  type TaskProgressEntry, type PublicIssueItem, type ProjectTrackingSnapshotInput,
} from '../../shared/project-tracking-contract.ts'

const SHA_A = 'a'.repeat(40)
const SHA_B = 'b'.repeat(40)

function progressEntry(overrides: Partial<TaskProgressEntry> = {}): TaskProgressEntry {
  return {
    taskId: 'V6-REP-004',
    ciState: 'ACCEPTED_DONE',
    deploymentState: 'NOT_DEPLOYED',
    shadowEvidenceRef: null,
    activationGate: null,
    ...overrides,
  }
}

// --- 1. GitHub bağlantıları ----------------------------------------------------------------

test('assertCommitLinksWellFormed accepts well-formed 40-hex commit links', () => {
  const links: CommitLink[] = [{ taskId: 'V6-REP-003', commitSha: SHA_A }, { taskId: 'V6-REP-004', commitSha: SHA_B }]
  assert.doesNotThrow(() => assertCommitLinksWellFormed(links))
})

test('assertCommitLinksWellFormed rejects a malformed commitSha', () => {
  assert.throws(() => assertCommitLinksWellFormed([{ taskId: 'V6-REP-004', commitSha: 'abc123' }]), /malformed commitSha/)
})

test('assertCommitLinksWellFormed rejects an uppercase commitSha', () => {
  assert.throws(() => assertCommitLinksWellFormed([{ taskId: 'V6-REP-004', commitSha: 'A'.repeat(40) }]), /malformed commitSha/)
})

test('assertCommitLinksWellFormed rejects a missing taskId', () => {
  assert.throws(() => assertCommitLinksWellFormed([{ taskId: '  ', commitSha: SHA_A }]), /requires a taskId/)
})

test('assertCommitLinksWellFormed rejects a duplicate commit link', () => {
  const links: CommitLink[] = [{ taskId: 'V6-REP-004', commitSha: SHA_A }, { taskId: 'V6-REP-004', commitSha: SHA_A }]
  assert.throws(() => assertCommitLinksWellFormed(links), /duplicate commit link/)
})

test('assertRunLinksWellFormed accepts a positive runId with a well-formed headSha', () => {
  const runs: RunLink[] = [{ taskId: 'V6-REP-004', runId: 51521309990, conclusion: 'success', headSha: SHA_A }]
  assert.doesNotThrow(() => assertRunLinksWellFormed(runs))
})

test('assertRunLinksWellFormed rejects a non-positive runId', () => {
  const runs: RunLink[] = [{ taskId: 'V6-REP-004', runId: 0, conclusion: 'success', headSha: SHA_A }]
  assert.throws(() => assertRunLinksWellFormed(runs), /non-positive runId/)
})

test('assertRunLinksWellFormed rejects a duplicate runId', () => {
  const runs: RunLink[] = [
    { taskId: 'V6-REP-004', runId: 7, conclusion: 'success', headSha: SHA_A },
    { taskId: 'V6-REP-003', runId: 7, conclusion: 'failure', headSha: SHA_B },
  ]
  assert.throws(() => assertRunLinksWellFormed(runs), /duplicate run link/)
})

test('assertEveryRunLinkHasCommitLink accepts a run whose commit is linked', () => {
  const commits: CommitLink[] = [{ taskId: 'V6-REP-004', commitSha: SHA_A }]
  const runs: RunLink[] = [{ taskId: 'V6-REP-004', runId: 7, conclusion: 'success', headSha: SHA_A }]
  assert.doesNotThrow(() => assertEveryRunLinkHasCommitLink(runs, commits))
})

test('assertEveryRunLinkHasCommitLink rejects a run referencing an unlinked commit', () => {
  const commits: CommitLink[] = [{ taskId: 'V6-REP-004', commitSha: SHA_A }]
  const runs: RunLink[] = [{ taskId: 'V6-REP-004', runId: 7, conclusion: 'success', headSha: SHA_B }]
  assert.throws(() => assertEveryRunLinkHasCommitLink(runs, commits), /unlinked commit/)
})

test('assertEveryRunLinkHasCommitLink rejects a run whose commit is linked to another task', () => {
  const commits: CommitLink[] = [{ taskId: 'V6-REP-003', commitSha: SHA_A }]
  const runs: RunLink[] = [{ taskId: 'V6-REP-004', runId: 7, conclusion: 'success', headSha: SHA_A }]
  assert.throws(() => assertEveryRunLinkHasCommitLink(runs, commits), /unlinked commit/)
})

test('assertNoDuplicateModelLinks accepts one entry per engine+modelId and rejects a repeat', () => {
  const links: ModelLink[] = [
    { engine: 'BIST', modelId: 'M1', status: 'CHAMPION' },
    { engine: 'US', modelId: 'M1', status: 'SHADOW' },
  ]
  assert.doesNotThrow(() => assertNoDuplicateModelLinks(links))
  assert.throws(() => assertNoDuplicateModelLinks([...links, { engine: 'BIST', modelId: 'M1', status: 'RETIRED' }]), /duplicate model link/)
})

test('assertNoDuplicateExperimentLinks accepts one entry per engine+experimentId and rejects a repeat', () => {
  const completeness = { finished: true, status: 'complete' as const, reservedSelected: 'oos-1' }
  const links: ExperimentLink[] = [{ engine: 'OPT', experimentId: 'E1', completeness }]
  assert.doesNotThrow(() => assertNoDuplicateExperimentLinks(links))
  assert.throws(() => assertNoDuplicateExperimentLinks([...links, { engine: 'OPT', experimentId: 'E1', completeness }]), /duplicate experiment link/)
})

// --- 2. İlerleme: görev CI vs gölge/aktivasyon ayrımı ---------------------------------------

test('assertDeploymentStateHasOwnEvidence accepts NOT_DEPLOYED with no deployment evidence', () => {
  assert.doesNotThrow(() => assertDeploymentStateHasOwnEvidence(progressEntry()))
})

test('assertDeploymentStateHasOwnEvidence rejects NOT_DEPLOYED carrying shadow evidence', () => {
  assert.throws(
    () => assertDeploymentStateHasOwnEvidence(progressEntry({ shadowEvidenceRef: 'shadow://1' })),
    /NOT_DEPLOYED must not carry shadow evidence/,
  )
})

test('assertDeploymentStateHasOwnEvidence rejects NOT_DEPLOYED carrying an activation gate', () => {
  assert.throws(
    () => assertDeploymentStateHasOwnEvidence(progressEntry({ activationGate: { decision: 'ALLOWED', reasons: [] } })),
    /NOT_DEPLOYED must not carry an activation gate/,
  )
})

test('assertDeploymentStateHasOwnEvidence accepts SHADOW with its own evidence ref', () => {
  const entry = progressEntry({ deploymentState: 'SHADOW', shadowEvidenceRef: 'shadow-run://42' })
  assert.doesNotThrow(() => assertDeploymentStateHasOwnEvidence(entry))
})

test('assertDeploymentStateHasOwnEvidence rejects SHADOW without its own evidence ref — passing CI is not shadow evidence', () => {
  const entry = progressEntry({ deploymentState: 'SHADOW' })
  assert.throws(() => assertDeploymentStateHasOwnEvidence(entry), /SHADOW requires its own shadowEvidenceRef/)
})

test('assertDeploymentStateHasOwnEvidence rejects SHADOW carrying an activation gate', () => {
  const entry = progressEntry({
    deploymentState: 'SHADOW',
    shadowEvidenceRef: 'shadow://1',
    activationGate: { decision: 'ALLOWED', reasons: [] },
  })
  assert.throws(() => assertDeploymentStateHasOwnEvidence(entry), /SHADOW must not carry an activation gate/)
})

test('assertDeploymentStateHasOwnEvidence accepts ACTIVATED with an ALLOWED gate result', () => {
  const entry = progressEntry({ deploymentState: 'ACTIVATED', activationGate: { decision: 'ALLOWED', reasons: [] } })
  assert.doesNotThrow(() => assertDeploymentStateHasOwnEvidence(entry))
})

test('assertDeploymentStateHasOwnEvidence rejects ACTIVATED without any gate result', () => {
  const entry = progressEntry({ deploymentState: 'ACTIVATED' })
  assert.throws(() => assertDeploymentStateHasOwnEvidence(entry), /ACTIVATED requires an activation gate result/)
})

test('assertDeploymentStateHasOwnEvidence rejects ACTIVATED with a BLOCKED gate result', () => {
  const entry = progressEntry({
    deploymentState: 'ACTIVATED',
    activationGate: { decision: 'BLOCKED', reasons: ['SAHİP_ONAYI_YOK'] },
  })
  assert.throws(() => assertDeploymentStateHasOwnEvidence(entry), /requires an ALLOWED activation gate, not BLOCKED/)
})

test('assertDeploymentNeverExceedsCi rejects SHADOW on a task whose CI has only passed, not been accepted', () => {
  const entry = progressEntry({ ciState: 'CI_PASSED', deploymentState: 'SHADOW', shadowEvidenceRef: 'shadow://1' })
  assert.throws(() => assertDeploymentNeverExceedsCi(entry), /SHADOW requires ACCEPTED_DONE CI state, not CI_PASSED/)
})

test('assertDeploymentNeverExceedsCi rejects ACTIVATED on a not-started task', () => {
  const entry = progressEntry({
    ciState: 'NOT_STARTED',
    deploymentState: 'ACTIVATED',
    activationGate: { decision: 'ALLOWED', reasons: [] },
  })
  assert.throws(() => assertDeploymentNeverExceedsCi(entry), /ACTIVATED requires ACCEPTED_DONE CI state/)
})

test('computeProgressTotals keeps CI acceptance, shadow and activation as three separate counters', () => {
  const entries: TaskProgressEntry[] = [
    progressEntry({ taskId: 'T1', ciState: 'ACCEPTED_DONE' }),
    progressEntry({ taskId: 'T2', ciState: 'ACCEPTED_DONE' }),
    progressEntry({ taskId: 'T3', ciState: 'ACCEPTED_DONE', deploymentState: 'SHADOW', shadowEvidenceRef: 'shadow://3' }),
    progressEntry({ taskId: 'T4', ciState: 'CI_PENDING' }),
  ]
  const totals = computeProgressTotals(entries)
  assert.deepEqual(totals, { ciAccepted: 3, shadow: 1, activated: 0, total: 4 })
})

test('computeProgressTotals never counts an accepted task as activated', () => {
  const entries: TaskProgressEntry[] = [
    progressEntry({ taskId: 'T1' }),
    progressEntry({ taskId: 'T2' }),
    progressEntry({ taskId: 'T3' }),
  ]
  const totals = computeProgressTotals(entries)
  assert.equal(totals.ciAccepted, 3)
  assert.equal(totals.activated, 0)
  assert.equal(totals.shadow, 0)
})

test('computeProgressTotals counts an activated task in its own counter only', () => {
  const entries: TaskProgressEntry[] = [
    progressEntry({ taskId: 'T1', deploymentState: 'ACTIVATED', activationGate: { decision: 'ALLOWED', reasons: [] } }),
    progressEntry({ taskId: 'T2' }),
  ]
  const totals = computeProgressTotals(entries)
  assert.deepEqual(totals, { ciAccepted: 2, shadow: 0, activated: 1, total: 2 })
})

test('computeProgressTotals rejects a duplicate taskId', () => {
  const entries: TaskProgressEntry[] = [progressEntry({ taskId: 'T1' }), progressEntry({ taskId: 'T1' })]
  assert.throws(() => computeProgressTotals(entries), /duplicate progress entry/)
})

test('computeProgressTotals propagates the deployment-evidence rule', () => {
  const entries: TaskProgressEntry[] = [progressEntry({ taskId: 'T1', deploymentState: 'SHADOW' })]
  assert.throws(() => computeProgressTotals(entries), /SHADOW requires its own shadowEvidenceRef/)
})

// --- 3. Public issue gizliliği ---------------------------------------------------------------

test('SEC-006 content vocabularies are mirrored verbatim and stay disjoint', () => {
  assert.equal(ALLOWED_PUBLIC_CONTENT.length, 6)
  assert.equal(DENIED_PUBLIC_CONTENT.length, 8)
  assert.ok(DENIED_PUBLIC_CONTENT.includes('PRIVATE_TRADES'))
  for (const allowed of ALLOWED_PUBLIC_CONTENT) {
    assert.ok(!(DENIED_PUBLIC_CONTENT as readonly string[]).includes(allowed))
  }
})

test('assertNoPrivateTradeResultInPublicIssue accepts synthetic results under an allowed class', () => {
  const items: PublicIssueItem[] = [
    { itemId: 'I1', contentClass: 'SYNTHETIC_RESULT', tradeDataClass: 'SIMULATED' },
    { itemId: 'I2', contentClass: 'REVIEWED_CODE', tradeDataClass: null },
    { itemId: 'I3', contentClass: 'PERMITTED_AGGREGATE', tradeDataClass: 'INDICATIVE' },
  ]
  assert.doesNotThrow(() => assertNoPrivateTradeResultInPublicIssue(items))
})

test('assertNoPrivateTradeResultInPublicIssue rejects a denied PRIVATE_TRADES content class', () => {
  const items: PublicIssueItem[] = [{ itemId: 'I1', contentClass: 'PRIVATE_TRADES', tradeDataClass: null }]
  assert.throws(() => assertNoPrivateTradeResultInPublicIssue(items), /denied content PRIVATE_TRADES/)
})

test('assertNoPrivateTradeResultInPublicIssue rejects executed REAL trade results even under an allowed class', () => {
  const items: PublicIssueItem[] = [{ itemId: 'I1', contentClass: 'SYNTHETIC_RESULT', tradeDataClass: 'REAL' }]
  assert.throws(() => assertNoPrivateTradeResultInPublicIssue(items), /executed REAL trade results/)
})

test('assertNoPrivateTradeResultInPublicIssue rejects executed PAPER trade results even under an allowed class', () => {
  const items: PublicIssueItem[] = [{ itemId: 'I1', contentClass: 'PERMITTED_AGGREGATE', tradeDataClass: 'PAPER' }]
  assert.throws(() => assertNoPrivateTradeResultInPublicIssue(items), /executed PAPER trade results/)
})

test('assertNoPrivateTradeResultInPublicIssue rejects unclassified trade data', () => {
  const items: PublicIssueItem[] = [{ itemId: 'I1', contentClass: 'SYNTHETIC_RESULT', tradeDataClass: 'UNKNOWN' }]
  assert.throws(() => assertNoPrivateTradeResultInPublicIssue(items), /unclassified trade data/)
})

test('assertNoPrivateTradeResultInPublicIssue rejects a duplicate itemId', () => {
  const items: PublicIssueItem[] = [
    { itemId: 'I1', contentClass: 'REVIEWED_CODE', tradeDataClass: null },
    { itemId: 'I1', contentClass: 'REVIEWED_CODE', tradeDataClass: null },
  ]
  assert.throws(() => assertNoPrivateTradeResultInPublicIssue(items), /duplicate public issue item/)
})

// --- Snapshot ---------------------------------------------------------------------------------

function baseInput(overrides: Partial<ProjectTrackingSnapshotInput> = {}): ProjectTrackingSnapshotInput {
  return {
    generatedAt: '2026-12-24T09:00:00Z',
    commitLinks: [{ taskId: 'V6-REP-004', commitSha: SHA_A }],
    runLinks: [{ taskId: 'V6-REP-004', runId: 51521309990, conclusion: 'success', headSha: SHA_A }],
    modelLinks: [{ engine: 'BIST', modelId: 'M1', status: 'SHADOW' }],
    experimentLinks: [{ engine: 'BIST', experimentId: 'E1', completeness: { finished: true, status: 'complete', reservedSelected: 'oos-1' } }],
    progress: [progressEntry({ taskId: 'V6-REP-004' })],
    publicIssueItems: [{ itemId: 'I1', contentClass: 'SYNTHETIC_RESULT', tradeDataClass: 'SIMULATED' }],
    ...overrides,
  }
}

test('buildProjectTrackingSnapshot builds a valid snapshot with computed separate totals', () => {
  const snap = buildProjectTrackingSnapshot(baseInput())
  assert.deepEqual(snap.progressTotals, { ciAccepted: 1, shadow: 0, activated: 0, total: 1 })
  assert.equal(snap.runLinks[0].conclusion, 'success')
})

test('buildProjectTrackingSnapshot rejects an invalid generatedAt', () => {
  assert.throws(() => buildProjectTrackingSnapshot(baseInput({ generatedAt: 'not-a-date' })), /invalid generatedAt/)
})

test('buildProjectTrackingSnapshot propagates the unlinked-run rule', () => {
  const input = baseInput({ runLinks: [{ taskId: 'V6-REP-004', runId: 9, conclusion: 'success', headSha: SHA_B }] })
  assert.throws(() => buildProjectTrackingSnapshot(input), /unlinked commit/)
})

test('buildProjectTrackingSnapshot propagates the public-issue privacy rule', () => {
  const input = baseInput({ publicIssueItems: [{ itemId: 'I1', contentClass: 'SYNTHETIC_RESULT', tradeDataClass: 'REAL' }] })
  assert.throws(() => buildProjectTrackingSnapshot(input), /executed REAL trade results/)
})

test('buildProjectTrackingSnapshot propagates the deployment-exceeds-CI rule', () => {
  const input = baseInput({
    progress: [progressEntry({ taskId: 'T1', ciState: 'CI_PENDING', deploymentState: 'ACTIVATED', activationGate: { decision: 'ALLOWED', reasons: [] } })],
  })
  assert.throws(() => buildProjectTrackingSnapshot(input), /ACTIVATED requires ACCEPTED_DONE CI state/)
})

test('buildProjectTrackingSnapshot returns a deep copy (mutating input after build does not affect the result)', () => {
  const input = baseInput({
    progress: [progressEntry({ taskId: 'T1', deploymentState: 'ACTIVATED', activationGate: { decision: 'ALLOWED', reasons: ['ok'] } })],
  })
  const snap = buildProjectTrackingSnapshot(input)
  input.commitLinks[0].commitSha = SHA_B
  input.experimentLinks[0].completeness.finished = false
  input.progress[0].activationGate!.reasons.push('MUTATED')
  assert.equal(snap.commitLinks[0].commitSha, SHA_A)
  assert.equal(snap.experimentLinks[0].completeness.finished, true)
  assert.deepEqual(snap.progress[0].activationGate!.reasons, ['ok'])
})
