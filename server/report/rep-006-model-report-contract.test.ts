import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  assertEvSummaryConsistent, assertConfidenceIntervalWellFormed, assertSampleEvidenceConsistent,
  assertEveryDecisionCarriesReason, assertNoClaimWithoutSample, assertNoFalseSuccessClaim,
  assertNoProvenanceMixing, buildModelReportSnapshot,
  type ModelEvSummary, type ConfidenceInterval, type SampleEvidence, type ModelDecisionRecord,
  type ModelReportSection, type CandidateMetrics, type ExperimentCompleteness,
  type ModelReportSnapshotInput,
} from '../../shared/model-report-contract.ts'

// --- fixtures ---------------------------------------------------------------------------------

function metrics(overrides: Partial<CandidateMetrics> = {}): CandidateMetrics {
  return { candidateId: 'C1', brier: 0.18, logLoss: 0.52, ece: 0.03, netEvAfterCosts: 420, driftStatus: 'STABLE', ...overrides }
}

function completeness(overrides: Partial<ExperimentCompleteness> = {}): ExperimentCompleteness {
  return { finished: true, status: 'complete', reservedSelected: 'oos-1', ...overrides }
}

function interval(overrides: Partial<ConfidenceInterval> = {}): ConfidenceInterval {
  return { level: 0.95, lower: 120, point: 420, upper: 700, ...overrides }
}

function sample(overrides: Partial<SampleEvidence> = {}): SampleEvidence {
  return { observationCount: 480, minimumRequired: 200, sufficient: true, ...overrides }
}

function promoteDecision(): ModelDecisionRecord {
  return { promotion: { decision: 'PROMOTE', reasons: ['beats champion on every predeclared metric'] }, rollback: null }
}

function section(overrides: Partial<ModelReportSection> = {}): ModelReportSection {
  return {
    engine: 'BIST',
    modelId: 'M1',
    modelStatus: 'CHAMPION',
    provenance: 'REAL_AUTHORIZED_SNAPSHOT',
    metrics: metrics(),
    completeness: completeness(),
    ev: { status: 'READY', netEvAfterCostsMinor: 420 },
    netEvInterval: interval(),
    sample: sample(),
    driftStatus: 'STABLE',
    decision: promoteDecision(),
    verdict: 'SUCCESS_CLAIMED',
    ...overrides,
  }
}

// --- net EV ------------------------------------------------------------------------------------

test('assertEvSummaryConsistent accepts a READY EV with a finite value', () => {
  assert.doesNotThrow(() => assertEvSummaryConsistent({ status: 'READY', netEvAfterCostsMinor: 420 }))
})

test('assertEvSummaryConsistent accepts an abstaining EV with a null value', () => {
  assert.doesNotThrow(() => assertEvSummaryConsistent({ status: 'ABSTAIN_INSUFFICIENT_OUTCOMES', netEvAfterCostsMinor: null }))
})

test('assertEvSummaryConsistent rejects a READY EV with no value', () => {
  assert.throws(() => assertEvSummaryConsistent({ status: 'READY', netEvAfterCostsMinor: null }), /requires a finite netEvAfterCostsMinor/)
})

test('assertEvSummaryConsistent rejects an abstaining EV that still carries a number', () => {
  const ev: ModelEvSummary = { status: 'ABSTAIN_INSUFFICIENT_OUTCOMES', netEvAfterCostsMinor: 0 }
  assert.throws(() => assertEvSummaryConsistent(ev), /can never carry a numeric net EV/)
})

// --- güven aralığı --------------------------------------------------------------------------------

test('assertConfidenceIntervalWellFormed accepts lower <= point <= upper at a valid level', () => {
  assert.doesNotThrow(() => assertConfidenceIntervalWellFormed(interval()))
  assert.doesNotThrow(() => assertConfidenceIntervalWellFormed(interval({ lower: -50, point: -50, upper: -50 })))
})

test('assertConfidenceIntervalWellFormed rejects a level outside (0,1)', () => {
  assert.throws(() => assertConfidenceIntervalWellFormed(interval({ level: 1 })), /strictly between 0 and 1/)
  assert.throws(() => assertConfidenceIntervalWellFormed(interval({ level: 0 })), /strictly between 0 and 1/)
  assert.throws(() => assertConfidenceIntervalWellFormed(interval({ level: 95 })), /strictly between 0 and 1/)
})

test('assertConfidenceIntervalWellFormed rejects a point outside its own bounds', () => {
  assert.throws(() => assertConfidenceIntervalWellFormed(interval({ lower: 100, point: 90, upper: 700 })), /lower <= point <= upper/)
  assert.throws(() => assertConfidenceIntervalWellFormed(interval({ lower: 100, point: 800, upper: 700 })), /lower <= point <= upper/)
})

test('assertConfidenceIntervalWellFormed rejects a non-finite bound', () => {
  assert.throws(() => assertConfidenceIntervalWellFormed(interval({ upper: Number.POSITIVE_INFINITY })), /upper must be finite/)
})

// --- örneklem ----------------------------------------------------------------------------------------

test('assertSampleEvidenceConsistent accepts a derived-consistent sufficiency flag', () => {
  assert.doesNotThrow(() => assertSampleEvidenceConsistent(sample()))
  assert.doesNotThrow(() => assertSampleEvidenceConsistent({ observationCount: 10, minimumRequired: 200, sufficient: false }))
  assert.doesNotThrow(() => assertSampleEvidenceConsistent({ observationCount: 200, minimumRequired: 200, sufficient: true }))
})

test('assertSampleEvidenceConsistent rejects a declared sufficiency that contradicts the counts', () => {
  assert.throws(
    () => assertSampleEvidenceConsistent({ observationCount: 10, minimumRequired: 200, sufficient: true }),
    /sample sufficiency is derived, not declared: 10 vs 200 implies false/,
  )
})

test('assertSampleEvidenceConsistent rejects a sufficiency flag that understates a sufficient sample', () => {
  assert.throws(
    () => assertSampleEvidenceConsistent({ observationCount: 500, minimumRequired: 200, sufficient: false }),
    /implies true/,
  )
})

test('assertSampleEvidenceConsistent rejects a non-positive minimumRequired', () => {
  assert.throws(() => assertSampleEvidenceConsistent({ observationCount: 5, minimumRequired: 0, sufficient: true }), /minimumRequired must be a positive integer/)
})

// --- karar ve neden -------------------------------------------------------------------------------------

test('assertEveryDecisionCarriesReason accepts a promotion decision with a reason', () => {
  assert.doesNotThrow(() => assertEveryDecisionCarriesReason(promoteDecision()))
})

test('assertEveryDecisionCarriesReason accepts a rollback decision with a reason', () => {
  const record: ModelDecisionRecord = { promotion: null, rollback: { decision: 'ROLLBACK', reasons: ['drift high on live data'] } }
  assert.doesNotThrow(() => assertEveryDecisionCarriesReason(record))
})

test('assertEveryDecisionCarriesReason rejects a report with neither decision', () => {
  assert.throws(() => assertEveryDecisionCarriesReason({ promotion: null, rollback: null }), /requires a promotion or a rollback decision/)
})

test('assertEveryDecisionCarriesReason rejects a decision with an empty reason list', () => {
  const record: ModelDecisionRecord = { promotion: { decision: 'REJECT', reasons: [] }, rollback: null }
  assert.throws(() => assertEveryDecisionCarriesReason(record), /REJECT must carry at least one reason/)
})

test('assertEveryDecisionCarriesReason rejects a decision whose only reason is blank', () => {
  const record: ModelDecisionRecord = { promotion: { decision: 'SHADOW', reasons: ['   '] }, rollback: null }
  assert.throws(() => assertEveryDecisionCarriesReason(record), /SHADOW must carry at least one reason/)
})

// --- örneklem/iddia bağı ----------------------------------------------------------------------------------

test('assertNoClaimWithoutSample accepts a sufficient sample with a READY EV and its interval', () => {
  assert.doesNotThrow(() => assertNoClaimWithoutSample(section()))
})

test('assertNoClaimWithoutSample accepts an insufficient sample that abstains with no interval', () => {
  const s = section({
    sample: { observationCount: 20, minimumRequired: 200, sufficient: false },
    ev: { status: 'ABSTAIN_INSUFFICIENT_OUTCOMES', netEvAfterCostsMinor: null },
    netEvInterval: null,
    verdict: 'NO_CLAIM',
  })
  assert.doesNotThrow(() => assertNoClaimWithoutSample(s))
})

test('assertNoClaimWithoutSample rejects a confidence interval on an insufficient sample', () => {
  const s = section({
    sample: { observationCount: 20, minimumRequired: 200, sufficient: false },
    ev: { status: 'ABSTAIN_INSUFFICIENT_OUTCOMES', netEvAfterCostsMinor: null },
    netEvInterval: interval(),
    verdict: 'NO_CLAIM',
  })
  assert.throws(() => assertNoClaimWithoutSample(s), /insufficient sample can never carry a confidence interval/)
})

test('assertNoClaimWithoutSample rejects a READY EV on an insufficient sample', () => {
  const s = section({
    sample: { observationCount: 20, minimumRequired: 200, sufficient: false },
    netEvInterval: null,
    verdict: 'NO_CLAIM',
  })
  assert.throws(() => assertNoClaimWithoutSample(s), /insufficient sample must abstain, not report a READY EV/)
})

test('assertNoClaimWithoutSample rejects a READY EV on a sufficient sample with no interval', () => {
  const s = section({ netEvInterval: null })
  assert.throws(() => assertNoClaimWithoutSample(s), /requires its confidence interval/)
})

test('assertNoClaimWithoutSample propagates a malformed interval', () => {
  const s = section({ netEvInterval: interval({ lower: 900 }) })
  assert.throws(() => assertNoClaimWithoutSample(s), /lower <= point <= upper/)
})

// --- yanlış başarı iddiası yok --------------------------------------------------------------------------

test('assertNoFalseSuccessClaim accepts a success claim meeting every condition', () => {
  assert.doesNotThrow(() => assertNoFalseSuccessClaim(section()))
})

test('assertNoFalseSuccessClaim ignores NO_CLAIM and BLOCKED verdicts entirely', () => {
  const weak = { provenance: 'SYNTHETIC_OR_UNAVAILABLE' as const, driftStatus: 'DRIFT_HIGH' as const }
  assert.doesNotThrow(() => assertNoFalseSuccessClaim(section({ ...weak, verdict: 'NO_CLAIM' })))
  assert.doesNotThrow(() => assertNoFalseSuccessClaim(section({ ...weak, verdict: 'BLOCKED' })))
})

test('assertNoFalseSuccessClaim rejects a success claim on synthetic data', () => {
  assert.throws(
    () => assertNoFalseSuccessClaim(section({ provenance: 'SYNTHETIC_OR_UNAVAILABLE' })),
    /requires REAL_AUTHORIZED_SNAPSHOT provenance/,
  )
})

test('assertNoFalseSuccessClaim rejects a success claim on an unfinished experiment', () => {
  assert.throws(
    () => assertNoFalseSuccessClaim(section({ completeness: completeness({ finished: false, status: null }) })),
    /requires a finished, complete experiment/,
  )
})

test('assertNoFalseSuccessClaim rejects a success claim on a failed experiment', () => {
  assert.throws(
    () => assertNoFalseSuccessClaim(section({ completeness: completeness({ status: 'failed' }) })),
    /requires a finished, complete experiment/,
  )
})

test('assertNoFalseSuccessClaim rejects a success claim on an insufficient sample', () => {
  assert.throws(
    () => assertNoFalseSuccessClaim(section({ sample: { observationCount: 20, minimumRequired: 200, sufficient: false } })),
    /requires a sufficient sample/,
  )
})

test('assertNoFalseSuccessClaim rejects a success claim on an abstaining EV', () => {
  assert.throws(
    () => assertNoFalseSuccessClaim(section({ ev: { status: 'ABSTAIN_INSUFFICIENT_OUTCOMES', netEvAfterCostsMinor: null } })),
    /requires a READY EV, not ABSTAIN_INSUFFICIENT_OUTCOMES/,
  )
})

test('assertNoFalseSuccessClaim rejects a success claim under DRIFT_HIGH', () => {
  assert.throws(() => assertNoFalseSuccessClaim(section({ driftStatus: 'DRIFT_HIGH' })), /never valid under DRIFT_HIGH/)
})

test('assertNoFalseSuccessClaim accepts a success claim under DRIFT_WARNING', () => {
  assert.doesNotThrow(() => assertNoFalseSuccessClaim(section({ driftStatus: 'DRIFT_WARNING' })))
})

test('assertNoFalseSuccessClaim rejects a success claim on a SHADOW decision', () => {
  const s = section({ decision: { promotion: { decision: 'SHADOW', reasons: ['no worse on net EV'] }, rollback: null } })
  assert.throws(() => assertNoFalseSuccessClaim(s), /requires a PROMOTE decision, not SHADOW/)
})

test('assertNoFalseSuccessClaim rejects a success claim on a BLOCKED_NO_REAL_DATA decision', () => {
  const s = section({ decision: { promotion: { decision: 'BLOCKED_NO_REAL_DATA', reasons: ['synthetic only'] }, rollback: null } })
  assert.throws(() => assertNoFalseSuccessClaim(s), /requires a PROMOTE decision, not BLOCKED_NO_REAL_DATA/)
})

test('assertNoFalseSuccessClaim rejects a success claim with no confidence interval', () => {
  assert.throws(() => assertNoFalseSuccessClaim(section({ netEvInterval: null })), /requires its net EV confidence interval/)
})

test('assertNoFalseSuccessClaim rejects a success claim whose interval includes zero', () => {
  assert.throws(
    () => assertNoFalseSuccessClaim(section({ netEvInterval: interval({ lower: 0 }) })),
    /includes zero or less is not a success claim/,
  )
})

test('assertNoFalseSuccessClaim rejects a success claim whose interval straddles zero despite a positive point estimate', () => {
  assert.throws(
    () => assertNoFalseSuccessClaim(section({ netEvInterval: interval({ lower: -300, point: 420, upper: 1100 }) })),
    /includes zero or less is not a success claim/,
  )
})

// --- simülasyon/gerçek karışımı yok ------------------------------------------------------------------------

test('assertNoProvenanceMixing accepts sections that all share one provenance', () => {
  const sections = [
    section({ engine: 'BIST', modelId: 'M1' }),
    section({ engine: 'US', modelId: 'M2' }),
    section({ engine: 'OPT', modelId: 'M3' }),
  ]
  assert.doesNotThrow(() => assertNoProvenanceMixing(sections))
})

test('assertNoProvenanceMixing accepts an all-synthetic report', () => {
  const sections = [
    section({ modelId: 'M1', provenance: 'SYNTHETIC_OR_UNAVAILABLE', verdict: 'NO_CLAIM' }),
    section({ modelId: 'M2', provenance: 'SYNTHETIC_OR_UNAVAILABLE', verdict: 'NO_CLAIM' }),
  ]
  assert.doesNotThrow(() => assertNoProvenanceMixing(sections))
})

test('assertNoProvenanceMixing rejects a report mixing real and synthetic sections', () => {
  const sections = [
    section({ modelId: 'M1', provenance: 'REAL_AUTHORIZED_SNAPSHOT' }),
    section({ modelId: 'M2', provenance: 'SYNTHETIC_OR_UNAVAILABLE', verdict: 'NO_CLAIM' }),
  ]
  assert.throws(
    () => assertNoProvenanceMixing(sections),
    /simulation and real data can never be mixed in one model report: REAL_AUTHORIZED_SNAPSHOT \+ SYNTHETIC_OR_UNAVAILABLE/,
  )
})

test('assertNoProvenanceMixing rejects a duplicate engine+modelId pair', () => {
  const sections = [section({ engine: 'BIST', modelId: 'M1' }), section({ engine: 'BIST', modelId: 'M1' })]
  assert.throws(() => assertNoProvenanceMixing(sections), /duplicate model report section for BIST::M1/)
})

test('assertNoProvenanceMixing accepts the same modelId under different engines', () => {
  const sections = [section({ engine: 'BIST', modelId: 'M1' }), section({ engine: 'US', modelId: 'M1' })]
  assert.doesNotThrow(() => assertNoProvenanceMixing(sections))
})

test('assertNoProvenanceMixing rejects an empty report', () => {
  assert.throws(() => assertNoProvenanceMixing([]), /requires at least one section/)
})

// --- Snapshot -----------------------------------------------------------------------------------------------

function baseInput(overrides: Partial<ModelReportSnapshotInput> = {}): ModelReportSnapshotInput {
  return { generatedAt: '2026-12-24T20:00:00Z', sections: [section()], ...overrides }
}

test('buildModelReportSnapshot builds a valid snapshot, derives provenance and never activates a model', () => {
  const snap = buildModelReportSnapshot(baseInput())
  assert.equal(snap.provenance, 'REAL_AUTHORIZED_SNAPSHOT')
  assert.equal(snap.modelActivationPerformed, false)
  assert.equal(snap.successClaimCount, 1)
})

test('buildModelReportSnapshot ignores a caller attempt to set modelActivationPerformed', () => {
  const snap = buildModelReportSnapshot({ ...baseInput(), modelActivationPerformed: true } as never)
  assert.equal(snap.modelActivationPerformed, false)
})

test('buildModelReportSnapshot counts only sections that actually claim success', () => {
  const input = baseInput({
    sections: [
      section({ modelId: 'M1' }),
      section({ modelId: 'M2', verdict: 'NO_CLAIM', driftStatus: 'DRIFT_HIGH' }),
      section({ modelId: 'M3', verdict: 'BLOCKED', decision: { promotion: { decision: 'BLOCKED_INCOMPLETE', reasons: ['locked OOS never reserved'] }, rollback: null } }),
    ],
  })
  const snap = buildModelReportSnapshot(input)
  assert.equal(snap.successClaimCount, 1)
  assert.equal(snap.sections.length, 3)
})

test('buildModelReportSnapshot rejects an invalid generatedAt', () => {
  assert.throws(() => buildModelReportSnapshot(baseInput({ generatedAt: 'never' })), /invalid generatedAt/)
})

test('buildModelReportSnapshot propagates the provenance-mixing rule', () => {
  const input = baseInput({
    sections: [section({ modelId: 'M1' }), section({ modelId: 'M2', provenance: 'SYNTHETIC_OR_UNAVAILABLE', verdict: 'NO_CLAIM' })],
  })
  assert.throws(() => buildModelReportSnapshot(input), /can never be mixed in one model report/)
})

test('buildModelReportSnapshot propagates the false-success rule', () => {
  const input = baseInput({ sections: [section({ driftStatus: 'DRIFT_HIGH' })] })
  assert.throws(() => buildModelReportSnapshot(input), /never valid under DRIFT_HIGH/)
})

test('buildModelReportSnapshot propagates the reasonless-decision rule', () => {
  const input = baseInput({ sections: [section({ verdict: 'NO_CLAIM', decision: { promotion: { decision: 'REJECT', reasons: [] }, rollback: null } })] })
  assert.throws(() => buildModelReportSnapshot(input), /must carry at least one reason/)
})

test('buildModelReportSnapshot propagates the sample/claim rule', () => {
  const input = baseInput({
    sections: [section({ verdict: 'NO_CLAIM', sample: { observationCount: 5, minimumRequired: 200, sufficient: false } })],
  })
  assert.throws(() => buildModelReportSnapshot(input), /insufficient sample can never carry a confidence interval/)
})

test('buildModelReportSnapshot accepts an all-synthetic report that claims nothing', () => {
  const input = baseInput({
    sections: [section({
      provenance: 'SYNTHETIC_OR_UNAVAILABLE',
      verdict: 'NO_CLAIM',
      decision: { promotion: { decision: 'BLOCKED_NO_REAL_DATA', reasons: ['no authorized real snapshot in this session'] }, rollback: null },
    })],
  })
  const snap = buildModelReportSnapshot(input)
  assert.equal(snap.provenance, 'SYNTHETIC_OR_UNAVAILABLE')
  assert.equal(snap.successClaimCount, 0)
})

test('buildModelReportSnapshot returns a deep copy (mutating input after build does not affect the result)', () => {
  const input = baseInput()
  const snap = buildModelReportSnapshot(input)
  input.sections[0].metrics.netEvAfterCosts = -1
  input.sections[0].netEvInterval!.lower = -999
  input.sections[0].sample.observationCount = 1
  input.sections[0].decision.promotion!.reasons.push('MUTATED')
  assert.equal(snap.sections[0].metrics.netEvAfterCosts, 420)
  assert.equal(snap.sections[0].netEvInterval!.lower, 120)
  assert.equal(snap.sections[0].sample.observationCount, 480)
  assert.deepEqual(snap.sections[0].decision.promotion!.reasons, ['beats champion on every predeclared metric'])
})
