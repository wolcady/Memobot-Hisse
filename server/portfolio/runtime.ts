import { mkdirSync } from 'node:fs'
import {groupOf} from '../research/audit.ts'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { BorsapyHistory } from '../../shared/borsapy.ts'
import type { MarketSnapshot } from '../../shared/daily-analysis.ts'
import type { BrokerDisclosure } from '../../shared/disclosure.ts'
import { portfolioPath, portfolioRefreshMs } from '../../shared/portfolio.ts'
import type { CashMovement, Holding, PortfolioIntradayPrices, PortfolioView } from '../../shared/portfolio.ts'
import type { SignalJournalRow } from '../../shared/signal-journal.ts'
import { iso, localDay, shiftDay } from '../bist/calendar.ts'
import { adjacentSession, sessionFor } from '../monitor/calendar.ts'
import { sessionDates } from '../analysis/market.ts'
import { portfolioWriteRequest, uiRequest } from '../ui-request.ts'
import { accountTrades, cents, portfolioInput } from './accounting.ts'
import { portfolioRisk } from './risk.ts'

import type { RecordedTrade } from './accounting.ts'
import { ledgerAnalytics, signalChoice } from './analytics.ts'
interface Options {
  history(symbol: string): Promise<BorsapyHistory>
  snapshot(day: string): MarketSnapshot | undefined
  intradayPrices?: (symbols: string[], day: string) => PortfolioIntradayPrices | null
  disclosures?: (day: string, cutoff?: string) => BrokerDisclosure[]
  signals?: (day: string) => SignalJournalRow[]
  file?: string
  clock?: () => number
}

export function startPortfolio({ history, snapshot, intradayPrices, disclosures, signals,
  file = resolve('runtime', 'bist-portfolio.sqlite'), clock = Date.now }: Options) {
  let db: DatabaseSync | undefined
  const prices = new Map<string, { until: number; value: Map<string, number> }>()
  const pending = new Map<string, Promise<Map<string, number>>>()
  function database() {
    if (db) return db
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
    const next = new DatabaseSync(file)
    next.exec('PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS transactions (id TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS cash_movements (id TEXT PRIMARY KEY, value TEXT NOT NULL)')
    return db = next
  }
  function tradeRows() {
    return database().prepare('SELECT value FROM transactions').all().map(row => JSON.parse(String(row.value)) as RecordedTrade)
  }
  function movements(day: string) {
    return database().prepare('SELECT value FROM cash_movements').all()
      .map(row => JSON.parse(String(row.value)) as CashMovement).filter(row => row.date <= day)
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
  }
  function save(raw: unknown) {
    const today = localDay(clock())
    const movement = raw as Partial<CashMovement> | null
    if (movement && (movement.kind === 'DEPOSIT' || movement.kind === 'WITHDRAWAL')) {
      const { id, date, kind, amount } = movement
      if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id) || typeof date !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || shiftDay(date, 0) !== date ||
        date > today || date < '1990-01-01' || typeof amount !== 'number' || !Number.isFinite(amount) ||
        amount <= 0 || amount > 1e12) throw new Error('Nakit hareketi için tarih ve tutarı kontrol et.')
      database().prepare('INSERT INTO cash_movements(id,value) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value')
        .run(id, JSON.stringify({ id, date, kind, amount: cents(amount) }))
      return id
    }
    const input = portfolioInput(raw, today)
    if (input.executedAt && Date.parse(input.executedAt) > clock()) throw new Error('İşlem saati gelecekte olamaz.')
    const sql = database()
    sql.exec('BEGIN IMMEDIATE')
    try {
      const existing = tradeRows()
      const old = existing.find(row => row.id === input.id)
      const model = input.signalId && signals?.(input.date).find(row => row.signal_id === input.signalId)
      const match = model ? signalChoice(model) : old?.match?.id === input.signalId ? old?.match : undefined
      if (input.signalId && (!match || match.symbol !== input.symbol || !input.executedAt || input.executedAt < match.publishedAt))
        throw new Error('Seçilen sinyal bu hisse ve alış saatiyle doğrulanamadı. İstanbul işlem saatini kontrol et.')
      const record = { ...input, match: match ?? undefined, recordedAt: old?.recordedAt ?? iso(clock()) }
      accountTrades([...existing.filter(row => row.id !== input.id), record])
      sql.prepare('INSERT INTO transactions(id,value) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value')
        .run(record.id, JSON.stringify(record))
      sql.exec('COMMIT')
      return record.id
    } catch (error) {
      sql.exec('ROLLBACK')
      throw error
    }
  }
  async function loadHistory(symbol: string, through: string) {
    const key = symbol + '/' + through
    const cached = prices.get(key)
    if (cached && cached.until > clock()) return cached.value
    const current = pending.get(key)
    if (current) return current
    const promise = history(symbol).then(result => {
      const value = new Map(result.rows.filter(row => row.symbol === symbol && row.close > 0 && Number.isFinite(row.close))
        .map(row => [row.start, row.close]))
      if (prices.size > 128) prices.delete(prices.keys().next().value!)
      const cacheMinutes = value.has(through) ? 60 : value.size ? 5 : 1
      prices.set(key, { until: clock() + cacheMinutes * 60_000, value })
      return value
    }).catch(() => new Map<string, number>()).finally(() => pending.delete(key))
    pending.set(key, promise)
    return promise
  }
  function accountOf(day: string) {
    return accountTrades(tradeRows().filter(row => row.date <= day))
  }
  function openSymbols() {
    return [...accountOf(localDay(clock())).holdings.keys()]
  }
  async function view(day = localDay(clock())): Promise<PortfolioView> {
    const rows = tradeRows().filter(row => row.date <= day)
    const { records, holdings: open } = accountTrades(rows)
    const now = clock()
    const session = sessionFor(day)
    const closingAvailable = session && now >= Date.parse(session.closeAt) + portfolioRefreshMs
    const pricingDay = (closingAvailable ? session : adjacentSession(day, -1))?.date ?? null
    const market = pricingDay ? snapshot(pricingDay) : undefined
    const sectors = new Map(market?.universe.map(row => [row.symbol, row.sector]) ?? [])
    const observed = new Map<string, Map<string, number>>()
    const symbols = [...open.keys()]
    const cashFlows = movements(day)
    const dailySymbols = [...new Set([...symbols, ...(cashFlows.length ? records.map(row => row.symbol) : [])])]
    if (pricingDay) {
      let cursor = 0
      const load = async () => {
        while (cursor < dailySymbols.length) {
          const symbol = dailySymbols[cursor++]
          observed.set(symbol, await loadHistory(symbol, pricingDay))
        }
      }
      await Promise.all(Array.from({ length: Math.min(4, dailySymbols.length) }, load))
    }
    let intraday: PortfolioIntradayPrices | null = null
    let intradayError = false
    if (session && day === localDay(now) && !closingAvailable) {
      try { intraday = intradayPrices?.(symbols, day) ?? null }
      catch { intradayError = true }
    }
    const holdings: Holding[] = [...open].map(([symbol, item]) => {
      const mark = intraday?.marks.get(symbol)
      const close = pricingDay ? observed.get(symbol)?.get(pricingDay) : undefined
      const price = mark?.close ?? close ?? null
      const value = price === null ? null : cents(price * item.quantity)
      return { quantity: item.quantity, symbol, cost: cents(item.cost), sector: sectors.get(symbol), averageCost: item.cost / item.quantity,
        price, date: mark ? day : price === null ? null : pricingDay, priceAt: mark?.at,
        value, unrealized: value === null ? null : cents(value - item.cost),
        weight: null, beta: null, riskContribution: null }
    })
    const totalCost = cents(holdings.reduce((sum, row) => sum + row.cost, 0))
    const knownValue = cents(holdings.reduce((sum, row) => sum + (row.value ?? 0), 0))
    const knownCost = cents(holdings.reduce((sum, row) => sum + (row.value === null ? 0 : row.cost), 0))
    const complete = holdings.every(row => row.value !== null)
    const groupWeights = new Map<string, number>()
    if (complete && knownValue > 0) for (const row of holdings) {
      row.weight = row.value! / knownValue * 100
      const sector = row.sector ?? 'Sektör bilgisi yok'
      groupWeights.set(sector, (groupWeights.get(sector) ?? 0) + row.weight)
    }
    const memberships = [...groupWeights].map(([sector, weight]) => ({ sector, weight })).sort((a, b) => b.weight - a.weight)
    const byGroup = new Map<string, typeof holdings>()
    for (const holding of holdings) {
      const group = groupOf(holding.symbol, day)
      if (group) byGroup.set(group, [...(byGroup.get(group) ?? []), holding])
    }
    const groups = [...byGroup].map(([group, items]) => ({group,symbols:items.map(item=>item.symbol),
      weight:complete && knownValue > 0 ? items.reduce((sum,item)=>sum+(item.weight??0),0) : null}))
    const risk = portfolioRisk(holdings, pricingDay ? sessionDates(pricingDay, 61) : [], observed,
      new Map(market?.index.map(row => [row.date, row.close]) ?? []))
    const warnings: PortfolioView['warnings'] = []
    if (!complete) warnings.push({ kind: 'PRICE', text: 'Doğrulanmış fiyat eksik: ' + holdings.filter(row => row.price === null).map(row => row.symbol).join(', ') })
    if (intradayError && holdings.length) warnings.push({ kind: 'PRICE', text: 'Gün içi fiyat arşivine ulaşılamadı. Son kapanış fiyatları kullanılıyor.' })
    if (intraday) {
      const pendingPrices = holdings.filter(row => !row.priceAt || row.priceAt < intraday.expectedAt)
      if (pendingPrices.length) warnings.push({ kind: 'PRICE',
        text: 'Son 15 dakikalık mum bekleniyor: ' + pendingPrices.map(row => row.symbol).join(', ') + '. Mevcut son fiyat kullanılıyor.' })
    }
    for (const row of holdings) if (row.weight !== null && row.weight >= 25)
      warnings.push({ kind: 'CONCENTRATION', text: row.symbol + ' payların piyasa değerinin %' + Math.round(row.weight) + '’ini oluşturuyor.' })
    for (const row of memberships) if (row.weight >= 40 && row.sector !== 'Sektör bilgisi yok')
      warnings.push({ kind: 'CONCENTRATION', text: row.sector + ' sektör ağırlığı %' + Math.round(row.weight) + '.' })
    for (const group of groups) if (group.symbols.length>1 && (group.weight??0)>=20)
      warnings.push({ kind:'CONCENTRATION', text:group.group+' grubu · '+group.symbols.join(', ')+' · %'+group.weight!.toFixed(1) })
    for (const pair of risk.pairs.filter(row => row.correlation >= .8))
      warnings.push({ kind: 'RISK', text: pair.a + ' ve ' + pair.b + ' son ortak seanslarda benzer hareket etti. Korelasyon ' + pair.correlation.toFixed(2) + '.' })
    for (const event of disclosures?.(day) ?? []) if (open.has(event.symbol) && event.important && event.impact !== 'OLUMLU')
      warnings.push({ kind: 'KAP', text: event.symbol + ' · ' + event.impact + ' · ' + event.reason })
    const journal = signals?.(day) ?? []
    const index = new Map(market?.index.map(row => [row.date, row.close]) ?? [])
    const pricingSessions = pricingDay ? sessionDates(pricingDay, 61) : []
    const moneyDates = pricingSessions.filter(date => !cashFlows.length || date >= cashFlows[0].date)
    const analytics = ledgerAnalytics(records, rows, holdings, cashFlows, journal, moneyDates, observed, index, sectors)
    return {
      analytics, signalChoices: journal.flatMap(row => {
        const choice = signalChoice(row)
        return choice ? [choice] : []
      }),
      day, pricingDay, intradayExpectedAt: intraday?.expectedAt ?? null, holdings, trades: records.reverse(), totalCost, knownValue, knownCost,
      unrealized: complete ? cents(knownValue - totalCost) : null,
      realized: cents(records.reduce((sum, row) => sum + (row.realized ?? 0), 0)),
      realizedToday: cents(records.filter(row => row.date === day).reduce((sum, row) => sum + (row.realized ?? 0), 0)),
      groups, sectors: memberships, risk, warnings,
    }
  }
  return { view, save, openSymbols, records: (day: string) => accountOf(day).records,
    stop() { db?.close(); db = undefined } }
}

export async function servePortfolio(request: IncomingMessage, response: ServerResponse, runtime: ReturnType<typeof startPortfolio>) {
  if (request.url?.split('?')[0] !== portfolioPath) return false
  response.setHeader('Cache-Control', 'no-store')
  const reply = (status: number, value: unknown) => response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(value))
  if (!(request.method === 'POST' ? portfolioWriteRequest(request) : uiRequest(request))) {
    reply(403, { error: 'Portföy işlemleri için MemoBot’u izinli Tailscale adresinden veya yerel tarayıcıdan aç.' })
  }
  else if (request.method === 'GET') {
    try { reply(200, await runtime.view()) } catch { reply(503, { error: 'Portföy kayıtları okunamadı.' }) }
  } else if (request.method === 'POST') {
    try {
      if (!request.headers['content-type']?.startsWith('application/json')) { reply(415, { error: 'JSON gerekli.' }); return true }
      request.setEncoding('utf8')
      let body = ''
      for await (const piece of request) {
        body += piece
        if (Buffer.byteLength(body) > 15000) { reply(413, { error: 'İstek çok büyük.' }); return true }
      }
      reply(200, { id: runtime.save(JSON.parse(body)) })
    } catch (error) {
      const message = error instanceof Error && !('code' in error) && !(error instanceof SyntaxError) ? error.message : 'Kayıt işlenemedi.'
      reply(400, { error: message })
    }
  } else response.writeHead(405, { Allow: 'GET, POST' }).end()
  return true
}
