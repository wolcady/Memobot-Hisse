import { monitorBulletinPoints, monitorRules as rules } from '../../shared/monitor.ts'
import type { MonitorCandidate, MonitorIssuerActivity } from '../../shared/monitor.ts'
import type { BulletinIssuerTransaction, BulletinOpinion, DecisionBulletins } from '../../shared/bulletins.ts'
import { initialBistStatus } from '../../shared/bist.ts'
import { frameLabels, initialBistSwingSelection } from '../../shared/strategy.ts'
import { localDay } from '../bist/calendar.ts'
import { closeFrames } from '../strategy/borsapy.ts'
import { evaluateStrategies } from '../strategy/engine.ts'
import { atr, ema, rsi } from '../strategy/indicators.ts'
import type { FundamentalScore } from './fundamental.ts'
import type { DailyBar, ScanQuote, ScanSymbol } from './source.ts'

type Candidate = Omit<MonitorCandidate, 'publishedAt'>
type Score = { value: number; reasons: string[] }
type Rule = [value: number, satisfied: boolean, reason: string]

function applyRules(conditions: Rule[]): Score {
  const passed = conditions.filter(([, okay]) => okay)
  return { value: passed.reduce((sum, [weight]) => sum + weight, 0), reasons: passed.map(([, , reason]) => reason) }
}

export function issuerActivities(rows: BulletinIssuerTransaction[] = []) {
  const totals = new Map<string, { buys: number; sell: number; buyValue: number; sellValue: number }>()
  for (const row of rows) {
    const total = totals.get(row.symbol) ?? { buys: 0, sell: 0, buyValue: 0, sellValue: 0 }
    if (row.kind === 'BUYBACK') { total.buys += row.shares; total.buyValue += row.shares * row.price }
    else { total.sell += row.shares; total.sellValue += row.shares * row.price }
    totals.set(row.symbol, total)
  }
  const result = new Map<string, Omit<MonitorIssuerActivity, 'points'>>()
  for (const [symbol, total] of totals) {
    const netShares = total.buys - total.sell
    if (netShares) result.set(symbol, { netShares, averagePrice: netShares > 0 ? total.buyValue / total.buys : total.sellValue / total.sell })
  }
  return result
}

export function issuerAdjustedScore(base: FundamentalScore | null, trade?: Omit<MonitorIssuerActivity, 'points'>) {
  if (!base || !trade) return { score: base, activity: undefined }
  const adjustment = Math.sign(trade.netShares) * 2
  const value = Math.max(0, Math.min(100, base.value + adjustment))
  return { score: { ...base, value }, activity: { ...trade, points: Math.round((value - base.value) * 100) / 100 } }
}

export function passesFundamentals(score: FundamentalScore | null): score is FundamentalScore {
  return score !== null && score.eligible && score.value >= rules.fundamentalMin
}

export interface TechnicalBaseline {
  bar: DailyBar
  ema20: number
  ema50: number
  rsi14: number
  atr14: number
  signals: { label: string; invalidation?: number }[]
}

export function technicalBaseline(history: DailyBar[], lastDate: string, symbol: string, receivedAt: string): TechnicalBaseline | null {
  const frames = closeFrames(history, lastDate, receivedAt)
  const rows = frames['1d'].bars
  const latest = rows.at(-1)
  if (!latest || rows.length < 50) return null
  const { open, high, low, close, volume } = latest
  const bar = { date: lastDate, open, high, low, close, volume }
  const e20 = ema(rows, 20).at(-1)
  const e50 = ema(rows, 50).at(-1)
  const momentum = rsi(rows, 14).at(-1)
  const risk = atr(rows, 14).at(-1)
  if (e20 == null || e50 == null || momentum == null || risk == null || risk <= 0) return null
  const profile = 'BIST_SWING'
  const selection = initialBistSwingSelection()
  const source = { ...initialBistStatus('DELAYED_15M'), provider: 'borsapy', mode: 'DELAYED_15M' as const }
  const { decisions } = evaluateStrategies({ symbol, decisionAt: receivedAt, source, frames, selection, profile })
  const ready = decisions.filter(item => item.status === 'READY' && (item.frame === '1d' || item.frame === '1w'))
  if (!ready.length) return null
  const signals = ready.filter(item => item.recommendation === 'AL').map(item => ({
    label: item.name + ' · ' + frameLabels[item.frame], invalidation: item.levels.invalidation ?? item.levels.stop,
  }))
  return { bar, ema20: e20, ema50: e50, rsi14: momentum, atr14: risk, signals }
}

export function freshQuote(quote: ScanQuote, date: string, now: number, delay: number, openAt: string) {
  const time = Date.parse(quote.priceAt)
  return time >= Date.parse(openAt) && localDay(time) === date && time <= now &&
    now - time <= (delay + rules.scanMinutes + 5) * 60_000
}

export interface TechnicalScore extends Score { price: number; priceAt: string; trigger: boolean }

export function technicalScore(base: TechnicalBaseline, dateOrQuote: string | ScanQuote): TechnicalScore | null {
  const pre = typeof dateOrQuote === 'string'
  const price = pre ? base.bar.close : dateOrQuote.price
  const priceAt = pre ? dateOrQuote : dateOrQuote.priceAt
  if (!pre && (dateOrQuote.previousClose === null ||
    Math.abs(dateOrQuote.previousClose / base.bar.close - 1) > 0.005)) return null
  const signals = base.signals.filter(signal => signal.invalidation === undefined || price > signal.invalidation)
  const trigger = signals.length > 0
  const score = applyRules([
    [25, price > base.ema20, 'Fiyat EMA20 üzerinde'],
    [20, base.ema20 > base.ema50, 'Günlük EMA20, EMA50 üzerinde'],
    [15, base.rsi14 >= 50 && base.rsi14 <= 70, 'Son kapanışta RSI14 50–70 aralığında'],
    [40, trigger, 'Kapanmış mumda BIST stratejisi alım koşulu'],
  ])
  return { ...score, reasons: [...score.reasons, ...signals.map(signal => signal.label)], price, priceAt, trigger }
}

export function verifiedBulletinOpinion(snapshot: DecisionBulletins | undefined) {
  return snapshot?.items.find(item => item.source === 'osmanli' && item.authenticated)?.opinion ?? undefined
}

export function combinedScore(f: number, t: number, opinion?: BulletinOpinion) {
  const base = f * rules.fundamentalWeight + t * rules.technicalWeight
  const value = Math.max(0, Math.min(100, base + (opinion ? monitorBulletinPoints[opinion] : 0)))
  return { value, bulletin: opinion ? { opinion, points: Math.round((value - base) * 100) / 100 } : undefined }
}

export function opportunity(symbol: ScanSymbol, baseline: TechnicalBaseline, f: FundamentalScore, t: TechnicalScore, opinion?: BulletinOpinion): Candidate | null {
  const { value: combined, bulletin } = combinedScore(f.value, t.value, opinion)
  if (!passesFundamentals(f) || !t.trigger || t.value < rules.technicalMin || combined < rules.combinedMin) return null
  const risk = baseline.atr14 * rules.atrStop
  const stop = t.price - risk
  if (stop <= 0 || !Number.isFinite(risk)) return null
  return { symbol: symbol.symbol, name: symbol.name, fundamentalScore: f.value, fundamentalQuarter: f.periodEnd.slice(0, 7).replace('-', '/'),
    technicalScore: t.value, combinedScore: combined, ...(bulletin && { bulletin }), price: t.price, priceAt: t.priceAt,
    entry: t.price, stop, target: t.price + rules.targetR * risk, reasons: [...f.reasons, ...t.reasons] }
}
