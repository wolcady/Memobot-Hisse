import type { ModelPortfolioAccount, ModelPortfolioCandidate, ModelPortfolioMove, ModelPortfolioFill } from '../../shared/model-portfolio.ts'
import type { UsDailyBar } from '../../shared/us-market.ts'
import { modelPortfolioPlan } from '../model-portfolio/plan.ts'
import type { UsUniverseRank } from './universe-ranking.ts'

export const usModelRules = { size: 10, positionLimit: 0.10, sectorLimit: 0.25, replacementGain: 5 }
export const usModelFee = 0.001
export const usModelSlippage = 0.001
export interface UsModelRevision {
  day: string; executeDay: string; recordedAt: string; settledAt: string | null
  decisions: ModelPortfolioMove[]; fills: ModelPortfolioFill[]
}
export interface UsModelMark { day: string; value: number; benchmark: number; complete: boolean }
export interface UsModelState {
  currency: 'USD'; account: ModelPortfolioAccount; revisions: UsModelRevision[]; marks: UsModelMark[]
}
export function initialUsModel(): UsModelState {
  return { currency: 'USD', account: { cash: 100_000, value: 100_000, startingCash: 100_000, fees: 0, positions: [] }, revisions: [], marks: [] }
}
export function planUsModel(state: UsModelState, ranked: readonly UsUniverseRank[],
  fundamentals: ReadonlyMap<string, { score: number | null; sector: string }>, day: string, executeDay: string, recordedAt: string): UsModelRevision {
  const candidates = new Map<string, ModelPortfolioCandidate>()
  for (const rank of ranked) {
    const fact = fundamentals.get(rank.symbol)
    if (!fact || fact.score === null || fact.score < 50 || rank.score < 65 || !rank.above200 || rank.dollarVolume < 1_000_000) continue
    const score = Math.round(0.5 * fact.score + 0.5 * rank.score)
    candidates.set(rank.symbol, { symbol: rank.symbol, sector: fact.sector, score, decision: 'BUY',
      reason: 'Temel ve günlük teknik puan eşit ağırlıklı; trend ve likidite filtresi geçti.' })
  }
  const bySymbol = new Map(ranked.map(row => [row.symbol, row]))
  for (const position of state.account.positions) {
    const rank = bySymbol.get(position.symbol)
    const current = candidates.get(position.symbol)
    candidates.set(position.symbol, { symbol: position.symbol, sector: position.sector, score: current?.score ?? null,
      decision: !rank ? 'WAIT_DATA' : !rank.above200 && rank.score < 45 ? 'EXIT' : 'HOLD',
      reason: !rank ? 'Güncel veri eksik; pozisyon korunuyor.' : !rank.above200 && rank.score < 45 ? 'Uzun vadeli trend ve puan bozuldu.' : 'Haftalık takip sürüyor.' })
  }
  const holdings = state.account.positions.map(row => ({ ...row, weight: row.units * row.mark / state.account.value }))
  const complete = state.account.positions.every(row => row.markDay === day)
  const plan = modelPortfolioPlan(holdings, [...candidates.values()].filter(row => complete || row.decision !== 'BUY'), usModelRules)
  return { day, executeDay, recordedAt, settledAt: null, decisions: plan.decisions, fills: [] }
}
function valid(bar?: UsDailyBar): bar is UsDailyBar {
  return Boolean(bar && [bar.open, bar.high, bar.low, bar.close, bar.volume].every(Number.isFinite) &&
    bar.low > 0 && bar.volume > 0 && bar.high >= Math.max(bar.open, bar.close) && bar.low <= Math.min(bar.open, bar.close))
}
export function settleUsModel(state: UsModelState, revision: UsModelRevision, bars: ReadonlyMap<string, UsDailyBar>, at: string) {
  if (revision.settledAt) return
  const account = state.account
  const positions = new Map(account.positions.map(row => [row.symbol, row]))
  const complete = account.positions.every(row => valid(bars.get(row.symbol)))
  const value = account.cash + account.positions.reduce((sum, row) => sum + row.units * (bars.get(row.symbol)?.open ?? row.mark), 0)
  let exitFailed = false
  for (const move of revision.decisions.filter(row => row.action !== 'TUT').sort((a,b) => Number(a.action === 'AL') - Number(b.action === 'AL') || b.targetWeight - a.targetWeight)) {
    const buy = move.action === 'AL'
    const action = buy ? 'AL' : 'ÇIKAR'
    const bar = bars.get(move.symbol)
    const price = valid(bar) ? Math.round(bar.open * (1 + (buy ? 1 : -1) * usModelSlippage) * 100) / 100 : 0
    const units = buy && price > 0 ? Math.floor(Math.min(account.cash, value * move.targetWeight) / (price * (1 + usModelFee))) : positions.get(move.symbol)?.units ?? 0
    if (!valid(bar) || price <= 0 || price < bar.low || price > bar.high || units <= 0 ||
      (buy && (!complete || exitFailed || positions.has(move.symbol)))) {
      if (!buy) exitFailed = true
      revision.fills.push({ symbol: move.symbol, action, state: 'SKIPPED', price: null, units: 0, fee: 0, reason: 'Doğrulanmış sanal açılış dolumu veya bütçe yok.' })
      continue
    }
    const fee = price * units * usModelFee
    account.cash += (buy ? -1 : 1) * price * units - fee
    account.fees += fee
    if (buy) positions.set(move.symbol, { symbol: move.symbol, sector: move.sector, units, unitCost: price * (1 + usModelFee),
      entryDay: revision.executeDay, stop: null, mark: bar.close, markDay: revision.executeDay, score: move.score ?? 0 })
    else positions.delete(move.symbol)
    revision.fills.push({ symbol: move.symbol, action, state: 'FILLED', price, units, fee, reason: 'Sanal sonraki seans açılışı; maliyet dahil.' })
  }
  account.positions = [...positions.values()]
  account.value = account.cash + account.positions.reduce((sum, row) => sum + row.units * row.mark, 0)
  revision.settledAt = at
}
export function markUsModel(state: UsModelState, day: string, bars: ReadonlyMap<string, UsDailyBar>, benchmark: number) {
  if (!Number.isFinite(benchmark) || benchmark <= 0) return
  for (const row of state.account.positions) {
    const bar = bars.get(row.symbol)
    if (valid(bar)) { row.mark = bar.close; row.markDay = day }
  }
  state.account.value = state.account.cash + state.account.positions.reduce((sum, row) => sum + row.units * row.mark, 0)
  state.marks = [...state.marks.filter(row => row.day !== day), { day, value: state.account.value, benchmark,
    complete: state.account.positions.every(row => row.markDay === day) }].sort((a,b) => a.day.localeCompare(b.day))
}
