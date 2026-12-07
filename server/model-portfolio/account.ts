import { roundStockTick, stockTickAligned } from '../monitor/price-tick.ts'
import type { ModelPortfolioAccount, ModelPortfolioFill, ModelPortfolioRevision } from '../../shared/model-portfolio.ts'

export interface SessionPrice {
  open: number
  high: number
  low: number
  close: number
  volume: number | null
  lower?: number
  upper?: number
}

export const startingCapital = 100_000
export const feeRate = 0.001
export const slippageRate = 0.001

export function initialModelAccount(): ModelPortfolioAccount {
  return { cash: startingCapital, value: startingCapital, startingCash: startingCapital, fees: 0, positions: [] }
}

export function settleModelPortfolio(account: ModelPortfolioAccount, revision: ModelPortfolioRevision,
  prices: ReadonlyMap<string, SessionPrice>, settledAt: string) {
  if (revision.settledAt) return { account, revision }
  const positions = new Map(account.positions.map(row => [row.symbol, { ...row }]))
  const valid = (bar?: SessionPrice): bar is SessionPrice => Boolean(bar && bar.volume !== null && bar.volume > 0 &&
    [bar.open, bar.high, bar.low, bar.close].every(n => Number.isFinite(n) && n > 0) &&
    bar.low <= Math.min(bar.open, bar.close) && bar.high >= Math.max(bar.open, bar.close))
  let cash = account.cash
  let fees = account.fees
  const fills: ModelPortfolioFill[] = []
  const order = revision.decisions.filter(row => row.action !== 'TUT').sort((a, b) =>
    Number(a.action === 'AL') - Number(b.action === 'AL') || b.targetWeight - a.targetWeight || a.symbol.localeCompare(b.symbol))
  const openingValue = cash + [...positions.values()].reduce((sum, row) => {
    const bar = prices.get(row.symbol)
    return sum + row.units * (valid(bar) ? bar.open : row.mark)
  }, 0)
  const missingHoldingMark = [...positions.values()].some(row => !valid(prices.get(row.symbol)))
  const filledExits = new Set<string>()
  const plannedExits = new Set(order.filter(row => row.action === 'ÇIKAR').map(row => row.symbol))
  for (const decision of order) {
    if (decision.action === 'TUT') continue
    const skipped = (reason: string) => fills.push({ symbol: decision.symbol, action: decision.action as 'AL' | 'ÇIKAR',
      state: 'SKIPPED', price: null, units: 0, fee: 0, reason })
    const bar = prices.get(decision.symbol)
    const buy = decision.action === 'AL'
    if (!valid(bar) || !Number.isFinite(bar.upper) || !Number.isFinite(bar.lower)) {
      skipped('Doğrulanmış seans mumu veya resmî fiyat marjı yok.')
      continue
    }
    if ((buy && bar.open >= bar.upper!) || (!buy && bar.open <= bar.lower!) || bar.open > bar.upper! || bar.open < bar.lower!) {
      skipped('Açılış fiyatı işlem yönünde fiyat marjına temas etti.')
      continue
    }
    if (buy && (missingHoldingMark || [...plannedExits].some(symbol => !filledExits.has(symbol)))) {
      skipped('Portföy değeri veya planlanan çıkış doğrulanamadı.')
      continue
    }
    const stop = revision.stops[decision.symbol] ?? null
    if (buy && stop !== null && bar.open <= stop) {
      skipped('Açılış fiyatı takip stopunun altında veya eşitinde.')
      continue
    }
    const price = roundStockTick(buy ? bar.open * (1 + slippageRate) : bar.open * (1 - slippageRate), buy ? 'UP' : 'DOWN')
    if (price === null || !stockTickAligned(bar.open) || price >= bar.upper! || price <= bar.lower! || price > bar.high || price < bar.low) {
      skipped('Açılışta fiyat adımı ve marj içinde dolum simüle edilemedi.')
      continue
    }
    const units = buy ? Math.floor(Math.min(cash, openingValue * decision.targetWeight) / (price * (1 + feeRate))) :
      positions.get(decision.symbol)?.units ?? 0
    if (units <= 0 || (buy && positions.has(decision.symbol))) {
      skipped('Gerçekleşebilir adet veya kullanılabilir nakit yok.')
      continue
    }
    const fee = price * units * feeRate
    fees += fee
    cash += (buy ? -1 : 1) * price * units - fee
    if (buy) positions.set(decision.symbol, { symbol: decision.symbol, sector: decision.sector, units,
      unitCost: price * (1 + feeRate), entryDay: revision.executeDay, stop, mark: bar.close, markDay: revision.executeDay,
      score: decision.score ?? 0 })
    else { positions.delete(decision.symbol); filledExits.add(decision.symbol) }
    fills.push({ symbol: decision.symbol, action: decision.action, state: 'FILLED', units, price, fee,
      reason: 'Sonraki seans açılışı; komisyon ve fiyat kayması uygulandı.' })
  }
  for (const row of positions.values()) {
    const bar = prices.get(row.symbol)
    if (valid(bar)) { row.mark = bar.close; row.markDay = revision.executeDay }
  }
  const next = { ...account, cash: Math.max(0, cash), fees, positions: [...positions.values()],
    value: Math.max(0, cash) + [...positions.values()].reduce((sum, row) => sum + row.units * row.mark, 0) }
  return { account: next, revision: { ...revision, settledAt, fills, value: next.value, cash: next.cash } }
}
