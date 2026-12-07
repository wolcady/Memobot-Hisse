import type { ReportCandle } from '../report/evidence.ts'
import { advance, initialState, terminal } from './tracking.ts'
import type { State } from './tracking.ts'
import type { Prediction } from './runtime.ts'
import { localDay } from '../bist/calendar.ts'
import { adjacentSession, sessionFor } from '../monitor/calendar.ts'
import { baseCandleMs, sessionBounds } from '../backtest/replay-bars.ts'

export const comparisonHorizons = [10, 15, 20] as const

interface ForwardPrices {
  candles(symbol: string, day: string): readonly ReportCandle[]
  close(symbol: string, day: string): number | undefined
  closeObservedAt?(symbol: string, day: string): string | undefined
}

type ForwardPrediction = Pick<Prediction, 'symbol'> & {
  original: Pick<Prediction['original'], 'candidate' | 'created' | 'retrospective' | 'settings'>
}

export function measureForwardHorizons(prediction: ForwardPrediction, cutoff: string, prices: ForwardPrices,
  horizons: readonly number[] = comparisonHorizons) {
  if (!horizons.length || horizons.some(horizon => !Number.isSafeInteger(horizon) || horizon < 1 || horizon > 30))
    throw new RangeError('Geçersiz karşılaştırma vadesi')
  const { original, symbol } = prediction
  const published = Date.parse(original.candidate.publishedAt)
  const created = Date.parse(original.created)
  const stopAt = Date.parse(cutoff)
  if (original.retrospective) return { kind: 'RETROSPECTIVE' } as const
  if (![published, created, stopAt].every(Number.isFinite) || created < published || created > stopAt) {
    return { kind: 'UNVERIFIED_TIMESTAMPS' } as const
  }
  const day = localDay(published)
  const session = sessionBounds(day)
  if (!session) return { kind: 'UNVERIFIED_TIMESTAMPS' } as const
  const firstBar = Math.max(session.open, Math.ceil(published / baseCandleMs) * baseCandleMs)
  const nextOpen = firstBar < session.end ? firstBar : Date.parse(adjacentSession(day, 1)?.openAt ?? '')
  if (!Number.isFinite(nextOpen) || created > nextOpen) return { kind: 'LATE_FORECAST' } as const
  const state: Record<number, State> = Object.fromEntries(horizons.map(horizon => [horizon, initialState()]))
  const lastObservation = new Map<number, number>()
  const finalDay = localDay(stopAt)
  for (let date = day; date && date <= finalDay; date = adjacentSession(date, 1)?.date ?? '') {
    const candles = prices.candles(symbol, date).filter(bar => {
      const knownAt = Date.parse(bar.observedAt), closed = Date.parse(bar.closedAt)
      return Number.isFinite(knownAt) && Number.isFinite(closed) && closed <= knownAt && knownAt <= stopAt
    }).sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    const close = prices.close(symbol, date)
    for (const horizon of horizons) {
      if (terminal.includes(state[horizon].status) || state[horizon].status === 'DATA') continue
      for (const bar of candles) {
        const before = state[horizon]
        state[horizon] = advance(before, original.candidate, original.settings, horizon, bar, close)
        if (state[horizon] !== before) {
          const knownAt = Math.max(lastObservation.get(horizon) ?? created, Date.parse(bar.observedAt))
          lastObservation.set(horizon, knownAt)
          if (terminal.includes(state[horizon].status)) {
            const closeAt = Date.parse(prices.closeObservedAt?.(symbol, date) ?? '')
            const resultAt = state[horizon].status === 'TIMEOUT' && prices.closeObservedAt ?
              Math.max(knownAt, closeAt) : knownAt
            if (Number.isFinite(resultAt) && resultAt <= stopAt) state[horizon].resultObservedAt = new Date(resultAt).toISOString()
          }
        }
        if (terminal.includes(state[horizon].status) || state[horizon].status === 'DATA') break
      }
      const end = Date.parse(sessionFor(date)?.closeAt ?? '')
      if (!terminal.includes(state[horizon].status) && end + baseCandleMs <= stopAt && date <= finalDay &&
        (date > day || nextOpen < (sessionBounds(date)?.end ?? 0)) &&
        (sessionBounds(date)?.end ?? Infinity) > (Date.parse(state[horizon].through ?? '') || -Infinity)) {
        state[horizon] = { ...state[horizon], status: 'DATA', reason: 'Tamamlanan seansın gözlemleri eksik' }
      }
    }
    if (horizons.every(horizon => terminal.includes(state[horizon].status) || state[horizon].status === 'DATA')) break
  }
  const paired = horizons.every(horizon => ['TARGET','STOP','TIMEOUT'].includes(state[horizon].status) && state[horizon].net !== null)
  return { kind: 'FORWARD', paired, states: horizons.map(horizon => ({ horizon, ...state[horizon] })) } as const
}
