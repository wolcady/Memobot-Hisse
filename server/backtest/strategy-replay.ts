import type { ReplayObservedTrade, ReplaySummary, StrategyReplayConfig } from '../../shared/strategy-replay.ts'

export const replayStep = 15 * 60_000

export interface ReplayBar {
  start: string
  end: string
  observedAt: string
  open: number
  high: number
  low: number
  close: number
  volume: number | null
}

export interface ReplayPlan {
  id: string
  symbol: string
  session: string
  at: string
  strategy: string
  version: string
  order: 'BREAKOUT' | 'LIMIT'
  entry: number
  stop: number
  target: number
  regular: { open: number; close: number } | null
  bars: readonly ReplayBar[]
  benchmark: readonly ReplayBar[]
}

export const validReplayLevels = (entry: number, stop: number, target: number) =>
  [entry, stop, target].every(Number.isFinite) && stop > 0 && entry > stop && target > entry

const iso = (at: number) => new Date(at).toISOString()

function series(rows: readonly ReplayBar[], assessed: number) {
  const byStart = new Map<number, ReplayBar>()
  const duplicates = new Set<number>()
  for (const row of rows) {
    const start = Date.parse(row.start)
    const end = Date.parse(row.end)
    const observed = Date.parse(row.observedAt)
    if (!Number.isFinite(start) || end !== start + replayStep || !Number.isFinite(observed) || observed < end || observed > assessed) continue
    if (![row.open, row.high, row.low, row.close].every(Number.isFinite) ||
      row.low <= 0 || row.high < Math.max(row.open, row.close) || row.low > Math.min(row.open, row.close) ||
      byStart.has(start)) {
      byStart.delete(start)
      duplicates.add(start)
    } else if (!duplicates.has(start)) byStart.set(start, row)
  }
  return byStart
}

export function replayPlan(plan: ReplayPlan, config: Pick<StrategyReplayConfig, 'commissionBps' | 'slippageBps' | 'maxHoldBars'>, assessed: number,
  factors = { stop: 1, target: 1 }): ReplayObservedTrade {
  const { id, symbol, session, at, strategy, version, regular } = plan
  const base = {
    id, symbol, session, at, strategy, version, entryAt: null, exitAt: null, outcomeObservedAt: null, fillEntry: null, fillExit: null,
    netPercent: null, netR: null, benchmarkPercent: null, ambiguous: false,
  }
  const skipped = (status: 'NO_TRIGGER' | 'DATA_MISSING', detail: string): ReplayObservedTrade => ({ ...base, status, detail })
  const decided = Date.parse(at)
  const stop = plan.entry - (plan.entry - plan.stop) * factors.stop
  const target = plan.entry + (plan.target - plan.entry) * factors.target
  if (!Number.isFinite(assessed) || !Number.isFinite(config.commissionBps) || config.commissionBps < 0 || config.commissionBps >= 10000 ||
    !Number.isFinite(config.slippageBps) || config.slippageBps < 0 || config.slippageBps >= 10000 ||
    !Number.isSafeInteger(config.maxHoldBars) || config.maxHoldBars < 1) {
    return skipped('DATA_MISSING', 'Simülasyon maliyetleri, süre veya değerlendirme zamanı geçersiz.')
  }
  if (!regular || !Number.isFinite(regular.open) || !Number.isFinite(regular.close) ||
    regular.close <= regular.open || regular.close - regular.open > 48 * replayStep ||
    !Number.isFinite(decided) || decided > assessed || !validReplayLevels(plan.entry, stop, target)) {
    return skipped('DATA_MISSING', 'Seans, zaman damgası veya işlem seviyeleri doğrulanamadı.')
  }
  const schedule: number[] = []
  for (let start = regular.open; start + replayStep <= regular.close && schedule.length <= 48; start += replayStep) {
    if (start >= decided) schedule.push(start)
  }
  if (!schedule.length) return skipped('NO_TRIGGER', 'Karardan sonra aynı seansta uygun mum kalmadı.')
  const stock = series(plan.bars, assessed)
  const benchmark = series(plan.benchmark, assessed)
  let entered: { at: number; price: number; index: number } | null = null
  const close = (status: 'TARGET' | 'STOP' | 'SESSION_END' | 'TIMEOUT', value: number, entered: { at: number; price: number },
    time: number, ambiguous: boolean, detail: string): ReplayObservedTrade => {
    const fee = config.commissionBps / 10000
    const slip = config.slippageBps / 10000
    const buy = entered.price * (1 + slip) * (1 + fee)
    const sell = value * (1 - slip) * (1 - fee)
    const first = benchmark.get(entered.at)
    const last = benchmark.get(time)
    return {
      ...base, status, entryAt: iso(entered.at), exitAt: iso(time + replayStep), outcomeObservedAt: stock.get(time)?.observedAt ?? null, fillEntry: entered.price,
      fillExit: value, netPercent: (sell / buy - 1) * 100, netR: (sell - buy) / (entered.price - stop),
      benchmarkPercent: first && last ? (last.close / first.open - 1) * 100 : null, ambiguous, detail,
    }
  }
  for (const [index, stamp] of schedule.entries()) {
    const bar = stock.get(stamp)
    if (!bar) return skipped('DATA_MISSING', entered ? 'Açık işlem döneminde arşiv mumu eksik.' : 'Girişten önce beklenen arşiv mumu eksik.')
    let intrabarEntry = false
    if (!entered) {
      const crossed = plan.order === 'BREAKOUT' ? bar.high >= plan.entry : bar.low <= plan.entry
      if (!crossed) continue
      const openFill = plan.order === 'BREAKOUT' ? bar.open >= plan.entry : bar.open <= plan.entry
      const fill = openFill ? bar.open : plan.entry
      if (fill <= stop || fill >= target) return skipped('NO_TRIGGER', 'Açılışta planın zarar kes veya hedef aralığı aşılmış.')
      entered = { at: stamp, price: fill, index }
      intrabarEntry = !openFill
    }
    const fresh = entered.index === index
    if (!fresh && bar.open <= stop) return close('STOP', bar.open, entered, stamp, false, 'Zarar kes seviyesinin altında açılış.')
    if (!fresh && bar.open >= target) return close('TARGET', bar.open, entered, stamp, false, 'Kâr al seviyesinin üzerinde açılış.')
    if (bar.low <= stop) return close('STOP', stop, entered, stamp, bar.high >= target || intrabarEntry,
      bar.high >= target ? 'Aynı mumda iki seviye görüldü. Zarar kes önce varsayıldı.' :
        intrabarEntry ? 'Giriş ve zarar kes aynı mumda görüldü. İhtiyatlı kapanış.' : 'Zarar kes seviyesi.')
    if (bar.high >= target && !(fresh && intrabarEntry && plan.order === 'LIMIT')) return close('TARGET', target, entered, stamp, false, 'Kâr al seviyesi.')
    if (index - entered.index + 1 >= config.maxHoldBars) return close('TIMEOUT', bar.close, entered, stamp, false, 'Azami mum sayısı doldu.')
    if (index === schedule.length - 1) return close('SESSION_END', bar.close, entered, stamp, false, 'Sürekli seansın son mumu.')
  }
  return skipped('NO_TRIGGER', 'Seans içinde giriş koşulu oluşmadı.')
}

const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null

export function replaySummary(rows: readonly ReplayObservedTrade[]): ReplaySummary {
  const completed = rows.filter(row => row.netR !== null && Number.isFinite(row.netR) && row.netPercent !== null && Number.isFinite(row.netPercent))
    .sort((a, b) => (a.exitAt ?? '').localeCompare(b.exitAt ?? '') || a.id.localeCompare(b.id))
  let peak = 0
  let balance = 0
  let drawdown = 0
  for (const row of completed) {
    balance += row.netR!
    peak = Math.max(peak, balance)
    drawdown = Math.max(drawdown, peak - balance)
  }
  const excess = completed.flatMap(row => row.benchmarkPercent === null || !Number.isFinite(row.benchmarkPercent) ? [] : [row.netPercent! - row.benchmarkPercent])
  return {
    signals: rows.length, resolved: completed.length, noTrigger: rows.filter(row => row.status === 'NO_TRIGGER').length,
    dataMissing: rows.filter(row => row.status === 'DATA_MISSING').length, conservativeStops: rows.filter(row => row.ambiguous).length,
    winPercent: completed.length ? completed.filter(row => row.netR! > 0).length / completed.length * 100 : null,
    meanNetPercent: mean(completed.map(row => row.netPercent!)), meanNetR: mean(completed.map(row => row.netR!)),
    maxCumulativeDrawdownR: completed.length ? drawdown : null, meanExcessPercentagePoints: mean(excess), benchmarkPairs: excess.length,
  }
}
