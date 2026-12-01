import type { BistAgentStatus, BistCandle, Timeframe } from '../../shared/bist.ts'
import type { AnalysisFrame } from '../../shared/strategy.ts'
import type { PeriodSlot, Schedule, Slot } from '../bist/calendar.ts'
import { localDay } from '../bist/calendar.ts'
import { combineOhlcv, malformedCandleReasons, storedCandleQualities, validateStoredCandle } from '../bist/candles.ts'

export interface Bar extends Slot {
  sourceAt: string
  receivedAt: string
  delaySeconds: number
  open: number
  high: number
  low: number
  close: number
  volume: number | null
  session: string
  sessionSize: number
  sessionIndex: number
  tickSize?: number
  aggressor?: BistCandle['aggressor']
}

export interface FrameInput {
  bars: Bar[]
  failure?: string
}

export type Frames = Record<AnalysisFrame, FrameInput>
const historyLimit: Record<AnalysisFrame, number> = { '15m': 1280, '30m': 640, '1h': 640, '4h': 640, '1d': 640, '1w': 640 }

export function sourceFailure(status: BistAgentStatus) {
  if (!status.provider || !storedCandleQualities.has(status.quality)) return `Veri Ajanı durumu ${status.quality}.`
  const reason = status.reasons.find((item) => malformedCandleReasons.includes(item))
  if (reason) return `Son kaynak turu geçersiz kayıt içeriyor (${reason}).`
}

const failure = (message: string): FrameInput => ({ bars: [], failure: message })
function sessionsOf(schedule: Schedule) {
  return new Map(schedule['1d'].flatMap((day) => day.bars.map((slot, i) =>
    [slot.start, { session: day.start, sessionSize: day.bars.length, sessionIndex: i }] as const)))
}

function nativeFrame(
  frame: Timeframe, rows: BistCandle[], schedule: Schedule, sessions: ReturnType<typeof sessionsOf>,
  provider: string, symbol: string, asOf: string, delaySeconds: number,
): FrameInput {
  const windows = schedule[frame]
  if (!windows.length) return failure('Doğrulanmış seans takviminde bu aralık yok.')
  if (!rows.length) return failure('Bu aralıkta kaynak mumu yok.')
  let previous = ''
  for (const row of rows) {
    if (row.start <= previous || !validateStoredCandle(row, provider, symbol, asOf)) {
      return failure('Mumlar bozuk, sırasız, yinelenen, açık veya karar anından sonraki veri içeriyor.')
    }
    previous = row.start
  }

  const covered = rows.filter((row) => row.start >= windows[0].start)
  if (!covered.length) return failure('Kayıtlar doğrulanmış takvim kapsamı dışında.')
  const latest = covered[covered.length - 1]
  const due = Date.parse(asOf) - (frame === '15m' ? delaySeconds * 1000 : 0)
  const expected = windows.filter((slot) => slot.start >= covered[0].start &&
    (slot.start <= latest.start || Date.parse(slot.end) <= due))
  if (expected.length !== covered.length || expected.some((slot, index) =>
    slot.start !== covered[index].start || slot.end !== covered[index].end)) {
    return failure('Seride takvime göre eksik, güncelliğini yitirmiş veya hatalı aralıkta mum var.')
  }
  if (new Set(covered.map(({ adjustment }) => adjustment)).size > 1) {
    return failure('Seride farklı fiyat düzeltme yöntemleri birlikte bulunuyor.')
  }

  return { bars: covered.map((row) => ({
    start: row.start, end: row.end, sourceAt: row.sourceAt, receivedAt: row.receivedAt, delaySeconds: row.delaySeconds,
    open: row.open, high: row.high, low: row.low, close: row.close, volume: row.volume,
    tickSize: row.tickSize, aggressor: row.aggressor,
    ...(sessions.get(row.start) ?? { session: row.start, sessionSize: 1, sessionIndex: 0 }),
  })) }
}

/** Start at each official continuous segment. Its closing bucket can be shorter. */
export function sessionBuckets(day: PeriodSlot, minutes: 30 | 60 | 240): Slot[][] {
  const result: Slot[][] = []
  let bucket: Slot[] = []
  for (const slot of day.bars) {
    const previous = bucket.at(-1)
    if (previous && (previous.end !== slot.start || Date.parse(slot.end) > Date.parse(bucket[0].start) + minutes * 60_000)) {
      result.push(bucket)
      bucket = []
    }
    bucket.push(slot)
  }
  if (bucket.length) result.push(bucket)
  return result
}

function aggregateFrame(base: FrameInput, schedule: Schedule, minutes: 30 | 60 | 240): FrameInput {
  if (base.failure) return base
  const raw = new Map(base.bars.map((bar) => [bar.start, bar]))
  const bars: Bar[] = []
  for (const day of schedule['1d']) {
    for (const bucket of sessionBuckets(day, minutes)) {
      const parts = bucket.flatMap((slot) => {
        const row = raw.get(slot.start)
        return row && row.end === slot.end ? [row] : []
      })
      if (parts.length !== bucket.length) continue
      const first = parts[0]
      const last = parts[parts.length - 1]
      const sourceAt = parts.reduce((latest, part) => part.sourceAt > latest ? part.sourceAt : latest, last.sourceAt)
      const receivedAt = parts.reduce((latest, part) => part.receivedAt > latest ? part.receivedAt : latest, last.receivedAt)
      if (!parts.every((part): part is Bar & { volume: number } => part.volume !== null)) {
        return failure('Birleştirilmiş mum bileşeninde doğrulanmış lot hacmi yok.')
      }
      const ohlcv = combineOhlcv(parts)
      if (!ohlcv) return failure('Birleştirilmiş mum hacmi geçersiz.')
      bars.push({
        ...first, ...ohlcv, end: last.end, sourceAt, receivedAt,
        delaySeconds: Math.floor((Date.parse(receivedAt) - Date.parse(sourceAt)) / 1000),
        tickSize: last.tickSize, aggressor: undefined,
      })
    }
  }
  return bars.length ? { bars } : failure('Bu aralık için eksiksiz ve kapanmış bir seans mumu oluşmadı.')
}

export function prepareFrames(input: {
  status: BistAgentStatus
  rows: BistCandle[]
  schedule?: Schedule
  symbol: string
  asOf: string
  documentedDelaySeconds: number
  nativeIntervals?: Timeframe[]
}): Frames {
  const frames: AnalysisFrame[] = ['15m', '30m', '1h', '4h', '1d', '1w']
  const clock = Date.parse(input.asOf)
  const date = Number.isFinite(clock) ? localDay(clock) : ''
  const problem = sourceFailure(input.status) ??
    (!date || !input.schedule || date < input.schedule.from || date > input.schedule.through
      ? 'Karar tarihi doğrulanmış BIST seans takvimi kapsamında değil.' : undefined)
  if (problem) return Object.fromEntries(frames.map((frame) => [frame, failure(problem)])) as unknown as Frames
  const schedule = input.schedule!
  const sessions = sessionsOf(schedule)
  const native = (frame: Timeframe) => input.nativeIntervals && !input.nativeIntervals.includes(frame) &&
    (frame === '15m' || !input.nativeIntervals.includes('15m')) ? failure('Kaynak bu mum aralığını sağlamıyor.') :
    nativeFrame(frame, input.rows.filter((row) => row.timeframe === frame), schedule, sessions,
      input.status.provider!, input.symbol, input.asOf, input.documentedDelaySeconds)
  const intraday = native('15m')
  const result = {
    '15m': intraday, '30m': aggregateFrame(intraday, schedule, 30),
    '1h': aggregateFrame(intraday, schedule, 60), '4h': aggregateFrame(intraday, schedule, 240),
    '1d': native('1d'), '1w': native('1w'),
  }
  for (const frame of frames) result[frame].bars = result[frame].bars.slice(-historyLimit[frame])
  return result
}
