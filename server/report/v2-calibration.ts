export interface V2CalibrationCandidate {
  session: string
  id: string
  symbol: string
  decisionAt: string
  baselineScore: number
  baselineEligible: boolean
  v2Eligible?: boolean
  technicalScore: number
  combinedScore: number
  memoryAdjustment: number
  targetForecast?: { probability: number; observedAt: string; target: boolean; horizon: number }
  outcome?: { observedAt: string; netR: number; target: boolean; status?: 'TARGET' | 'STOP' | 'TIMEOUT' }
}
export interface CalibrationThreshold { technical: number; combined: number }

const average = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null

export function compareV2Thresholds(
  input: readonly V2CalibrationCandidate[], thresholds: readonly CalibrationThreshold[], capacity: number,
  measurementAt: string,
) {
  const cutoff = Date.parse(measurementAt)
  if (!Number.isSafeInteger(capacity) || capacity < 1 || !Number.isFinite(cutoff)) throw new RangeError('Geçersiz kıyas kesiti')
  const sessions = new Map<string, V2CalibrationCandidate[]>()
  const seen = new Set<string>()
  for (const row of [...input].sort((a, b) => a.decisionAt.localeCompare(b.decisionAt) || a.id.localeCompare(b.id))) {
    const decided = Date.parse(row.decisionAt)
    if (!Number.isFinite(decided) || decided > cutoff || ![row.baselineScore, row.technicalScore, row.combinedScore,
      row.memoryAdjustment].every(Number.isFinite)) continue
    const key = row.session + '/' + row.symbol
    if (seen.has(key)) continue
    seen.add(key)
    const session = sessions.get(row.session) ?? []
    session.push(row)
    sessions.set(row.session, session)
  }
  const top = (rows: V2CalibrationCandidate[], score: (row: V2CalibrationCandidate) => number, count: number) =>
    [...rows].sort((a, b) => score(b) - score(a) || a.symbol.localeCompare(b.symbol) || a.id.localeCompare(b.id)).slice(0, count)
  function metrics(rows: V2CalibrationCandidate[]) {
    const resolved = rows.flatMap(row => {
      const outcome = row.outcome
      const observed = Date.parse(outcome?.observedAt ?? '')
      return outcome && observed > Date.parse(row.decisionAt) && observed <= cutoff && Number.isFinite(outcome.netR) ? [{
        netR: outcome.netR, target: outcome.target,
        observed, status: outcome.status, id: row.id,
      }] : []
    })
    const withProbability = rows.flatMap(row => {
      const forecast = row.targetForecast
      const observed = Date.parse(forecast?.observedAt ?? '')
      return forecast && observed > Date.parse(row.decisionAt) && observed <= cutoff &&
        Number.isFinite(forecast.probability) && forecast.probability >= 0 && forecast.probability <= 1 &&
        Number.isSafeInteger(forecast.horizon) && forecast.horizon > 0 ? [forecast] : []
    })
    let total = 0, peak = 0, drawdown = 0
    for (const row of resolved.sort((a, b) => a.observed - b.observed || a.id.localeCompare(b.id))) {
      total += row.netR
      peak = Math.max(peak, total)
      drawdown = Math.max(drawdown, peak - total)
    }
    const bySession = new Map<string, Set<string>>()
    for (const row of rows) {
      const selected = bySession.get(row.session) ?? new Set<string>()
      selected.add(row.symbol)
      bySession.set(row.session, selected)
    }
    let prior: Set<string> | null = null
    const changes: number[] = []
    for (const [, selected] of [...bySession].sort(([a], [b]) => a.localeCompare(b))) {
      if (prior) {
        const union = new Set([...prior, ...selected])
        const retained = [...selected].filter(symbol => prior!.has(symbol)).length
        changes.push(1 - retained / union.size)
      }
      prior = selected
    }
    const brier = (forecasts: NonNullable<V2CalibrationCandidate['targetForecast']>[]) =>
      average(forecasts.map(row => (row.probability - Number(row.target)) ** 2))
    const byHorizon = new Map<number, typeof withProbability>()
    for (const forecast of withProbability) {
      const group = byHorizon.get(forecast.horizon) ?? []
      group.push(forecast)
      byHorizon.set(forecast.horizon, group)
    }
    return { selections: rows.map(row => row.id), resolved: resolved.length, unresolved: rows.length - resolved.length,
      drawdownR: resolved.length ? drawdown : null, candidateChangeRate: average(changes),
      targetCount: resolved.filter(row => row.target).length,
      stopCount: resolved.filter(row => row.status === 'STOP').length,
      timeoutCount: resolved.filter(row => row.status === 'TIMEOUT').length,
      meanNetR: average(resolved.map(row => row.netR)), targetRate: average(resolved.map(row => Number(row.target))),
      brier: brier(withProbability), probabilityCount: withProbability.length,
      probabilityByHorizon: [...byHorizon].sort(([a], [b]) => a - b).map(([horizon, forecasts]) =>
        ({ horizon, count: forecasts.length, brier: brier(forecasts) })) }
  }
  return thresholds.map(threshold => {
    const old: V2CalibrationCandidate[] = [], v2: V2CalibrationCandidate[] = [], memory: V2CalibrationCandidate[] = []
    let pairedSessions = 0
    for (const [, rows] of [...sessions].sort(([a], [b]) => a.localeCompare(b))) {
      const eligible = rows.filter(row => row.v2Eligible !== false && row.technicalScore >= threshold.technical && row.combinedScore >= threshold.combined)
      const baseline = rows.filter(row => row.baselineEligible)
      const count = Math.min(capacity, eligible.length, baseline.length)
      if (!count) continue
      pairedSessions++
      old.push(...top(baseline, row => row.baselineScore, count))
      v2.push(...top(eligible, row => row.combinedScore, count))
      memory.push(...top(eligible, row => row.combinedScore + Math.max(-2, Math.min(2, row.memoryAdjustment)), count))
    }
    return { threshold, sessions: sessions.size, pairedSessions,
      baseline: metrics(old), technicalV2: metrics(v2), technicalV2WithMemory: metrics(memory) }
  })
}


type ThresholdResult = ReturnType<typeof compareV2Thresholds>[number]

export interface V2ReleaseStudy {
  source: 'timestamped-audit-holdout' | 'historical-reconstruction' | 'exploratory-audit'
  thresholdFrozenAt: string
  holdoutFrom: string
  holdoutThrough: string
  assessmentAt: string
  audits: number
  result: ThresholdResult
}

export function reviewV2Release(study: V2ReleaseStudy) {
  const { baseline, technicalV2 } = study.result
  const frozen = Date.parse(study.thresholdFrozenAt)
  const start = Date.parse(study.holdoutFrom)
  const end = Date.parse(study.holdoutThrough)
  const assessed = Date.parse(study.assessmentAt)
  const blockers: string[] = []
  if (study.source !== 'timestamped-audit-holdout') blockers.push('NO_VERIFIED_HOLDOUT')
  if (study.audits < 1 || !Number.isSafeInteger(study.audits)) blockers.push('NO_VERSIONED_AUDIT')
  if (![frozen, start, end, assessed].every(Number.isFinite) || !(frozen < start && start <= end && end <= assessed))
    blockers.push('THRESHOLD_NOT_FROZEN_BEFORE_HOLDOUT')
  if (baseline.resolved < 30 || technicalV2.resolved < 30) blockers.push('INSUFFICIENT_TIMESTAMPED_OUTCOMES')
  if (baseline.selections.length !== technicalV2.selections.length ||
      baseline.unresolved !== 0 || technicalV2.unresolved !== 0) blockers.push('UNEQUAL_OR_UNRESOLVED_SAMPLE')
  if (baseline.meanNetR === null || technicalV2.meanNetR === null ||
      technicalV2.meanNetR <= Math.max(0, baseline.meanNetR)) blockers.push('NET_R_GAIN_NOT_VERIFIED')
  if (baseline.drawdownR === null || technicalV2.drawdownR === null || technicalV2.drawdownR > baseline.drawdownR)
    blockers.push('DRAWDOWN_NOT_VERIFIED')
  return { status: blockers.length ? 'BLOCKED' as const : 'REVIEW_REQUIRED' as const,
    blockers, activeThreshold: null }
}
