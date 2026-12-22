export type EventKind = 'earnings' | 'dividend' | 'macro' | 'corporate-action'

export interface EventBar {
  at: string
  assetReturn: number
  marketReturn: number
}

export interface EventStudyInput {
  eventId: string
  kind: EventKind
  eventAt: string
  bars: readonly EventBar[]
  estimationBars: number
  horizonBars: number
  surprise?: { actual: number; consensus: number; consensusAt: string }
}

export interface EventStudyResult {
  eventId: string
  kind: EventKind
  eventAt: string
  estimation: { from: string; to: string; observations: number }
  eventWindow: { from: string; to: string; observations: number }
  alpha: number
  beta: number
  abnormalReturns: number[]
  car: number
  earningsSurprise: number | null
}

const finite = (value: number) => Number.isFinite(value)
const timestamp = (value: string) => {
  const result = Date.parse(value)
  if (!Number.isFinite(result) || new Date(result).toISOString() !== value) throw new Error('invalid UTC timestamp')
  return result
}

/** Market-model event study. Bars are ordered observations at one declared cadence. */
export function eventStudy(input: EventStudyInput): EventStudyResult {
  if (!input.eventId.trim() || !['earnings', 'dividend', 'macro', 'corporate-action'].includes(input.kind)) {
    throw new Error('invalid event identity')
  }
  if (!Number.isInteger(input.estimationBars) || input.estimationBars < 3 ||
      !Number.isInteger(input.horizonBars) || input.horizonBars < 1) throw new Error('invalid window length')
  const eventTime = timestamp(input.eventAt)
  if (!Array.isArray(input.bars) || input.bars.length < input.estimationBars + input.horizonBars) {
    throw new Error('insufficient observations')
  }
  let previous = -Infinity
  for (const bar of input.bars) {
    const at = timestamp(bar.at)
    if (at <= previous || !finite(bar.assetReturn) || !finite(bar.marketReturn) ||
        bar.assetReturn <= -1 || bar.marketReturn <= -1) throw new Error('invalid or unordered return bar')
    previous = at
  }

  // First bar at/after publication is the event bar; estimation ends strictly before it.
  const eventIndex = input.bars.findIndex((bar) => Date.parse(bar.at) >= eventTime)
  if (eventIndex < input.estimationBars || eventIndex < 0 ||
      eventIndex + input.horizonBars > input.bars.length) throw new Error('event windows unavailable')
  const estimation = input.bars.slice(eventIndex - input.estimationBars, eventIndex)
  const eventWindow = input.bars.slice(eventIndex, eventIndex + input.horizonBars)
  const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
  const meanMarket = mean(estimation.map((bar) => bar.marketReturn))
  const meanAsset = mean(estimation.map((bar) => bar.assetReturn))
  const variance = estimation.reduce((sum, bar) => sum + (bar.marketReturn - meanMarket) ** 2, 0)
  if (variance <= Number.EPSILON) throw new Error('market return variance is zero')
  const covariance = estimation.reduce((sum, bar) =>
    sum + (bar.marketReturn - meanMarket) * (bar.assetReturn - meanAsset), 0)
  const beta = covariance / variance
  const alpha = meanAsset - beta * meanMarket
  const abnormalReturns = eventWindow.map((bar) => bar.assetReturn - (alpha + beta * bar.marketReturn))

  let earningsSurprise: number | null = null
  if (input.surprise) {
    const consensusAt = timestamp(input.surprise.consensusAt)
    if (consensusAt > eventTime || !finite(input.surprise.actual) || !finite(input.surprise.consensus)) {
      throw new Error('consensus is not point-in-time eligible')
    }
    if (input.surprise.consensus !== 0) {
      earningsSurprise = (input.surprise.actual - input.surprise.consensus) / Math.abs(input.surprise.consensus)
    }
  }
  return {
    eventId: input.eventId, kind: input.kind, eventAt: input.eventAt,
    estimation: { from: estimation[0].at, to: estimation.at(-1)!.at, observations: estimation.length },
    eventWindow: { from: eventWindow[0].at, to: eventWindow.at(-1)!.at, observations: eventWindow.length },
    alpha, beta, abnormalReturns, car: abnormalReturns.reduce((sum, value) => sum + value, 0),
    earningsSurprise,
  }
}
