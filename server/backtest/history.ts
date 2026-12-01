import { createReadStream } from 'node:fs'
import type { BistCandle } from '../../shared/bist.ts'
import type { BacktestPriceSource } from '../../shared/backtest.ts'
import { localDay, shiftDay, utcTime } from '../bist/calendar.ts'
import { validateStoredCandle } from '../bist/candles.ts'
import { object, validSymbol } from '../bist/provider.ts'
import type { AgentRuntime } from '../bist/runtime.ts'

export interface Session {
  date: string
  openAt: string
  closeAt: string
}

export interface PriceRow {
  date: string
  open: number
  close: number
  availableAt: string
}

export interface EquitySeries {
  adjustment: string | null
  rows: Map<string, PriceRow>
  noTrade: Set<string>
}

export interface IndexSeries {
  name: string
  kind: 'price' | 'total_return'
  rows: Map<string, PriceRow>
}

export interface HistoricalMember {
  symbol: string
  from: string
  through: string
  sector: string | null
  benchmark: string | null
  delisted: boolean
}

export interface HistoricalUniverse {
  reference: string
  from: string
  through: string
  includesDelisted: boolean
  members: HistoricalMember[]
}

export interface MarketHistory {
  source: BacktestPriceSource | null
  calendar: { reference: string; from: string; through: string; sessions: Session[] } | null
  universe: HistoricalUniverse | null
  equities: Map<string, EquitySeries>
  indexes: Map<string, IndexSeries>
  warnings: string[]
}

type Environment = Record<string, string | undefined>
type PriceReader = (provider: string, symbols: string[], from: string, through: string, cutoff: string) => Promise<BistCandle[]>
const fileSize = 32 * 1024 * 1024

export function calendarDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && shiftDay(value, 0) === value
}

function date(value: unknown) {
  if (!calendarDate(value)) throw new Error('Tarih biçimi geçersiz.')
  return value
}

function string(value: unknown, limit: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) throw new Error('Metin alanı geçersiz.')
  return value.trim()
}

function reference(value: unknown) {
  const url = new URL(string(value, 2048))
  if (url.protocol !== 'https:' || url.username || url.password ||
    [...url.searchParams.keys()].some((key) => /auth|token|api[_-]?key|secret|password|signature/i.test(key))) {
    throw new Error('Kaynak referansı geçersiz.')
  }
  return url.toString()
}

function code(value: unknown) {
  if (!validSymbol(value)) throw new Error('Sembol doğrulanamadı.')
  return value
}

function list(value: unknown, limit: number) {
  if (!Array.isArray(value) || value.length > limit) throw new Error('Dizi biçimi geçersiz.')
  return value as unknown[]
}

function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1e10
}

function dateRange(input: Record<string, unknown>) {
  const from = date(input.from)
  const through = date(input.through)
  if (from > through) throw new Error('Tarih aralığı geçersiz.')
  return { from, through }
}

function readCalendarHistory(input: unknown): NonNullable<MarketHistory['calendar']> {
  const raw = object(input)
  const range = dateRange(raw)
  const days = list(raw.days, 10_000)
  const expected = (Date.parse(range.through) - Date.parse(range.from)) / 86_400_000 + 1
  if (raw.timezone !== 'Europe/Istanbul' || days.length !== expected) throw new Error('Takvim kapsamı doğrulanamadı.')
  const sessions: Session[] = []
  for (const [i, inputDay] of days.entries()) {
    const day = object(inputDay)
    const key = shiftDay(range.from, i)
    if (day.date !== key) throw new Error('Takvim günleri eksik veya sırasız.')
    if (day.openAt === null && day.closeAt === null) continue
    const openAt = utcTime(day.openAt)
    const closeAt = utcTime(day.closeAt)
    if (openAt >= closeAt || localDay(Date.parse(openAt)) !== key || localDay(Date.parse(closeAt) - 1) !== key) {
      throw new Error('Seans saatleri doğrulanamadı.')
    }
    sessions.push({ date: key, openAt, closeAt })
  }
  return { ...range, reference: reference(raw.reference), sessions }
}

function readUniverse(input: unknown): HistoricalUniverse | null {
  if (input === undefined || input === null) return null
  const raw = object(input)
  const range = dateRange(raw)
  if (typeof raw.includesDelisted !== 'boolean') throw new Error('Kot dışı kapsamı belirtilmeli.')
  const previous = new Map<string, string>()
  const members = list(raw.members, 15_000).map((row): HistoricalMember => {
    const member = object(row)
    const dates = dateRange(member)
    if (typeof member.delisted !== 'boolean') throw new Error('Şirketin kot durumu belirtilmeli.')
    return { ...dates, symbol: code(member.symbol), delisted: member.delisted,
      sector: member.sector == null ? null : string(member.sector, 100),
      benchmark: member.benchmark == null ? null : code(member.benchmark) }
  }).sort((a, b) => a.from.localeCompare(b.from))
  for (const member of members) {
    if ((previous.get(member.symbol) ?? '') >= member.from) throw new Error('Tarihsel evren üyelikleri çakışıyor.')
    previous.set(member.symbol, member.through)
  }
  if (!members.length) throw new Error('Tarihsel evren boş.')
  return { ...range, reference: reference(raw.reference), includesDelisted: raw.includesDelisted, members }
}

function readRows(value: unknown, sessions: Map<string, Session>, cutoff: string, snapshotUpdatedAt: string, equity: boolean) {
  const rows = new Map<string, PriceRow>()
  const seen = new Set<string>()
  for (const item of list(value, 10_000)) {
    const raw = object(item)
    const day = date(raw.date)
    const session = sessions.get(day)
    const availableAt = utcTime(raw.availableAt)
    if (!session || seen.has(day) || availableAt < session.closeAt || availableAt > snapshotUpdatedAt ||
      !positive(raw.open) || !positive(raw.close) ||
      (equity && (typeof raw.volume !== 'number' || !Number.isSafeInteger(raw.volume) || raw.volume <= 0))) {
      throw new Error('Günlük fiyat veya yayın zamanı doğrulanamadı.')
    }
    seen.add(day)
    if (availableAt <= cutoff) rows.set(day, { date: day, open: raw.open, close: raw.close, availableAt })
  }
  return rows
}

function adjustment(input: unknown) {
  if (input == null) return null
  const value = object(input)
  const actions = value.actions
  if (value.verified !== true || !Array.isArray(actions) ||
    !['SPLIT', 'CASH_DIVIDEND', 'CAPITAL_INCREASE'].every((action) => actions.includes(action))) return null
  return string(value.method, 600)
}

function emptyHistory(warnings: string[] = []): MarketHistory {
  return { source: null, calendar: null, universe: null, equities: new Map(), indexes: new Map(), warnings }
}

export function readHistory(input: unknown, cutoff: string): MarketHistory {
  const payload = object(input)
  const rawSource = object(payload.source)
  const updatedAt = utcTime(rawSource.updatedAt)
  if (updatedAt > cutoff) throw new Error('Kaynak güncellemesi çalışma anından sonra.')
  const source = { name: string(rawSource.name, 150), version: string(rawSource.version, 100), updatedAt, reference: reference(rawSource.reference) }
  const calendar = readCalendarHistory(payload.calendar)
  const sessions = new Map(calendar.sessions.map((item) => [item.date, item]))
  const equities = new Map<string, EquitySeries>()
  const indexes = new Map<string, IndexSeries>()
  for (const item of list(payload.equities, 1000)) {
    const series = object(item)
    const symbol = code(series.symbol)
    if (equities.has(symbol)) throw new Error('Yinelenen hisse serisi.')
    const rows = readRows(series.rows, sessions, cutoff, updatedAt, true)
    const noTrade = new Set(list(series.noTrade ?? [], 10_000).map(date))
    if ([...noTrade].some((day) => !sessions.has(day) || rows.has(day))) throw new Error('İşlem durumu tutarsız.')
    equities.set(symbol, { adjustment: adjustment(series.adjustment), rows, noTrade })
  }
  for (const item of list(payload.benchmarks ?? [], 120)) {
    const series = object(item)
    const symbol = code(series.symbol)
    if (indexes.has(symbol) || (series.kind !== 'price' && series.kind !== 'total_return')) throw new Error('Endeks serisi doğrulanamadı.')
    indexes.set(symbol, { name: string(series.name, 120), kind: series.kind,
      rows: readRows(series.rows, sessions, cutoff, updatedAt, false) })
  }
  return { ...emptyHistory(), source, calendar, universe: readUniverse(payload.universe), equities, indexes }
}

export async function localHistory(filename: string, cutoff: string): Promise<MarketHistory> {
  try {
    const parts: Buffer[] = []
    let length = 0
    for await (const chunk of createReadStream(filename, { end: fileSize })) {
      length += chunk.length
      if (length > fileSize) throw new Error()
      parts.push(chunk)
    }
    return readHistory(JSON.parse(Buffer.concat(parts).toString('utf8')), cutoff)
  } catch {
    return emptyHistory(['Tarihsel fiyat dosyası açılamadı veya kaynak, seans ve düzeltme sözleşmesi doğrulanamadı.'])
  }
}

export async function bistHistory(env: Environment, data: AgentRuntime, read: PriceReader, symbols: string[], from: string,
  through: string, cutoff: string): Promise<MarketHistory> {
  const status = data.status()
  const { schedule } = data.analysisContext()
  const provider = status.provider
  const calendarReference = env.BIST_CALENDAR_REFERENCE
  if (!schedule || !provider || !calendarReference) return emptyHistory(['Tarihsel BIST seans takvimi veya fiyat kaynağı bulunamadı.'])
  const calendar = {
    from: schedule.from, through: schedule.through, reference: calendarReference,
    sessions: schedule['1d'].map(({ start, end }) => ({ date: localDay(Date.parse(start)), openAt: start, closeAt: end })),
  }
  const sessions = new Map(calendar.sessions.map((item) => [item.date, item]))
  const source = { name: provider, version: 'memobot-bist-1d', updatedAt: null as string | null, reference: env.BIST_USAGE_REFERENCE ?? null }
  const result = { ...emptyHistory(), source, calendar }
  const method = env.BIST_BACKTEST_ADJUSTMENT_METHOD?.trim().slice(0, 600) || null
  if (!method) result.warnings.push('Veri Ajanı fiyatları için bölünme, temettü ve sermaye artışı düzeltme yöntemi belgelenmemiş.')
  const rows = await read(provider, symbols, from, through, cutoff)
  for (const row of rows) {
    const symbol = row.instrument.symbol
    let series = result.equities.get(symbol)
    if (!series) {
      series = { adjustment: method, rows: new Map(), noTrade: new Set() }
      result.equities.set(symbol, series)
    }
    const day = localDay(Date.parse(row.start))
    const expected = sessions.get(day)
    if (!expected || row.end !== expected.closeAt || row.start !== expected.openAt || row.volume <= 0 ||
      row.adjustment !== 'ADJUSTED' || !row.corporateActionsVerified || !validateStoredCandle(row, provider, symbol, cutoff)) continue
    series.rows.set(day, { date: day, availableAt: row.receivedAt, open: row.open, close: row.close })
    if (!source.updatedAt || row.receivedAt > source.updatedAt) source.updatedAt = row.receivedAt
  }
  return result
}
