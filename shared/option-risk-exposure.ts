/**
 * Pure options/equity exposure aggregation for caller-supplied snapshots.
 * No provider access, order path, persistence, or account inference is performed.
 */
export type OptionRight = 'CALL' | 'PUT'
export type PositionSide = 'LONG' | 'SHORT'
export type ExerciseStyle = 'AMERICAN' | 'EUROPEAN'

export interface UnderlyingEquityPosition {
  accountId: string
  positionId: string
  underlying: string
  shares: number
  markUsd: number
  observedAt: string
}

export interface OptionGreeksPerShare {
  /** Shares of underlying per one share of option premium. */
  delta: number
  /** Premium USD/share per underlying USD/share squared. */
  gamma: number
  /** Premium USD/share per calendar day. */
  thetaUsdPerSharePerDay: number
  /** Premium USD/share per 1.00 absolute volatility. */
  vegaUsdPerSharePerVolatility: number
}

export interface OptionPosition {
  accountId: string
  positionId: string
  contractId: string
  underlying: string
  right: OptionRight
  side: PositionSide
  quantity: number
  multiplier: number
  strikeUsd: number
  markPremiumUsdPerShare: number
  entryPremiumUsdPerShare: number
  entryAt: string
  spotUsd: number
  expiryDate: string
  exerciseStyle: ExerciseStyle
  quoteAt: string
  greeksAt: string
  greeksContractId: string
  greeksQuoteAt: string
  greeks: OptionGreeksPerShare
}

export interface OptionExposureRequest {
  accountId: string
  asOf: string
  maxEvidenceAgeMs: number
  expiryWarningDays: number
  equities: readonly UnderlyingEquityPosition[]
  options: readonly OptionPosition[]
}

export type ExerciseFlag = 'EXPIRED' | 'EXPIRY_TODAY' | 'EXPIRING_SOON' | 'IN_THE_MONEY' | 'AMERICAN_EARLY_EXERCISE'

export interface OptionPositionExposure {
  positionId: string
  contractId: string
  underlying: string
  underlyingSpotUsd: number
  signedDeltaEquivalentShares: number
  deltaExposureUsd: number
  gammaPnlUsdForOnePercentMove: number
  vegaUsdPerVolPoint: number
  thetaUsdPerDay: number
  premiumAtRiskUsd: number
  maximumLossUsd: number | null
  expiryDate: string
  daysToExpiry: number
  exerciseFlags: ExerciseFlag[]
}

export interface UnderlyingExposure {
  underlying: string
  equityShares: number
  equityExposureUsd: number
  optionDeltaEquivalentShares: number
  netDeltaEquivalentShares: number
  netDeltaExposureUsd: number
  grossAbsoluteDeltaExposureUsd: number
  gammaPnlUsdForOnePercentMove: number
  vegaUsdPerVolPoint: number
  thetaUsdPerDay: number
  premiumAtRiskUsd: number
  optionMaximumLossUsd: number | null
  exerciseFlags: ExerciseFlag[]
  overlap: boolean
}

export interface OptionExposureSnapshot {
  status: 'READY' | 'BLOCKED'
  accountId: string
  asOf: string
  reasons: string[]
  optionPositions: OptionPositionExposure[]
  underlyings: UnderlyingExposure[]
  totals: {
    netDeltaExposureUsd: number
    grossAbsoluteDeltaExposureUsd: number
    gammaPnlUsdForOnePercentMove: number
    vegaUsdPerVolPoint: number
    thetaUsdPerDay: number
    premiumAtRiskUsd: number
    optionMaximumLossUsd: number | null
  } | null
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const symbolPattern = /^[A-Z0-9][A-Z0-9.-]{0,14}$/
const signOf = (side: PositionSide): number => side === 'LONG' ? 1 : -1

function validTimestamp(value: string, asOfMs: number, maxAgeMs: number): boolean {
  const t = Date.parse(value)
  return Number.isFinite(t) && t <= asOfMs && asOfMs - t <= maxAgeMs
}

function dateMs(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const parsed = Date.parse(`${value}T00:00:00.000Z`)
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value ? parsed : null
}

function newYorkCalendarDay(epochMs: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(epochMs)
  const part = (type: string) => parts.find(item => item.type === type)?.value
  return Date.UTC(Number(part('year')), Number(part('month')) - 1, Number(part('day')))
}

function blocked(request: OptionExposureRequest, reasons: string[]): OptionExposureSnapshot {
  return {
    status: 'BLOCKED', accountId: request.accountId, asOf: request.asOf,
    reasons: [...new Set(reasons)], optionPositions: [], underlyings: [], totals: null,
  }
}

/**
 * Aggregates signed option Greeks with same-underlying equity positions.
 * American exercise is surfaced as a flag; the function never predicts assignment.
 * A short call has unbounded standalone max loss and therefore blocks this snapshot.
 */
export function evaluateOptionExposure(request: OptionExposureRequest): OptionExposureSnapshot {
  const reasons: string[] = []
  const asOfMs = Date.parse(request.asOf)
  if (!request.accountId || request.accountId.trim() !== request.accountId) reasons.push('ACCOUNT_ID_INVALID')
  if (!Number.isFinite(asOfMs)) reasons.push('AS_OF_INVALID')
  if (!finite(request.maxEvidenceAgeMs) || request.maxEvidenceAgeMs < 0) reasons.push('EVIDENCE_AGE_LIMIT_INVALID')
  if (!Number.isSafeInteger(request.expiryWarningDays) || request.expiryWarningDays < 0) reasons.push('EXPIRY_WARNING_INVALID')
  if (!Array.isArray(request.equities) || !Array.isArray(request.options)) reasons.push('POSITIONS_INVALID')
  if (reasons.length) return blocked(request, reasons)

  const ids = new Set<string>()
  const addId = (id: string) => {
    if (typeof id !== 'string' || id.length === 0 || ids.has(id)) reasons.push('POSITION_ID_INVALID_OR_DUPLICATE')
    else ids.add(id)
  }
  for (const p of request.equities) {
    addId(p.positionId)
    if (p.accountId !== request.accountId) reasons.push('POSITION_ACCOUNT_MISMATCH')
    if (!symbolPattern.test(p.underlying) || !finite(p.shares) || p.shares === 0 || !finite(p.markUsd) || p.markUsd <= 0) {
      reasons.push('EQUITY_POSITION_INVALID')
    }
    if (!validTimestamp(p.observedAt, asOfMs, request.maxEvidenceAgeMs)) reasons.push('EQUITY_MARK_STALE_FUTURE_OR_INVALID')
  }

  const optionPositions: OptionPositionExposure[] = []
  for (const p of request.options) {
    addId(p.positionId)
    if (p.accountId !== request.accountId) reasons.push('POSITION_ACCOUNT_MISMATCH')
    const expiryMs = dateMs(p.expiryDate)
    if (!symbolPattern.test(p.underlying) || !p.contractId || !['CALL', 'PUT'].includes(p.right) ||
      !['LONG', 'SHORT'].includes(p.side) || !Number.isSafeInteger(p.quantity) || p.quantity < 1 ||
      p.multiplier !== 100 || !finite(p.strikeUsd) || p.strikeUsd <= 0 ||
      !finite(p.markPremiumUsdPerShare) || p.markPremiumUsdPerShare < 0 ||
      !finite(p.entryPremiumUsdPerShare) || p.entryPremiumUsdPerShare < 0 ||
      !finite(p.spotUsd) || p.spotUsd <= 0 ||
      !expiryMs || !['AMERICAN', 'EUROPEAN'].includes(p.exerciseStyle)) reasons.push('OPTION_POSITION_INVALID')
    if (!Number.isFinite(Date.parse(p.entryAt)) || Date.parse(p.entryAt) > asOfMs) reasons.push('OPTION_ENTRY_FUTURE_OR_INVALID')
    if (p.greeksContractId !== p.contractId || p.greeksQuoteAt !== p.quoteAt) reasons.push('GREEKS_CONTRACT_OR_QUOTE_MISMATCH')
    if (!validTimestamp(p.quoteAt, asOfMs, request.maxEvidenceAgeMs)) reasons.push('OPTION_QUOTE_STALE_FUTURE_OR_INVALID')
    if (!validTimestamp(p.greeksAt, asOfMs, request.maxEvidenceAgeMs)) reasons.push('OPTION_GREEKS_STALE_FUTURE_OR_INVALID')
    const g = p.greeks
    if (!g || ![g.delta, g.gamma, g.thetaUsdPerSharePerDay, g.vegaUsdPerSharePerVolatility].every(finite) ||
      Math.abs(g.delta) > 1 || g.gamma < 0 || g.vegaUsdPerSharePerVolatility < 0 ||
      (p.right === 'CALL' && g.delta < 0) || (p.right === 'PUT' && g.delta > 0)) reasons.push('OPTION_GREEKS_INVALID')
    if (p.side === 'SHORT' && p.right === 'CALL') reasons.push('UNBOUNDED_SHORT_CALL_MAX_LOSS')
    if (reasons.length) continue

    const side = signOf(p.side)
    const signedContracts = side * p.quantity
    const spotShock = p.spotUsd * 0.01
    const premiumAtRiskUsd = p.side === 'LONG' ? p.entryPremiumUsdPerShare * p.multiplier * p.quantity : 0
    const maximumLossUsd = p.side === 'LONG'
      ? premiumAtRiskUsd
      : Math.max(0, p.strikeUsd - p.entryPremiumUsdPerShare) * p.multiplier * p.quantity
    const daysToExpiry = Math.floor((expiryMs! - newYorkCalendarDay(asOfMs)) / 86_400_000)
    const inTheMoney = p.right === 'CALL' ? p.spotUsd > p.strikeUsd : p.spotUsd < p.strikeUsd
    const flags: ExerciseFlag[] = []
    if (daysToExpiry < 0) flags.push('EXPIRED')
    if (daysToExpiry === 0) flags.push('EXPIRY_TODAY')
    if (daysToExpiry >= 0 && daysToExpiry <= request.expiryWarningDays) flags.push('EXPIRING_SOON')
    if (inTheMoney) flags.push('IN_THE_MONEY')
    if (p.exerciseStyle === 'AMERICAN' && inTheMoney && daysToExpiry > 0) flags.push('AMERICAN_EARLY_EXERCISE')
    if (daysToExpiry < 0) reasons.push('OPTION_EXPIRED_POSITION')

    optionPositions.push({
      positionId: p.positionId,
      contractId: p.contractId,
      underlying: p.underlying,
      underlyingSpotUsd: p.spotUsd,
      signedDeltaEquivalentShares: signedContracts * p.multiplier * g.delta,
      deltaExposureUsd: signedContracts * p.multiplier * g.delta * p.spotUsd,
      gammaPnlUsdForOnePercentMove: signedContracts * p.multiplier * 0.5 * g.gamma * spotShock * spotShock,
      vegaUsdPerVolPoint: signedContracts * p.multiplier * g.vegaUsdPerSharePerVolatility / 100,
      thetaUsdPerDay: signedContracts * p.multiplier * g.thetaUsdPerSharePerDay,
      premiumAtRiskUsd,
      maximumLossUsd,
      expiryDate: p.expiryDate,
      daysToExpiry,
      exerciseFlags: flags,
    })
  }
  if (reasons.length) return blocked(request, reasons)

  const underlyingIds = new Set([...request.equities.map(p => p.underlying), ...optionPositions.map(p => p.underlying)])
  const underlyings = [...underlyingIds].sort().map(underlying => {
    const equities = request.equities.filter(p => p.underlying === underlying)
    const options = optionPositions.filter(p => p.underlying === underlying)
    const equityShares = equities.reduce((sum, p) => sum + p.shares, 0)
    // Equity marks within one underlying must agree for a single coherent snapshot.
    if (equities.some(p => p.markUsd !== equities[0]?.markUsd)) reasons.push('EQUITY_MARK_MISMATCH')
    const equityExposureUsd = equities.reduce((sum, p) => sum + p.shares * p.markUsd, 0)
    const optionDeltaEquivalentShares = options.reduce((sum, p) => sum + p.signedDeltaEquivalentShares, 0)
    const netDeltaEquivalentShares = equityShares + optionDeltaEquivalentShares
    const spot = options[0]?.underlyingSpotUsd ?? equities[0]?.markUsd ?? 0
    if (options.some(p => Math.abs(p.underlyingSpotUsd - spot) > 1e-8) ||
      (equities.length > 0 && Math.abs(equities[0]!.markUsd - spot) > 1e-8)) {
      reasons.push('OPTION_SPOT_MISMATCH')
    }
    const grossAbsoluteDeltaExposureUsd = Math.abs(equityExposureUsd) + options.reduce((sum, p) => sum + Math.abs(p.deltaExposureUsd), 0)
    return {
      underlying,
      equityShares,
      equityExposureUsd,
      optionDeltaEquivalentShares,
      netDeltaEquivalentShares,
      netDeltaExposureUsd: equityExposureUsd + options.reduce((sum, p) => sum + p.deltaExposureUsd, 0),
      grossAbsoluteDeltaExposureUsd,
      gammaPnlUsdForOnePercentMove: options.reduce((sum, p) => sum + p.gammaPnlUsdForOnePercentMove, 0),
      vegaUsdPerVolPoint: options.reduce((sum, p) => sum + p.vegaUsdPerVolPoint, 0),
      thetaUsdPerDay: options.reduce((sum, p) => sum + p.thetaUsdPerDay, 0),
      premiumAtRiskUsd: options.reduce((sum, p) => sum + p.premiumAtRiskUsd, 0),
      optionMaximumLossUsd: options.reduce<number | null>((sum, p) => sum === null || p.maximumLossUsd === null ? null : sum + p.maximumLossUsd, 0),
      exerciseFlags: [...new Set(options.flatMap(p => p.exerciseFlags))].sort() as ExerciseFlag[],
      overlap: equities.length > 0 && options.length > 0,
    }
  })
  if (reasons.length) return blocked(request, reasons)
  const total = (key: keyof UnderlyingExposure) => underlyings.reduce((sum, p) => sum + (p[key] as number), 0)
  const optionMaximumLossUsd = underlyings.reduce<number | null>((sum, p) => sum === null || p.optionMaximumLossUsd === null ? null : sum + p.optionMaximumLossUsd, 0)
  return {
    status: 'READY', accountId: request.accountId, asOf: request.asOf, reasons: [],
    optionPositions,
    underlyings,
    totals: {
      netDeltaExposureUsd: total('netDeltaExposureUsd'),
      grossAbsoluteDeltaExposureUsd: total('grossAbsoluteDeltaExposureUsd'),
      gammaPnlUsdForOnePercentMove: total('gammaPnlUsdForOnePercentMove'),
      vegaUsdPerVolPoint: total('vegaUsdPerVolPoint'),
      thetaUsdPerDay: total('thetaUsdPerDay'),
      premiumAtRiskUsd: total('premiumAtRiskUsd'),
      optionMaximumLossUsd,
    },
  }
}
