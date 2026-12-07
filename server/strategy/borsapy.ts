import { initialBistStatus } from '../../shared/bist.ts'
import type { BistAgentStatus, BistUniverse, QualityStatus } from '../../shared/bist.ts'
import type { BorsapyHistory, BorsapyStatus } from '../../shared/borsapy.ts'
import type { MarketCandle } from '../../shared/market-candles.ts'
import { iso, localDay, monday } from '../bist/calendar.ts'
import { borsapyDelayMinutes } from '../monitor/borsapy.ts'
import { adjacentSession, calendarKnown, sessionFor, weekEnd } from '../monitor/calendar.ts'
import type { DailyBar } from '../monitor/source.ts'
import type { Bar, FrameInput, Frames } from './data.ts'

const delaySeconds = borsapyDelayMinutes * 60
const delay = delaySeconds * 1_000
const quarterHour = 15 * 60_000
const historyLimit = 240
const empty = (failure: string): FrameInput => ({ bars: [], failure })

function validPrices(row: DailyBar | MarketCandle) {
  return [row.open, row.high, row.low, row.close].every(Number.isFinite) && row.low > 0 &&
    row.low <= Math.min(row.open, row.close) && row.high >= Math.max(row.open, row.close)
}

const validLots = (volume: number | null): volume is number =>
  volume !== null && Number.isSafeInteger(volume) && volume >= 0

export function latestClosedDaily(at: number) {
  const day = localDay(at)
  if (!calendarKnown(day)) return null
  const session = sessionFor(day)
  return session && Date.parse(session.closeAt) + delay <= at ? session : adjacentSession(day, -1)
}

function weeklyBars(daily: Bar[]): Bar[] {
  const weeks = new Map<string, Bar[]>()
  for (const bar of daily) {
    const week = monday(bar.session)
    const entries = weeks.get(week)
    if (entries) entries.push(bar)
    else weeks.set(week, [bar])
  }
  const weekly: Bar[] = []
  for (const [week, days] of weeks) {
    const first = days[0]
    const last = days.at(-1)!
    const prior = adjacentSession(first.session, -1)
    // A truncated first week and the current, still-open week supply no weekly bar.
    if (!prior || monday(prior.date) === week || !weekEnd(last.session)) continue
    const lots = days.map(day => day.volume)
    const volume = lots.every(validLots) ? lots.reduce((sum, value) => sum + value, 0) : null
    weekly.push({ open: first.open, high: Math.max(...days.map(day => day.high)), low: Math.min(...days.map(day => day.low)),
      close: last.close, volume: validLots(volume) ? volume : null, start: first.start, end: last.end, sourceAt: last.sourceAt,
      receivedAt: last.receivedAt, delaySeconds, session: week, sessionSize: 1, sessionIndex: 0 })
  }
  return weekly
}

export function closeFrames(rows: DailyBar[], through: string, receivedAt: string, limit = historyLimit): Frames {
  const intraday = empty('Bu değerlendirmede seans içi mum kullanılmadı.')
  const frames: Frames = {
    '15m': intraday, '30m': intraday, '1h': intraday, '4h': intraday,
    '1d': empty('Son işlem seansına ait doğrulanmış kapanış verisi bulunamadı.'),
    '1w': empty('Takvimle doğrulanabilen tamamlanmış haftalık mum yok.'),
  }
  const received = Date.parse(receivedAt)
  if (!Number.isFinite(received)) return frames
  const byDate = new Map<string, DailyBar | null>()
  for (const row of rows) {
    if (row.date <= through) byDate.set(row.date, byDate.has(row.date) ? null : row)
  }
  const descending: Bar[] = []
  let session = /^\d{4}-\d\d-\d\d$/.test(through) && sessionFor(through)
  while (session && descending.length < limit) {
    const row = byDate.get(session.date)
    if (!row || !validPrices(row) || Date.parse(session.closeAt) + delay > received) break
    const later = descending.at(-1)
    // The feed does not identify changes in adjustment basis. Keep only the continuous tail.
    if (later && Math.abs(later.open / row.close - 1) > 0.2) break
    descending.push({ open: row.open, high: row.high, low: row.low, close: row.close,
      volume: validLots(row.volume) ? row.volume : null,
      start: session.openAt, end: session.closeAt, sourceAt: session.closeAt, receivedAt, delaySeconds,
      session: session.date, sessionIndex: 0, sessionSize: 1 })
    session = adjacentSession(session.date, -1)
  }
  if (descending.length) frames['1d'] = { bars: descending.reverse() }
  const weekly = weeklyBars(frames['1d'].bars)
  if (weekly.length) frames['1w'] = { bars: weekly }
  return frames
}

function intradayFrame(rows: MarketCandle[], symbol: string, at: number, receivedAt: string): FrameInput {
  const received = Date.parse(receivedAt)
  const day = localDay(at)
  if (!calendarKnown(day) || !Number.isFinite(received)) return empty('Bu tarih için seans saati doğrulanamadı.')
  const byStart = new Map<number, MarketCandle | null>()
  for (const row of rows) {
    const start = Date.parse(row.start)
    if (row.symbol === symbol && Number.isFinite(start)) byStart.set(start, byStart.has(start) ? null : row)
  }
  const descending: Bar[] = []
  const cutoff = Math.min(received, at) - delay
  let session = sessionFor(day) ?? adjacentSession(day, -1)
  while (session && descending.length < historyLimit) {
    const open = Date.parse(session.openAt)
    const end = Date.parse(session.continuousEndAt)
    const sessionSize = Math.floor((end - open) / quarterHour)
    const closed = Math.min(sessionSize, Math.floor((cutoff - open) / quarterHour))
    for (let index = closed - 1; index >= 0 && descending.length < historyLimit; index--) {
      const start = open + index * quarterHour
      const row = byStart.get(start)
      if (!row || !validPrices(row) || !validLots(row.volume)) {
        return descending.length ? { bars: descending.reverse() } :
          empty('Beklenen son 15 dakikalık kapanmış mum kaynakta doğrulanamadı.')
      }
      const closedAt = iso(start + quarterHour)
      descending.push({ open: row.open, high: row.high, low: row.low, close: row.close, volume: row.volume,
        start: iso(start), end: closedAt, sourceAt: closedAt, receivedAt, delaySeconds,
        session: session.openAt, sessionIndex: index, sessionSize })
    }
    session = adjacentSession(session.date, -1)
  }
  return descending.length ? { bars: descending.reverse() } : empty('Kapanmış 15 dakikalık mum bulunamadı.')
}

export function borsapyQuality(status: BorsapyStatus): QualityStatus {
  switch (status) {
    case 'READY': return 'DELAYED_15M'
    case 'NO_DATA': return 'INSUFFICIENT_HISTORY'
    case 'BUSY': return 'REFRESHING'
    case 'RUNTIME_MISSING':
    case 'SOURCE_NOT_CONFIGURED': return 'SOURCE_NOT_CONFIGURED'
    case 'RATE_LIMITED':
    case 'PARTIAL':
    case 'STALE':
    case 'SCHEMA_ERROR':
    case 'SOURCE_UNAVAILABLE': return status
    default: return 'SOURCE_UNAVAILABLE'
  }
}

const usableHistory = (history: BorsapyHistory) =>
  Boolean(history.fetchedAt) && ['READY', 'PARTIAL', 'STALE'].includes(history.status)

function providerFailure(status: BorsapyStatus, period: string): FrameInput {
  const why: Partial<Record<BorsapyStatus, string>> = {
    RATE_LIMITED: 'Kaynak istek sınırına ulaştı.',
    BUSY: 'Kaynak başka bir isteği işliyor.',
    RUNTIME_MISSING: 'borsapy çalışma ortamı bulunamadı.',
    NO_DATA: 'Kaynakta kapanmış mum bulunamadı.',
    ACCESS_DENIED: 'Kaynak bu fiyat verisini açmadı.',
    SCHEMA_ERROR: 'Kaynak verisi doğrulanamadı.',
  }
  return empty(`${period} veri · ${why[status] ?? 'borsapy kaynağına ulaşılamadı.'}`)
}

export function previewFrames(symbol: string, universe: BistUniverse, at: number, daily: BorsapyHistory, intraday: BorsapyHistory | null, limit = historyLimit) {
  const session = latestClosedDaily(at)
  const frames = closeFrames(
    usableHistory(daily) ? daily.rows.filter(row => row.symbol === symbol).map(({ start, ...row }) => ({ ...row, date: start })) : [],
    session?.date ?? '', daily.fetchedAt ?? '', limit,
  )
  if (!session) {
    frames['1d'] = empty('Bu tarih için tamamlanmış BIST seans takvimi doğrulanamadı.')
    frames['1w'] = frames['1d']
  } else if (!usableHistory(daily)) {
    frames['1d'] = providerFailure(daily.status, 'Günlük')
    frames['1w'] = providerFailure(daily.status, 'Haftalık')
  }
  if (intraday) {
    frames['15m'] = usableHistory(intraday)
      ? intradayFrame(intraday.rows, symbol, at, intraday.fetchedAt!)
      : providerFailure(intraday.status, '15 dakikalık')
  }
  const latest = [frames['1d'].bars.at(-1), frames['15m'].bars.at(-1)]
    .sort((left, right) => (right?.end ?? '').localeCompare(left?.end ?? ''))[0]
  let quality: QualityStatus
  if (!session) quality = 'CALENDAR_UNVERIFIED'
  else if (!latest) quality = daily.status === 'READY' ? 'STALE' : borsapyQuality(daily.status)
  else if (!frames['1d'].bars.length || (intraday && !frames['15m'].bars.length)) quality = 'PARTIAL'
  else quality = intraday ? 'DELAYED_15M' : 'EOD_ONLY'
  const status: BistAgentStatus = {
    ...initialBistStatus(quality, universe), provider: 'borsapy', mode: 'DELAYED_15M',
    lastRunAt: iso(at), sourceAt: latest?.sourceAt ?? null, receivedAt: latest?.receivedAt ?? null,
    delaySeconds: latest?.delaySeconds ?? null, checkedSymbols: 1,
    symbolsWithData: latest ? 1 : 0, uncoveredSymbols: latest ? 0 : 1,
  }
  return { frames, status }
}
