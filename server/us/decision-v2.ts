import type { UsScanDecision, UsScanReport, UsTechnicalSignal } from '../../shared/us-market.ts'
import { technicalV2, type TechnicalV2Evidence } from '../monitor/technical-v2.ts'
import type { Bar } from '../strategy/data.ts'

export const usDecisionVersion = 'us-decision-v2-full-catalog-2'
type Trend = UsScanReport['results'][number]['regime']
type Row = UsScanReport['results'][number]

export interface UsDecisionMemory {
  key: string
  barEnd: string
  since: string | null
  direction: 'AL' | 'SAT' | null
  seenSetup: boolean
  state?: 'FIRST' | 'REENTRY'
}

export function trackUsDecision(row: Row, report: UsScanReport, previous: UsDecisionMemory | undefined) {
  const { decision, barEnd } = row
  if (!decision || !barEnd || barEnd !== report.marketBarEnd || row.reason) return undefined
  const key = [row.exchange, report.settings.feed, report.policyVersion, decision.version,
    row.signals.map(signal => signal.strategy + '/' + signal.version).sort().join(',')].join('/')
  const prior = previous?.key === key ? previous : undefined
  if (prior && barEnd < prior.barEnd) return undefined
  const active = new Set(row.signals.filter(signal => signal.direction !== 'BEKLE').map(signal => signal.direction))
  if (decision.direction === 'BEKLE') {
    if (!active.size && row.signals.filter(signal => !signal.applicability || signal.applicability === 'APPLICABLE').every(signal => signal.available === true) && (!prior || barEnd > prior.barEnd)) {
      return { key, barEnd, since: null, direction: null, seenSetup: prior?.seenSetup ?? false } satisfies UsDecisionMemory
    }
    return undefined
  }
  if (prior && prior.direction !== decision.direction && barEnd === prior.barEnd) return undefined
  const since = prior?.direction === decision.direction ? prior.since ?? barEnd : barEnd
  const state = prior?.direction === decision.direction ? prior.state ?? 'FIRST' : prior?.seenSetup ? 'REENTRY' : 'FIRST'
  decision.episode = {
    since, state: since === barEnd ? state : 'CONTINUES',
    id: [row.symbol, key, decision.direction, since].join('/'),
  }
  return { key, barEnd, since, direction: decision.direction, state, seenSetup: true } satisfies UsDecisionMemory
}

function tradePlan(signal: UsTechnicalSignal, close: number, support: number, resistance: number) {
  const up = signal.direction === 'AL'
  const sign = up ? 1 : -1
  const entry = up ? signal.entry ?? close : close
  const valid = (value: number | null, direction: number): value is number =>
    value !== null && Number.isFinite(value) && value > 0 && (value - entry) * direction >= 0.01 - 1e-8
  const stop = [signal.stop, up ? support : resistance].find(value => valid(value, -sign))
  if (!(entry > 0 && Number.isFinite(entry)) || stop === undefined || stop === null) return null
  const risk = Math.abs(entry - stop)
  const barrier = up ? resistance : support
  const targets = [signal.target, barrier].filter((value): value is number => valid(value, sign))
  const target = targets.length ? (up ? Math.min(...targets) : Math.max(...targets)) : entry + sign * 2 * risk
  const rewardRisk = Math.abs(target - entry) / risk
  const targetSource = targets.length === 0 ? 'RISK_MULTIPLE' as const : target === barrier ? 'LEVEL' as const : 'STRATEGY' as const
  return valid(target, sign) && rewardRisk >= 1.5 ? { ...signal, entry, stop, target, rewardRisk, targetSource } : null
}

export function decideUsScan({ bar, prior, support, resistance, signals, regime, fundamentalScore, decisionAt, marketBarEnd }: {
  bar: Bar | undefined
  prior: readonly Bar[]
  support: number | null
  resistance: number | null
  signals: readonly UsTechnicalSignal[]
  regime: Trend
  fundamentalScore: number | null
  decisionAt: string
  marketBarEnd: string | null
}): UsScanDecision {
  const baseline = prior.length === 20 && prior.every(candle => candle.volume !== null && Number.isFinite(candle.volume) && candle.volume > 0) ?
    prior.reduce((sum, candle) => sum + (candle.volume ?? 0), 0) / prior.length : null
  const volumeRatio = bar?.volume != null && Number.isFinite(bar.volume) && bar.volume >= 0 &&
    baseline !== null && Number.isFinite(baseline) && baseline > 0 && Number.isFinite(bar.volume / baseline) ? bar.volume / baseline : null
  const empty: UsScanDecision = {
    version: usDecisionVersion, direction: 'BEKLE', reason: '', score: null, threshold: null,
    breakdown: { setup: 0, statistics: 0, levels: 0, market: 0, liquidity: 0 },
    statisticsStatus: 'UNAPPROVED', fundamentalScore, volumeRatio, plan: null,
  }
  const wait = (reason: string) => ({ ...empty, reason })
  if (!bar || bar.end !== marketBarEnd || support === null || resistance === null || volumeRatio === null || regime === 'VERİ_EKSİK') {
    return wait('Güncel kapanış, piyasa bağlamı, hacim veya kritik seviyeler eksik.')
  }
  const cutoff = Date.parse(decisionAt)
  const observedInTime = (candle: Bar) => {
    const closed = Date.parse(candle.end)
    const observed = Date.parse(candle.receivedAt)
    return Number.isFinite(closed) && Number.isFinite(observed) && closed <= observed && observed <= cutoff
  }
  if (!Number.isFinite(cutoff) || !observedInTime(bar) || prior.some(candle => !observedInTime(candle)) ||
    !Number.isFinite(bar.open) || !Number.isFinite(bar.close) || bar.open <= 0 || bar.close <= 0 ||
    !Number.isFinite(support) || !Number.isFinite(resistance) || support <= 0 || resistance < support) {
    return wait('Karar anı, fiyat veya gözlem zamanları doğrulanamadı.')
  }
  const applicable = signals.filter(signal => !signal.applicability || signal.applicability === 'APPLICABLE')
  if (!applicable.some(signal => signal.available === true)) return wait('Uygulanabilir stratejilerden doğrulanmış çıktı alınamadı.')
  const active = applicable.filter(signal => signal.available !== false && signal.direction !== 'BEKLE')
  if (!active.length) return wait('Teyitli teknik tetik oluşmadı.')
  if (active.some(signal => signal.direction !== active[0].direction)) return wait('AL ve SAT tetikleri çelişiyor.')
  const up = active[0].direction === 'AL'
  const plan = active.map(signal => tradePlan(signal, bar.close, support, resistance))
    .filter(value => value !== null).sort((a, b) => b.rewardRisk - a.rewardRisk)[0]
  const aligned = regime === (up ? 'ALIM_LEHİNE' : 'RİSKLİ')
  const threshold = aligned ? 60 : 65
  const priceConfirmed = up ? bar.close > bar.open : bar.close < bar.open
  const points = (component: TechnicalV2Evidence['component'], family: string, value: number): TechnicalV2Evidence => ({
    id: family, family, component, points: value, observedAt: decisionAt, sourceAt: bar.end, approved: true,
  })
  const result = technicalV2([
    points('setup', 'RULE_SETUP', priceConfirmed ? 25 : 15),
    points('levels', 'USD_TRADE_PLAN', plan ? plan.rewardRisk >= 2 ? 25 : 20 : 0),
    points('market', 'US_BENCHMARKS', aligned ? 20 : regime === 'NÖTR' ? 10 : 0),
    points('liquidity', 'VOLUME_CONFIRMATION', volumeRatio >= 1.5 ? 15 : volumeRatio >= 1 ? 10 : volumeRatio >= 0.8 ? 5 : 0),
  ], decisionAt)
  // The active technical pilot has a maximum of 85 until statistics are approved.
  // Keep experimental ranking separate from directional decisions and execution.
  const combinedPreview = result.total !== null && Number.isFinite(result.total) &&
    fundamentalScore !== null && Number.isFinite(fundamentalScore) && fundamentalScore >= 0 && fundamentalScore <= 100
    ? { version: 'us-combined-shadow-1', score: Math.round(0.7 * Math.min(100, Math.max(0, result.total / 85 * 100)) + 0.3 * fundamentalScore),
      normalizedTechnical: Math.round(Math.min(100, Math.max(0, result.total / 85 * 100))),
      fundamentalWeight: 0.3, status: 'SHADOW' as const }
    : undefined
  const scored = { ...empty, score: result.total, threshold, breakdown: result.breakdown, combinedPreview }
  if (up && regime === 'RİSKLİ') return { ...scored, reason: 'Riskli piyasa rejimi yeni alımı durdurdu.' }
  if (!plan) return { ...scored, reason: 'Geçerli giriş, zarar kes ve en az 1,5 kâr/risk oranı birlikte oluşmadı.' }
  if (!priceConfirmed) return { ...scored, reason: 'Son mum tetik yönünde kapanmadı.' }
  if (volumeRatio < 1) return { ...scored, reason: 'Hacim, önceki 20 mum ortalamasını karşılamadı.' }
  if (result.total === null || result.total < threshold) return { ...scored, reason: 'ABD pilot karar eşiği karşılanmadı.' }
  const reason = up ? 'Teknik tetik, kapanış, hacim ve USD işlem planı teyit edildi.'
    : 'Hisseye özgü aşağı yönlü tetik kapanış ve hacimle teyit edildi.'
  return { ...scored, direction: plan.direction, reason, plan: { ...plan, reason, score: result.total } }
}
