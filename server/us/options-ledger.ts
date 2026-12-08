import type { DatabaseSync } from 'node:sqlite'
import { defaultUsOptionSettings } from '../../shared/us-market.ts'
import type {
  UsAsset, UsExchange, UsOptionDecision, UsOptionEventGate, UsOptionFeed, UsOptionRecommendation, UsOptionSettings, UsOptionView, UsScanReport, UsStockFeed,
} from '../../shared/us-market.ts'
import type { alpacaPaperClient } from './alpaca.ts'
import {
  observeOption, optionDay, optionDirection, optionModel, optionWait, parseUsOptionSettings, selectOption, UsOptionInputError,
} from './options-strategy.ts'

export const usOptionSchema = [
  'CREATE TABLE IF NOT EXISTS us_option_settings (id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS us_option_records (id TEXT PRIMARY KEY, watch_key TEXT NOT NULL, at TEXT NOT NULL, status TEXT NOT NULL, value TEXT NOT NULL)',
  "CREATE UNIQUE INDEX IF NOT EXISTS us_option_open_symbol ON us_option_records(watch_key) WHERE status = 'OPEN'",
  'CREATE INDEX IF NOT EXISTS us_option_records_status ON us_option_records(status, at)',
].join('; ')

type Provider = ReturnType<typeof alpacaPaperClient>
type Row = UsScanReport['results'][number]
type Recommendation = UsOptionRecommendation
const maxOpen = 24
type Quote = { at: string; bid: number; ask: number }

export function startUsOptions(database: () => DatabaseSync) {
  let scheduleDay = ''
  const schedule = new Map<UsExchange, Awaited<ReturnType<Provider['calendar']>>>()
  async function sessions(provider: Provider, exchange: UsExchange, day: string) {
    if (scheduleDay !== day) {
      schedule.clear()
      scheduleDay = day
    }
    const existing = schedule.get(exchange)
    if (existing) return existing
    const current = await provider.calendar(exchange, day, day)
    if (scheduleDay === day) schedule.set(exchange, current)
    return current
  }
  function settings() {
    const row = database().prepare('SELECT value FROM us_option_settings WHERE id = 1').get()
    return row ? JSON.parse(String(row.value)) as UsOptionSettings : { ...defaultUsOptionSettings }
  }
  function saveSettings(value: unknown) {
    const config = parseUsOptionSettings(value)
    database().prepare('INSERT INTO us_option_settings(id, value) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET value=excluded.value')
      .run(JSON.stringify(config))
  }
  function records() {
    return database().prepare('SELECT value FROM us_option_records ORDER BY at DESC, id DESC LIMIT 60').all()
      .map(row => JSON.parse(String(row.value)) as Recommendation)
  }
  function training() {
    return database().prepare("SELECT value FROM us_option_records WHERE status IN ('TARGET', 'STOP', 'INVALIDATED') ORDER BY at DESC LIMIT 300").all()
      .map(row => JSON.parse(String(row.value)) as Recommendation)
  }
  function view(error: string | null): UsOptionView {
    return { settings: settings(), records: records(), model: optionModel(training(), new Date().toISOString()).model, error }
  }
  const decode = (row: { value?: unknown } | undefined) => row ? JSON.parse(String(row.value)) as Recommendation : undefined
  function current(key: string) {
    return decode(database().prepare("SELECT value FROM us_option_records WHERE watch_key = ? AND status = 'OPEN'").get(key))
  }
  function hasOpen() {
    return Boolean(database().prepare("SELECT 1 FROM us_option_records WHERE status = 'OPEN' LIMIT 1").get())
  }

  async function recommend(provider: Provider, asset: UsAsset, row: Row | undefined, scan: UsScanReport | undefined,
    feed: unknown, expiration: unknown, stillAllowed: () => boolean = () => true, eventGate?: UsOptionEventGate): Promise<UsOptionDecision> {
    if (!stillAllowed()) return optionWait('Otomatik tarama artık geçerli değil.')
    const currentSettings = settings()
    if (feed !== undefined && feed !== 'indicative' && feed !== 'opra') throw new UsOptionInputError('Geçerli opsiyon fiyat akışı seç.')
    const config = { ...currentSettings, feed: feed ?? currentSettings.feed }
    const key = asset.symbol + '/' + config.feed
    const existing = current(key)
    if (existing) return { action: existing.contract.side, reason: 'Mevcut sanal takip sürüyor.', recommendation: existing }
    const now = Date.now()
    const { choice, reason } = optionDirection(row, scan, now)
    if (!choice || !row || !scan) return optionWait(reason ?? 'Uygun teknik sinyal bulunamadı.')
    const day = optionDay(now)
    const from = optionDay(now, config.minDays)
    const through = optionDay(now, config.maxDays)
    if (expiration !== undefined && (typeof expiration !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(expiration) ||
      !Number.isFinite(Date.parse(expiration)) || new Date(Date.parse(expiration)).toISOString().slice(0, 10) !== expiration ||
      expiration < from || expiration > through)) return optionWait('Seçilen vade öneri profilindeki aralığın dışında.')
    const days = await sessions(provider, asset.exchange, day)
    const session = days.find(value => value.date === day)
    if (!session || now < Date.parse(session.core_start) || now >= Date.parse(session.core_end)) {
      return optionWait('Yeni öneri için açık normal seans gerekli.')
    }
    const chain = expiration
      ? await provider.options(asset.symbol, String(expiration), config.feed)
      : await provider.optionWindow(asset.symbol, choice.side, config.feed, choice.price * 0.83, choice.price * 1.17, from, through)
    if (!stillAllowed()) return optionWait('Otomatik tarama artık geçerli değil.')
    if (chain.truncated) return optionWait('Zincir tam indirilemedi. Daha dar bir vade seç.')
    let recommendation = selectOption(chain.contracts, row, choice, scan, config, training(), Date.now())
    if (!recommendation) return optionWait('Vade, delta, kotasyon tazeliği ve alış-satış farkına uyan sözleşme bulunamadı.')
    const annual = await provider.history(asset.symbol, asset.exchange, scan.settings.feed, Date.parse(recommendation.at)).catch(() => null)
    const created = Date.now()
    if (created >= Date.parse(session.core_end) || !optionDirection(row, scan, created).choice) {
      return optionWait('Öneri hazırlanırken seans veya dayanak tazeliği değişti.')
    }
    recommendation = { ...recommendation, high52: annual?.high52 ?? null, low52: annual?.low52 ?? null, directionEvidence: recommendation.directionEvidence && eventGate ? {...recommendation.directionEvidence,eventGate} : recommendation.directionEvidence }
    if (!stillAllowed()) return optionWait('Otomatik tarama artık geçerli değil.')
    const inserted = database().prepare(
      "INSERT OR IGNORE INTO us_option_records(id, watch_key, at, status, value) SELECT ?, ?, ?, 'OPEN', ? " +
      "WHERE (SELECT count(*) FROM us_option_records WHERE status = 'OPEN') < ?",
    ).run(recommendation.id, key, recommendation.at, JSON.stringify(recommendation), maxOpen)
    if (!inserted.changes) {
      const found = current(key) ?? decode(database().prepare('SELECT value FROM us_option_records WHERE id = ?').get(recommendation.id))
      return found ? { action: found.contract.side, reason: 'Aynı dayanak sinyali daha önce kaydedildi.', recommendation: found }
        : optionWait('Sanal takip kapasitesi dolu.')
    }
    return { action: recommendation.contract.side, reason: recommendation.reason, recommendation }
  }

  async function follow(provider: Provider | undefined, notify: (record: Recommendation) => void, now = Date.now()) {
    const open = database().prepare("SELECT value FROM us_option_records WHERE status = 'OPEN' ORDER BY at LIMIT ?").all(maxOpen)
      .map(row => JSON.parse(String(row.value)) as Recommendation)
    const day = optionDay(now)
    const valid = open.filter(record => record.contract.expiration >= day)
    const days = await Promise.allSettled([...new Set(valid.map(record => record.exchange))].map(async exchange =>
      [exchange, provider ? await sessions(provider, exchange, day) : []] as const))
    const active = new Map(days.flatMap(result => {
      if (result.status !== 'fulfilled') return []
      const [exchange, rows] = result.value
      const session = rows.find(value => value.date === day && Date.parse(value.core_start) <= now && now <= Date.parse(value.core_end))
      return session ? [[exchange, session] as const] : []
    }))
    const groups = new Map<UsOptionFeed, Recommendation[]>()
    const underlyings = new Map<UsStockFeed, Set<string>>()
    for (const record of valid) {
      if (!active.has(record.exchange)) continue
      groups.set(record.optionFeed, [...(groups.get(record.optionFeed) ?? []), record])
      const names = underlyings.get(record.stockFeed) ?? new Set<string>()
      names.add(record.symbol)
      underlyings.set(record.stockFeed, names)
    }
    const [sources, stockSources] = provider ? await Promise.all([
      Promise.allSettled([...groups].map(async ([feed, rows]) =>
        [feed, await provider.optionQuotes([...new Set(rows.map(row => row.contract.symbol))], feed)] as const)),
      Promise.allSettled([...underlyings].map(async ([feed, symbols]) => [feed, await provider.quotes([...symbols], feed)] as const)),
    ]) : [[], []]
    const quotes = new Map<UsOptionFeed, ReadonlyMap<string, Quote>>(sources.flatMap(result => result.status === 'fulfilled' ? [result.value] : []))
    const stocks = new Map<UsStockFeed, ReadonlyMap<string, Quote>>(stockSources.flatMap(result => result.status === 'fulfilled' ? [result.value] : []))
    const update = database().prepare("UPDATE us_option_records SET value = ?, status = ? WHERE id = ? AND status = 'OPEN' AND value = ?")
    for (const previous of open) {
      const fetched = quotes.get(previous.optionFeed)?.get(previous.contract.symbol)
      const session = active.get(previous.exchange)
      const sourceAt = Date.parse(fetched?.at ?? '')
      const quote = fetched && session && Date.parse(session.core_start) <= sourceAt && sourceAt <= Date.parse(session.core_end) ? fetched : undefined
      const stock = stocks.get(previous.stockFeed)?.get(previous.symbol)
      const latest = observeOption(previous, quote, Date.now(), stock)
      if (latest === previous) continue
      if (update.run(JSON.stringify(latest), latest.status, previous.id, JSON.stringify(previous)).changes && latest.status !== 'OPEN') notify(latest)
    }
    const failure = [...days, ...sources, ...stockSources].find(result => result.status === 'rejected')
    if (failure?.status === 'rejected') throw failure.reason
  }
  return { settings, saveSettings, view, recommend, follow, hasOpen }
}
