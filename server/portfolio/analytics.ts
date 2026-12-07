import type { CashMovement, Holding, PortfolioAnalytics, PortfolioTrade, SignalChoice } from '../../shared/portfolio.ts'
import type { SignalJournalRow } from '../../shared/signal-journal.ts'
import { accountTrades, cents } from './accounting.ts'
import type { RecordedTrade } from './accounting.ts'

export function signalChoice(row: SignalJournalRow): SignalChoice | null {
  if (!row.candidate.signal_id || !row.primaryStrategy?.strategy_id || !row.primaryStrategy.strategy_version || !row.primaryStrategy.timeframe) return null
  return { id: row.signal_id, symbol: row.candidate.symbol, publishedAt: row.candidate.publishedAt,
    activatedAt: row.trade?.activatedAt ?? row.outcome?.activatedAt ?? null, strategy: row.primaryStrategy.strategy_id,
    entry: row.trade?.entry ?? row.outcome?.modelEntry ?? null, stop: row.candidate.stop }
}

export function ledgerAnalytics(records: PortfolioTrade[], rows: RecordedTrade[], holdings: Holding[],
  movements: CashMovement[], signals: SignalJournalRow[], dates: string[], prices: Map<string, Map<string, number>>,
  index: Map<string, number>, sector: Map<string, string | undefined>): PortfolioAnalytics {
  const effectiveAttribution = (row: PortfolioTrade) => row.side === 'SELL' ?
    row.positionAttribution ?? 'UNKNOWN' : row.attribution ?? 'UNKNOWN'
  const linked = new Set(records.flatMap(row => row.match ? [row.match.id] : []))
  const models = new Map(signals.map(row => [row.signal_id, row]))
  const contributions = new Map(holdings.map(row => [row.symbol,
    { symbol: row.symbol, sector: row.sector ?? null, realized: 0, unrealized: row.unrealized }]))
  for (const row of records) {
    if (row.realized === null) continue
    const current = contributions.get(row.symbol) ??
      { symbol: row.symbol, sector: sector.get(row.symbol) ?? null, realized: 0, unrealized: 0 }
    current.realized = cents(current.realized + row.realized)
    contributions.set(row.symbol, current)
  }
  const cashAt = (day: string | undefined) => {
    const flows = movements.filter(row => !day || row.date <= day)
    const fills = records.filter(row => !day || row.date <= day)
    if (!flows.length || (fills.length && flows.map(row => row.date).sort()[0] > fills.map(row => row.date).sort()[0])) return null
    const signed = (row: CashMovement) => row.kind === 'DEPOSIT' ? row.amount : -row.amount
    let cash = 0
    const inOrder = [...new Set([...flows.map(row => row.date), ...fills.map(row => row.date)])].sort()
    for (const date of inOrder) {
      cash += flows.filter(row => row.date === date).reduce((sum, row) => sum + signed(row), 0)
      cash += fills.filter(row => row.date === date).reduce((sum, row) =>
        sum + (row.side === 'BUY' ? -1 : 1) * row.price * row.quantity - row.fee, 0)
      if (cents(cash) < 0) return null
    }
    return cents(cash)
  }
  let previous: number | null = null, previousDay = '', multiplier = 1, peak = 1, uninterrupted = true
  const benchmarkBase = dates.flatMap(day => index.has(day) ? [index.get(day)!] : [ ]).at(0)
  const equity = dates.map(day => {
    const cash = cashAt(day)
    const open = accountTrades(rows.filter(row => row.date <= day)).holdings
    const marks = [...open].map(([symbol, position]) => {
      const close = prices.get(symbol)?.get(day)
      return close == null ? null : close * position.quantity
    })
    const current = cash == null || marks.some(mark => mark === null) ? null : cents(cash + marks.reduce<number>((sum, mark) => sum + (mark ?? 0), 0))
    if (current == null && previous !== null) uninterrupted = false
    if (current != null && previous != null && previous > 0 && uninterrupted) {
      const flow = movements.filter(row => row.date > previousDay && row.date <= day)
        .reduce((sum, row) => sum + (row.kind === 'DEPOSIT' ? row.amount : -row.amount), 0)
      if (current - flow < 0) uninterrupted = false
      else multiplier *= (current - flow) / previous
    } else if (current != null && previous != null && previous <= 0) uninterrupted = false
    previous = current
    previousDay = day
    peak = Math.max(peak, multiplier)
    const level = index.get(day)
    return { day, equity: current, returnPercent: current != null && uninterrupted ? (multiplier - 1) * 100 : null,
      benchmarkPercent: benchmarkBase && level ? (level / benchmarkBase - 1) * 100 : null,
      drawdownPercent: current != null && uninterrupted ? (multiplier / peak - 1) * 100 : null }
  })
  const matches = records.flatMap(row => {
    const match = row.match
    if (!match) return []
    const model = models.get(match.id)
    const modelEntry = model?.trade?.entry ?? model?.outcome?.modelEntry ?? match.entry
    const activated = model?.trade?.activatedAt ?? model?.outcome?.activatedAt ?? match.activatedAt
    const fills = records.filter(other => other.positionId === row.positionId)
    const isolated = row.operation === 'OPEN' && fills.every(other => other.id === row.id || other.side === 'SELL')
    const sales = isolated ? fills.filter(other => other.side === 'SELL') : []
    const closedQuantity = sales.reduce((sum, sale) => sum + sale.quantity, 0)
    const net = sales.length ? sales.reduce((sum, other) => sum + (other.realized ?? 0), 0) : null
    const attributedCost = (row.price * row.quantity + row.fee) * closedQuantity / row.quantity
    const risk = match.stop == null ? null : (row.price - match.stop) * closedQuantity
    const actualR = net != null && risk != null && risk > 0 ? net / risk : null
    // The model ledger stores gross prices. Actual net performance uses the user's recorded fees.
    const modelR = model?.trade?.rMultiple ?? null
    const actualLastSaleAt = sales.map(sale=>sale.executedAt).filter((at): at is string=>Boolean(at)).sort().at(-1)??null
    const modelExitDate = model?.trade?.exitDate??null
    const actualLastSaleDay = sales.map(sale=>sale.date).sort().at(-1)??null
    return [{ tradeId: row.id, positionId: row.positionId ?? null, signalId: match.id, symbol: row.symbol, modelEntry,
      executedPrice: row.price, delaySeconds: row.executedAt && activated ? (Date.parse(row.executedAt) - Date.parse(activated)) / 1000 : null,
      priceDifferencePercent: modelEntry ? (row.price / modelEntry - 1) * 100 : null,
      actualNetPercent: net == null || attributedCost <= 0 ? null : net / attributedCost * 100,
      actualLastSaleAt, modelExitDate, actualExitedBeforeModel: actualLastSaleDay && modelExitDate && actualLastSaleDay!==modelExitDate && closedQuantity===row.quantity ? actualLastSaleDay < modelExitDate : null,
      realizedQuantity: closedQuantity || null, actualR, modelGrossPercent: model?.trade?.returnPercent ?? null,
      modelNetPercent: null, modelR, rDifference: actualR != null && modelR != null ? actualR - modelR : null }]
  })
  const sourceKey=(value:string|undefined)=>value?.startsWith('MEMOBOT')?'MEMOBOT':value==='OWN'?'OWN':'UNKNOWN'
  const dateOfOpen=new Map(records.filter(row=>row.operation==='OPEN').map(row=>[row.positionId,row.date]))
  const open=accountTrades(rows).holdings
  const decisionSummary=['OWN','MEMOBOT','UNKNOWN'].map(source=>{
    const fills=records.filter(row=>sourceKey(row.positionAttribution)===source)
    const closed=fills.filter(row=>row.operation==='CLOSE').flatMap(row=>{
      const first=dateOfOpen.get(row.positionId)
      return first?[(Date.parse(row.date)-Date.parse(first))/86400000]:[]
    })
    const marks=holdings.filter(holding=>sourceKey(open.get(holding.symbol)?.attribution)===source)
    return {source,positions:fills.filter(row=>row.operation==='OPEN').length,sells:fills.filter(row=>row.side==='SELL').length,
      fees:cents(fills.reduce((a,row)=>a+row.fee,0)),realized:cents(fills.reduce((a,row)=>a+(row.realized??0),0)),
      unrealized:marks.some(row=>row.unrealized==null)?null:cents(marks.reduce((a,row)=>a+(row.unrealized??0),0)),
      avgCalendarDays:closed.length?closed.reduce((a,n)=>a+n,0)/closed.length:null}
  })
  return { costMethod: 'Komisyon dahil hareketli ağırlıklı ortalama', decisionSummary, cash: cashAt(undefined), movements,
    equity, portfolioReturn: equity.at(-1)?.returnPercent ?? null, contribution: [...contributions.values()],
    coverage: { holdings: holdings.length, priced: holdings.filter(row => row.value != null).length,
      missing: holdings.filter(row => row.value == null).map(row => row.symbol),
      knownCost: cents(holdings.reduce((sum, row) => sum + (row.value == null ? 0 : row.cost), 0)),
      totalCost: cents(holdings.reduce((sum, row) => sum + row.cost, 0)) },
    own: records.filter(row => effectiveAttribution(row) === 'OWN').reverse(),
    botSupported: records.filter(row => ['MEMOBOT_MATCHED', 'MEMOBOT_UNLINKED'].includes(effectiveAttribution(row))).reverse(),
    unknown: records.filter(row => effectiveAttribution(row) === 'UNKNOWN').reverse(),
    modelOnly: signals.filter(row => !linked.has(row.signal_id)).map(row => ({
      id: row.signal_id, day: row.day, symbol: row.candidate.symbol, strategy: row.primaryStrategy?.strategy_id ?? null,
      status: row.status, returnPercent: ['TARGET', 'STOP', 'TIMEOUT'].includes(row.status) ? row.trade?.returnPercent ?? null : null,
      openCloseReturnPercent: row.trade?.openCloseReturnPercent ??
        (row.outcome?.status === 'AT_CLOSE' ? row.outcome.returnPercent : null),
    })), matches }
}
