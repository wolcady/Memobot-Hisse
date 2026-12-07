import type { BulletinOpinion } from '../../shared/bulletins.ts'
import type { MarketRegime } from '../../shared/monitor.ts'
import { combinedScore } from '../monitor/scoring.ts'
import type { DecisionModelObservation } from '../monitor/statistics-v2.ts'
import { technicalV2, technicalV2Version } from '../monitor/technical-v2.ts'
import { compareV2Thresholds } from './v2-calibration.ts'
import type { CalibrationThreshold, V2CalibrationCandidate } from './v2-calibration.ts'

export interface V2EvidenceCandidate extends V2CalibrationCandidate {
  regime: MarketRegime
  fundamentalScore: number
  opinion?: BulletinOpinion
  score: ReturnType<typeof technicalV2>
  observations: readonly DecisionModelObservation[]
}

type LinkIdentity = Pick<DecisionModelObservation,
  'strategyKey' | 'strategyVersion' | 'timeframe' | 'model' | 'modelVersion' | 'metric'>

export interface FrozenModelStudy {
  link: LinkIdentity
  regime: MarketRegime
  scoreVersion: string
  frozenAt: string
  holdoutFrom: string
  holdoutThrough: string
  threshold: CalibrationThreshold
  center: number
  scale: number
  direction: -1 | 1
  maximumPoints: number
}

function sameLink(expected: LinkIdentity, observed: LinkIdentity) {
  return expected.strategyKey === observed.strategyKey && expected.strategyVersion === observed.strategyVersion &&
    expected.timeframe === observed.timeframe && expected.model === observed.model &&
    expected.modelVersion === observed.modelVersion && expected.metric === observed.metric
}

const eligible = (row: V2EvidenceCandidate, threshold: CalibrationThreshold) =>
  row.v2Eligible === true && row.technicalScore >= threshold.technical && row.combinedScore >= threshold.combined

function compareScoring(rows: readonly V2EvidenceCandidate[], threshold: CalibrationThreshold, capacity: number,
  assessmentAt: string, adjusted: (row: V2EvidenceCandidate) => { technicalScore: number; combinedScore: number },
  freezeEligibility: boolean) {
  const candidates = rows.map(row => {
    const { technicalScore, combinedScore } = adjusted(row)
    return {
      ...row,
      baselineScore: row.combinedScore,
      baselineEligible: eligible(row, threshold),
      technicalScore,
      combinedScore,
      v2Eligible: freezeEligibility ? eligible(row, threshold) : row.v2Eligible === true,
    }
  })
  return compareV2Thresholds(candidates, [freezeEligibility ? { technical: 0, combined: 0 } : threshold], capacity, assessmentAt)[0]
}

export function compareV2ScoreFamilies(input: readonly V2EvidenceCandidate[], threshold: CalibrationThreshold,
  capacity: number, assessmentAt: string) {
  const rows = input.filter(row => eligible(row, threshold) && row.score.version === technicalV2Version)
  const families = new Set(rows.flatMap(row => row.score.accepted.map(item => item.family)))
  return [...families].sort().map(family => {
    const result = compareScoring(rows, threshold, capacity, assessmentAt, row => {
      const score = technicalV2(row.score.accepted.filter(item => item.family !== family), row.decisionAt)
      const { strategy, levels, market, liquidity } = score.breakdown
      const technicalScore = strategy + levels + market + liquidity
      return { technicalScore, combinedScore: combinedScore(row.fundamentalScore, technicalScore, row.opinion).value }
    }, true)
    return { family, pairedSessions: result.pairedSessions, fullScore: result.baseline, withoutFamily: result.technicalV2 }
  })
}

export function compareFrozenModel(input: readonly V2EvidenceCandidate[], study: FrozenModelStudy, capacity: number,
  assessmentAt: string) {
  const [frozen, from, through, assessed] = [study.frozenAt, study.holdoutFrom, study.holdoutThrough, assessmentAt].map(Date.parse)
  const blocked = (reason: string) => ({ status: 'BLOCKED' as const, blockers: [reason], comparison: null, modelObservations: 0 })
  if (![frozen, from, through, assessed].every(Number.isFinite) || !(frozen < from && from <= through && through <= assessed))
    return blocked('INVALID_HOLDOUT_WINDOW')
  if (study.scoreVersion !== technicalV2Version || !study.link || !study.threshold ||
    ![study.center, study.scale, study.maximumPoints, study.threshold.technical, study.threshold.combined].every(Number.isFinite) ||
    study.scale <= 0 || study.maximumPoints <= 0 || study.maximumPoints > 15 ||
    ![study.threshold.technical, study.threshold.combined].every(value => value >= 0 && value <= 100) ||
    (study.direction !== -1 && study.direction !== 1)) return blocked('INVALID_FROZEN_PARAMETERS')
  const rows = input.filter(row => row.regime === study.regime && row.score.version === study.scoreVersion &&
    Date.parse(row.decisionAt) >= from && Date.parse(row.decisionAt) <= through)

  let modelObservations = 0
  let knownModelOutcomes = 0
  const comparison = compareScoring(rows, study.threshold, capacity, assessmentAt, row => {
    const decided = Date.parse(row.decisionAt)
    const matching = row.observations.filter(item => {
      const source = Date.parse(item.sourceAt)
      const observed = Date.parse(item.observedAt)
      return sameLink(study.link, item) && !item.overlapsScore && Number.isFinite(item.value) &&
        source <= observed && observed <= decided && Number.isSafeInteger(item.sample) && item.sample > 0
    })
    const [observation] = matching
    if (!observation || matching.length !== 1 || row.score.accepted.some(item => item.family === observation.family ||
      item.component === 'statistics' && item.id.startsWith(observation.model + ' · ' + observation.metric + ' · '))) return row
    modelObservations++
    const outcomeAt = Date.parse(row.outcome?.observedAt ?? '')
    if (row.outcome && Number.isFinite(row.outcome.netR) && outcomeAt > decided && outcomeAt <= assessed) knownModelOutcomes++
    const effect = Math.max(-1, Math.min(1, study.direction * (observation.value - study.center) / study.scale))
    const adjusted = technicalV2([...row.score.accepted, {
      id: observation.model + ' · ' + observation.metric, family: observation.family, component: 'statistics',
      points: study.maximumPoints * effect, approved: true, sourceAt: observation.sourceAt, observedAt: observation.observedAt,
    }], row.decisionAt)
    const technicalScore = adjusted.total ?? row.technicalScore
    return { technicalScore, combinedScore: combinedScore(row.fundamentalScore, technicalScore, row.opinion).value }
  }, false)
  const { baseline, technicalV2: withModel } = comparison
  const blockers: string[] = []
  if (Math.min(knownModelOutcomes, baseline.resolved, withModel.resolved) < 30) blockers.push('INSUFFICIENT_TIMESTAMPED_OUTCOMES')
  if (baseline.unresolved || withModel.unresolved) blockers.push('UNRESOLVED_SELECTED_OUTCOMES')
  const capacityBySession = new Map<string, number>()
  for (const row of rows.filter(row => eligible(row, study.threshold))) {
    capacityBySession.set(row.session, Math.min(capacity, (capacityBySession.get(row.session) ?? 0) + 1))
  }
  const baselineCapacity = [...capacityBySession.values()].reduce((total, count) => total + count, 0)
  if (baseline.selections.length < baselineCapacity) blockers.push('REDUCED_PAIRED_CAPACITY')
  const original = new Set(baseline.selections)
  const replaced = withModel.selections.filter(id => !original.has(id)).length
  if (!replaced) blockers.push('NO_SELECTION_CHANGE')
  const netRGain = withModel.meanNetR === null || baseline.meanNetR === null ? null : withModel.meanNetR - baseline.meanNetR
  if (netRGain === null || netRGain <= 0) blockers.push('NET_R_GAIN_NOT_VERIFIED')
  if (baseline.drawdownR === null || withModel.drawdownR === null || withModel.drawdownR > baseline.drawdownR)
    blockers.push('DRAWDOWN_NOT_VERIFIED')
  return { status: blockers.length ? 'BLOCKED' as const : 'REVIEW_REQUIRED' as const, blockers, modelObservations,
    knownModelOutcomes, comparison, replaced, netRGain }
}
