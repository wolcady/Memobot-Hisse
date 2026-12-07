import type { SignalJournalRow } from '../../shared/signal-journal.ts'
import type { PortfolioTrade } from '../../shared/portfolio.ts'

export function rewardRisk(entry:number|null,stop:number,target:number) {
  return entry != null && entry>stop && entry<target ? (target-entry)/(entry-stop) : null
}
export function auditSignal(row:SignalJournalRow, fills:PortfolioTrade[]) {
  const c=row.candidate, o=row.outcome, model=row.trade?.entry ?? o?.modelEntry ?? null
  const seconds=(a?:string|null,b?:string|null)=>a && b ? (Date.parse(a)-Date.parse(b))/1000 : null
  const pct=(a?:number|null,b?:number|null)=>a && b ? (a/b-1)*100 : null
  return {signal_id:row.signal_id, decision_id:c.decision_id ?? null, primary:row.primaryStrategy, supporting:row.supportingStrategies,
    marketAt:c.priceAt, receivedAt:c.receivedAt ?? null, decisionAt:c.decidedAt ?? null, publishedAt:c.publishedAt,
    triggeredAt:o?.activatedAt ?? null, modelEntryAt:row.trade?.activatedAt ?? o?.activatedAt ?? null,
    entryObservedAt:row.trade?.entryObservedAt ?? o?.entryObservedAt ?? null,
    dataDelaySeconds:seconds(c.receivedAt,c.priceAt), trigger:c.entry, firstObservedEligible:model, modelEntry:model,
    plannedRR:rewardRisk(c.entry,c.stop,c.target), modelRR:rewardRisk(model,c.stop,c.target),
    modelGapPercent:pct(model,c.entry), triggerClosePercent:pct(o?.close,c.entry), modelClosePercent:pct(o?.close,model),
    fills:fills.filter(f=>f.match?.id===row.signal_id).map(f=>({id:f.id,at:f.executedAt,price:f.price,
      delaySeconds:seconds(f.executedAt,o?.activatedAt),slippagePercent:pct(f.price,model),rr:rewardRisk(f.price,c.stop,c.target)}))}
}
export const ownership=[{group:'Ahlatcı',symbols:['AHGAZ','ENERY'],asOf:'2026-09-30',knownFrom:'2026-12-03',
  sharePercent:72.86,source:'https://www.kap.org.tr/tr/api/file/download/4028328da17e515d01a1b08ede292c9a'}]
export const groupOf=(symbol:string,day:string)=>ownership.find(row=>row.knownFrom<=day && row.symbols.includes(symbol))?.group ?? null
