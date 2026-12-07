import { canonicalStrategyId, modelLinkCatalog, modelVersion } from '../../shared/models.ts'
import type { AnalysisFrame } from '../../shared/strategy.ts'
import type { TechnicalBaseline, TechnicalScore } from './scoring.ts'
import type { TechnicalV2Evidence } from './technical-v2.ts'

export interface StatisticQualification {
  strategyKey: string
  strategyVersion: string
  timeframe: AnalysisFrame
  model: string
  modelVersion: string
  metric: string
  center: number
  scale: number
  direction: 1 | -1
  maximumPoints: number
  validationCount: number
  netRSuperiority: number
  validationThrough: string
  approvedAt: string
  version: string
}

export interface DecisionModelObservation {
  strategyKey: string
  strategyVersion: string
  timeframe: AnalysisFrame
  model: string
  modelVersion: string
  metric: string
  value: number
  sample: number
  sourceAt: string
  observedAt: string
  family: string
  overlapsScore: boolean
}

export function comparisonStatisticalObservations(base: TechnicalBaseline, score: TechnicalScore,
  previousCloseAt: string, decisionAt: string, observationAt = base.receivedAt): DecisionModelObservation[] {
  const cutoff = Date.parse(decisionAt)
  const captured = Date.parse(observationAt ?? '')
  const closeAt = Date.parse(previousCloseAt)
  if (!observationAt || ![cutoff, captured, closeAt].every(Number.isFinite) ||
    closeAt > captured || captured > cutoff || base.bar.date !== previousCloseAt.slice(0, 10)) return []
  const rows: DecisionModelObservation[] = []
  for (const signal of base.signals.filter(item => score.signals.includes(item.id))) {
    const strategyKey = canonicalStrategyId(signal.id)
    const { strategy_version: strategyVersion, timeframe, candleClosedAt: sourceAt, conditions } = signal.evidence ?? {}
    const source = Date.parse(sourceAt ?? '')
    if (!strategyKey || !strategyVersion || !timeframe || timeframe === '1m' ||
      !sourceAt || !Number.isFinite(source) || source > closeAt) continue
    for (const observation of signal.observations ?? []) {
      const link = modelLinkCatalog.find(rule => rule.strategyKey === strategyKey && rule.model === observation.id &&
        rule.role === 'TECHNICAL' && rule.frames.includes(timeframe))
      if (!link || link.sampleMinimum == null || !Number.isSafeInteger(observation.sample) ||
        observation.sample < link.sampleMinimum || typeof observation.value !== 'number' || !Number.isFinite(observation.value)) continue
      const overlapsScore = link.family === 'MARKET_CONTEXT' || link.family === 'RELATIVE_STRENGTH' ||
        (link.family === 'TREND' && Boolean(conditions?.some(rule => /eğim|trend|ema/i.test(rule.label)))) ||
        (link.family === 'VOLATILITY' && Boolean(conditions?.some(rule => /atr|oynaklık|volatilite/i.test(rule.label))))
      rows.push({ strategyKey, strategyVersion, timeframe, model: observation.id, modelVersion,
        metric: observation.metric, value: observation.value, sample: observation.sample,
        sourceAt, observedAt: observationAt, family: link.family, overlapsScore })
    }
  }
  return rows
}

// A qualified entry pins the out-of-sample run and the specific version of the strategy.
export const approvedStatistics: readonly StatisticQualification[] = []

export function qualificationIsReady(item: StatisticQualification, cutoff: number) {
  const through = Date.parse(item.validationThrough)
  const approval = Date.parse(item.approvedAt)
  return [item.center, item.scale, item.maximumPoints, item.netRSuperiority, through, approval, cutoff].every(Number.isFinite) &&
    through < approval && approval <= cutoff && Boolean(item.version) && Number.isSafeInteger(item.validationCount) &&
    item.validationCount >= 30 && item.netRSuperiority > 0 && item.scale > 0 && item.maximumPoints > 0 &&
    item.maximumPoints <= 15 && (item.direction === 1 || item.direction === -1) && item.modelVersion === modelVersion &&
    modelLinkCatalog.some(rule => rule.strategyKey === item.strategyKey && rule.model === item.model &&
      rule.role === 'TECHNICAL' && rule.frames.includes(item.timeframe))
}

export function qualifiedStatisticalEvidence(base: TechnicalBaseline, score: TechnicalScore,
  sourceAt: string, decisionAt: string, qualifications = approvedStatistics, observationAt = base.receivedAt): TechnicalV2Evidence[] {
  if (!qualifications.length) return []
  const cutoff = Date.parse(decisionAt)
  const observations = comparisonStatisticalObservations(base, score, sourceAt, decisionAt, observationAt)
  const result: TechnicalV2Evidence[] = []
  for (const observation of observations) {
    if (observation.overlapsScore) continue
    for (const item of qualifications) {
      if (item.strategyKey !== observation.strategyKey || item.strategyVersion !== observation.strategyVersion ||
        item.timeframe !== observation.timeframe || item.modelVersion !== observation.modelVersion ||
        item.model !== observation.model || item.metric !== observation.metric || !qualificationIsReady(item, cutoff)) continue
      const effect = Math.max(-1, Math.min(1, item.direction * (observation.value - item.center) / item.scale))
      result.push({ id: item.model + ' · ' + observation.metric + ' · ' + item.version,
        family: observation.family, component: 'statistics', points: effect * item.maximumPoints, approved: true,
        sourceAt: observation.sourceAt, observedAt: observation.observedAt,
        observation: { value: observation.value, sample: observation.sample, version: item.version } })
    }
  }
  return result
}
