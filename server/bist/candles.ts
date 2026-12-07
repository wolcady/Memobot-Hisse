import type { BistCandle, BistInstrument, QualityStatus, ReasonCode, Timeframe } from '../../shared/bist.ts'
import { utcTime } from './calendar.ts'
import type { PeriodSlot, Slot } from './calendar.ts'
import { DataFailure, object } from './provider.ts'

interface InputSeries {
  instrument: BistInstrument
  slots: Map<string, Slot>
}

export const validCandlePrice = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1e9

export function combineOhlcv(series: Pick<BistCandle, 'open' | 'high' | 'low' | 'close' | 'volume'>[]) {
  if (!series.length) return undefined
  const volume = series.reduce((total, bar) => total + bar.volume, 0)
  if (!Number.isSafeInteger(volume)) return undefined
  return {
    open: series[0].open, high: Math.max(...series.map(bar => bar.high)),
    low: Math.min(...series.map(bar => bar.low)), close: series[series.length - 1].close, volume,
  }
}

export function isTradeSide(value: unknown, volume: number): value is NonNullable<BistCandle['aggressor']> {
  if (!value || typeof value !== 'object') return false
  const { source, buyVolume, sellVolume } = value as NonNullable<BistCandle['aggressor']>
  return source === 'TRADE_SIDE' && Number.isSafeInteger(buyVolume) && Number.isSafeInteger(sellVolume) &&
    buyVolume >= 0 && sellVolume >= 0 && buyVolume + sellVolume === volume
}

export const storedCandleQualities = new Set<QualityStatus>([
  'READY', 'EOD_ONLY', 'DELAYED_15M', 'PARTIAL', 'INSUFFICIENT_HISTORY',
  'INSUFFICIENT_GRANULARITY', 'CORPORATE_ACTION_UNVERIFIED',
])
export const malformedCandleReasons = ['DUPLICATE_CANDLE', 'OUT_OF_ORDER', 'INVALID_CANDLE', 'FUTURE_TIMESTAMP', 'SCHEMA_ERROR']

export function validateStoredCandle(row: BistCandle, provider: string, symbol: string, asOf: string) {
  try {
    const { start, end, sourceAt, receivedAt, publishedAt } = row
    if ([start, end, sourceAt, receivedAt, ...(publishedAt === undefined ? [] : [publishedAt])]
      .some((timestamp) => utcTime(timestamp) !== timestamp)) return false
    return row.market === 'BIST' && row.assetType === 'equity' && row.currency === 'TRY' &&
      row.instrument?.symbol === symbol && row.provider === provider && row.closed === true &&
      start < end && end <= sourceAt && sourceAt <= receivedAt && receivedAt <= asOf &&
      (!publishedAt || (sourceAt <= publishedAt && publishedAt <= receivedAt)) &&
      Number.isSafeInteger(row.delaySeconds) && row.delaySeconds === Math.floor((Date.parse(receivedAt) - Date.parse(sourceAt)) / 1000) &&
      [row.open, row.high, row.low, row.close].every(validCandlePrice) && row.low <= Math.min(row.open, row.close) &&
      row.high >= Math.max(row.open, row.close) && Number.isSafeInteger(row.volume) && row.volume >= 0 &&
      storedCandleQualities.has(row.quality) && !row.reasons.some((reason) =>
        malformedCandleReasons.includes(reason) || reason === 'CORPORATE_ACTION_UNADJUSTED') &&
      (row.tickSize === undefined || validCandlePrice(row.tickSize)) &&
      (row.aggressor === undefined || isTradeSide(row.aggressor, row.volume))
  } catch {
    return false
  }
}

function fromPayload(
  raw: Record<string, unknown>, slot: Slot, instrument: BistInstrument, timeframe: Timeframe,
  provider: string, receivedAt: string, documentedDelaySeconds: number,
): BistCandle | undefined {
  const end = utcTime(raw.end)
  const sourceAt = utcTime(raw.sourceAt)
  const publishedAt = raw.publishedAt === undefined ? undefined : utcTime(raw.publishedAt)
  const { open, high, low, close, volume, closed, adjustment, corporateActionsVerified, corporateActionAffectsSeries, tickSize, aggressor } = raw

  if (sourceAt > receivedAt || (publishedAt && publishedAt > receivedAt) || (closed === true && end > receivedAt)) {
    throw new DataFailure('FUTURE_TIMESTAMP')
  }
  if (end !== slot.end || typeof closed !== 'boolean' ||
    (publishedAt && publishedAt < sourceAt) || !validCandlePrice(open) || !validCandlePrice(high) || !validCandlePrice(low) || !validCandlePrice(close) ||
    high < Math.max(open, close) || low > Math.min(open, close) ||
    typeof volume !== 'number' || !Number.isSafeInteger(volume) || volume < 0 ||
    (tickSize !== undefined && !validCandlePrice(tickSize)) ||
    (aggressor !== undefined && !isTradeSide(aggressor, volume)) ||
    (adjustment !== 'RAW' && adjustment !== 'ADJUSTED' && adjustment !== 'UNKNOWN') ||
    typeof corporateActionsVerified !== 'boolean' ||
    (corporateActionAffectsSeries !== undefined && typeof corporateActionAffectsSeries !== 'boolean') ||
    (corporateActionsVerified && typeof corporateActionAffectsSeries !== 'boolean')) {
    throw new DataFailure('INVALID_CANDLE')
  }
  if (!closed) return undefined
  if (sourceAt < end) throw new DataFailure('INVALID_CANDLE')

  const delaySeconds = Math.floor((Date.parse(receivedAt) - Date.parse(sourceAt)) / 1000)
  const shownDelay = publishedAt ? Math.floor((Date.parse(publishedAt) - Date.parse(sourceAt)) / 1000) : undefined
  const confirmedDelay = timeframe === '15m' && documentedDelaySeconds === 900 && shownDelay === 900 && delaySeconds >= 900
  const mode = timeframe !== '15m' ? 'EOD_ONLY' : confirmedDelay ? 'DELAYED_15M' : 'INTRADAY'
  const unadjusted = adjustment === 'RAW' && corporateActionAffectsSeries === true
  const unverified = adjustment === 'UNKNOWN' || !corporateActionsVerified
  const reasons: ReasonCode[] = []
  if (timeframe === '15m' && !confirmedDelay) reasons.push('DELAY_UNVERIFIED')
  if (unverified) reasons.push('CORPORATE_ACTION_UNVERIFIED')
  if (unadjusted) reasons.push('CORPORATE_ACTION_UNADJUSTED')
  return {
    market: 'BIST', assetType: 'equity', currency: 'TRY', instrument, timeframe, provider, mode,
    start: slot.start, end, sourceAt, publishedAt, receivedAt, delaySeconds, open, high, low, close, volume, closed,
    tickSize, aggressor: isTradeSide(aggressor, volume) ? {
      source: 'TRADE_SIDE', buyVolume: aggressor.buyVolume, sellVolume: aggressor.sellVolume,
    } : undefined,
    adjustment, corporateActionsVerified, corporateActionAffectsSeries, origin: 'native',
    quality: unverified ? 'CORPORATE_ACTION_UNVERIFIED' : unadjusted ? 'PARTIAL' : mode === 'INTRADAY' ? 'READY' : mode,
    reasons,
  }
}

export function normalizeCandles(
  input: unknown[], requested: Map<string, InputSeries>, timeframe: Timeframe, provider: string,
  receivedAt: string, documentedDelaySeconds: number,
) {
  const data: BistCandle[] = []
  const reasons = new Set<ReasonCode>()
  const seen = new Set<string>()
  const previous = new Map<string, string>()
  let invalid = 0

  for (const inputRow of input) {
    try {
      const raw = object(inputRow)
      if (typeof raw.symbol !== 'string' || raw.timeframe !== timeframe ||
        (raw.market !== undefined && raw.market !== 'BIST') ||
        (raw.assetType !== undefined && raw.assetType !== 'equity') ||
        (raw.currency !== undefined && raw.currency !== 'TRY')) throw new DataFailure('SCHEMA_ERROR')
      const series = requested.get(raw.symbol)
      const start = utcTime(raw.start)
      if (start > receivedAt) throw new DataFailure('FUTURE_TIMESTAMP')
      const slot = series?.slots.get(start)
      if (!series || !slot) {
        if (series && raw.closed === false) continue
        throw new DataFailure('INVALID_CANDLE')
      }
      const candle = fromPayload(raw, slot, series.instrument, timeframe, provider, receivedAt, documentedDelaySeconds)
      if (!candle) continue
      const key = `${raw.symbol}:${start}`
      if (seen.has(key)) {
        reasons.add('DUPLICATE_CANDLE')
        continue
      }
      if ((previous.get(raw.symbol) ?? '') > start) reasons.add('OUT_OF_ORDER')
      previous.set(raw.symbol, start)
      seen.add(key)
      data.push(candle)
    } catch (error) {
      invalid++
      reasons.add(error instanceof DataFailure ? error.code : 'SCHEMA_ERROR')
      reasons.add('INVALID_CANDLE')
    }
  }
  return { data, reasons, invalid }
}

export function aggregate(
  bars: Map<string, BistCandle>, period: PeriodSlot, timeframe: '1d' | '1w',
): BistCandle | undefined {
  const series: BistCandle[] = []
  for (const slot of period.bars) {
    const bar = bars.get(slot.start)
    if (!bar || !bar.closed || bar.end !== slot.end || bar.timeframe !== '15m') return
    series.push(bar)
  }
  const first = series[0]
  const last = series[series.length - 1]
  if (!first || series.some((bar) => bar.instrument.symbol !== first.instrument.symbol ||
    bar.provider !== first.provider || bar.adjustment !== first.adjustment ||
    (bar.corporateActionAffectsSeries && bar.adjustment !== 'ADJUSTED'))) return
  const ohlcv = combineOhlcv(series)
  if (!ohlcv) return
  const sourceAt = series.reduce((latest, bar) => bar.sourceAt > latest ? bar.sourceAt : latest, last.sourceAt)
  const receivedAt = series.reduce((latest, bar) => bar.receivedAt > latest ? bar.receivedAt : latest, last.receivedAt)
  const reasons = [...new Set(series.flatMap((bar) => bar.reasons))]
  const corporateActionsVerified = series.every((bar) => bar.corporateActionsVerified)
  return {
    ...first, ...ohlcv, timeframe, start: period.start, end: period.end,
    tickSize: last.tickSize, aggressor: undefined,
    publishedAt: undefined, sourceAt, receivedAt, delaySeconds: Math.floor((Date.parse(receivedAt) - Date.parse(sourceAt)) / 1000),
    corporateActionsVerified, corporateActionAffectsSeries: corporateActionsVerified
      ? series.some((bar) => bar.corporateActionAffectsSeries) : undefined,
    origin: 'aggregate', mode: series.every((bar) => bar.mode === 'DELAYED_15M') ? 'DELAYED_15M' : 'INTRADAY',
    quality: reasons.includes('CORPORATE_ACTION_UNVERIFIED') ? 'CORPORATE_ACTION_UNVERIFIED' : 'READY', reasons,
  }
}
