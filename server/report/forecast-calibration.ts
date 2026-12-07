import type { MonitorCandidate } from '../../shared/monitor.ts'
import { baseCandleMs, sessionBounds } from '../backtest/replay-bars.ts'
import { localDay } from '../bist/calendar.ts'
import { adjacentSession } from '../monitor/calendar.ts'
import type { Prediction } from '../research/runtime.ts'
import type { V2CalibrationCandidate } from './v2-calibration.ts'

export function archivedForecastResult(candidate: MonitorCandidate | undefined,
  original: Prediction['original'], state: Prediction['state']): V2CalibrationCandidate['targetForecast'] {
  const plan = original.forecast.plan
  const saved = original.candidate
  const probability = plan?.point.target
  if (!candidate?.decision_id || original.retrospective || saved.decision_id !== candidate.decision_id ||
    saved.symbol !== candidate.symbol || saved.publishedAt !== candidate.publishedAt ||
    saved.entry !== candidate.entry || saved.stop !== candidate.stop || saved.target !== candidate.target ||
    !plan || probability == null || probability < 0 || probability > 1 || !Number.isFinite(probability) ||
    !['TARGET', 'STOP', 'TIMEOUT'].includes(state.status) || state.entry === null || state.entry <= 0) return
  const published = Date.parse(saved.publishedAt), created = Date.parse(original.created)
  const entered = Date.parse(state.entryAt ?? ''), exited = Date.parse(state.exitAt ?? '')
  const observed = Date.parse(state.resultObservedAt ?? '')
  if (![published, created, entered, exited, observed].every(Number.isFinite) ||
    published > created || created > entered || entered > exited || exited > observed) return
  const day = localDay(published)
  const session = sessionBounds(day)
  if (!session) return
  const firstBar = Math.max(session.open, Math.ceil(published / baseCandleMs) * baseCandleMs)
  const firstEntry = firstBar < session.end ? firstBar : Date.parse(adjacentSession(day, 1)?.openAt ?? '')
  if (!Number.isFinite(firstEntry) || created > firstEntry || !Number.isSafeInteger(plan.duration) ||
    plan.duration < 1 || original.forecast.followSessions !== plan.duration) return
  return { probability, observedAt: state.resultObservedAt!, target: state.status === 'TARGET', horizon: plan.duration }
}
