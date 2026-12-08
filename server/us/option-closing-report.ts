import type { DatabaseSync } from 'node:sqlite'
import type { UsOptionRecommendation,UsOptionScanProgress,UsOptionView } from '../../shared/us-market.ts'
import { optionDay } from './options-strategy.ts'
type Record=UsOptionRecommendation
const finite=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)
const round=(v:number)=>Math.round(v*100)/100
const dayMs=86400000
const feeds=['opra','indicative'] as const
const date=(at:string|null|undefined)=>{const n=Date.parse(at??'');return Number.isFinite(n)?optionDay(n):null}
const inDay=(at:string|null|undefined,day:string,now:number)=>date(at)===day&&Date.parse(at!)<=now
const before=(at:string|null|undefined,day:string,now:number)=>{const d=date(at);return d!==null&&d<=day&&Date.parse(at!)<=now}
type Snapshot=Pick<UsOptionView,'portfolio'|'risk'|'learning'|'settings'|'error'>
function countBy(values:readonly string[]){
 const counts=new Map<string,number>()
 for(const v of values)counts.set(v,(counts.get(v)??0)+1)
 return [...counts].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).map(([reason,count])=>({reason,count}))
}
export function buildOptionClosingReport(db:DatabaseSync,day:string,now:number,scans:readonly UsOptionScanProgress[],snapshot?:Snapshot){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||day>optionDay(now))throw Error('Opsiyon rapor günü geçersiz.')
 const generatedAt=new Date(now).toISOString(),sameDay=optionDay(now)===day
 // Historical reports never read today's mutable mark/stop/account state as yesterday's closing snapshot.
 const live=sameDay?snapshot:undefined
 const start=new Date(Date.parse(day)-dayMs).toISOString(),end=new Date(Math.min(now,Date.parse(day)+2*dayMs)).toISOString()
 const records=db.prepare("SELECT value FROM us_option_records WHERE at<=? AND (status='OPEN' OR at>=? OR json_extract(value,'$.closedAt')>=?) ORDER BY at,id")
 .all(end,start,start).map(row=>JSON.parse(String(row.value)) as Record).filter(r=>before(r.at,day,now))
 const entered=records.filter(r=>inDay(r.at,day,now)),closed=records.filter(r=>inDay(r.closedAt,day,now))
 const open=records.filter(r=>!before(r.closedAt,day,now))
 const moves=db.prepare("SELECT record_id,kind,at,cash_cents,pnl_cents FROM us_option_cash_journal WHERE at>=? AND at<=? ORDER BY at,record_id,kind").all(start,end)
 .filter(r=>inDay(String(r.at),day,now))
 const closedRows=closed.map(r=>{
  const e=r.portfolioEntry,exit=r.exitBid
  const sell=moves.find(m=>m.record_id===r.id&&m.kind==='SELL'&&m.at===r.closedAt)
  const expected=e&&finite(exit)&&exit>=0?Math.round(exit*e.multiplier*e.quantity*100)-Math.round(e.costUsd*100):null
  const verified=expected!==null&&sell&&Number(sell.pnl_cents)===expected&&Number(sell.cash_cents)===Math.round(exit!*e!.multiplier*e!.quantity*100)&&r.status!=='EXPIRED_UNMEASURED'
  return {id:r.id,symbol:r.symbol,contract:r.contract.symbol,side:r.contract.side,feed:r.optionFeed,strategy:r.strategy,entryAt:r.at,closedAt:r.closedAt,
   status:r.status,reason:r.exitPlan?.reason??r.status,quantity:e?.quantity??null,entry:r.entry,exit:finite(exit)?exit:null,
   grossPnlUsd:verified?expected!/100:null,returnPercent:finite(r.returnPercent)?r.returnPercent:null,settlementVerified:!!verified}
 })
 const entryRows=entered.map(r=>({id:r.id,symbol:r.symbol,contract:r.contract.symbol,side:r.contract.side,feed:r.optionFeed,stockFeed:r.stockFeed,strategy:r.strategy,strategyVersion:r.strategyVersion,
  at:r.at,signalAt:r.signalAt,expiration:r.contract.expiration,strike:r.contract.strike,entry:r.entry,initialStop:r.stop,target:r.target,
  quantity:r.portfolioEntry?.quantity??null,premiumUsd:r.portfolioEntry?.costUsd??null,score:r.scoreEvidence?.total??null,
  iv:r.volatilityEvidence?.contractIv??null,delta:r.contract.delta,scoreComponents:r.scoreEvidence?.components??null,
  risk:r.riskEvidence?{maximumLossUsd:r.riskEvidence.maximumLossUsd,plannedStopLossUsd:r.riskEvidence.plannedStopLossUsd,version:r.riskEvidence.version}:null}))
 const openRows=open.map(r=>{
  const m=live&&r.monitoring&&before(r.monitoring.observedAt,day,now)?r.monitoring:null
  const quoteAge=r.optionFeed==='opra'?90000:1200000
  const markCurrent=!!m&&finite(m.bid)&&m.quoteAt!==null&&Date.parse(m.quoteAt)<=now&&now-Date.parse(m.quoteAt)<=quoteAge
  return {id:r.id,symbol:r.symbol,contract:r.contract.symbol,side:r.contract.side,feed:r.optionFeed,strategy:r.strategy,entryAt:r.at,quantity:r.portfolioEntry?.quantity??null,
   premiumUsd:r.portfolioEntry?.costUsd??null,initialStop:r.stop,activeStop:live?(r.exitPlan?.activeStop??r.stop):null,target:r.target,
   monitoring:m?{state:m.state,observedAt:m.observedAt,quoteAt:m.quoteAt,markCurrent,bid:markCurrent?m.bid:null,
    unrealizedPnlUsd:markCurrent?m.unrealizedPnlUsd:null,iv:markCurrent?m.iv:null,delta:markCurrent?m.greeks?.delta??null:null,alerts:m.alerts}:null}
 })
 const jobs=[...new Map(scans.filter(s=>inDay(s.barEnd,day,now)&&before(s.updatedAt,day,now)&&before(s.publishedAt,day,now))
 .sort((a,b)=>a.updatedAt.localeCompare(b.updatedAt)).map(s=>[s.scanId,s])).values()]
 const outcomes=jobs.flatMap(s=>s.outcomes)
 const audits=jobs.flatMap(s=>Object.values(s.chainAudits??{}))
 const scanSummary={jobs:jobs.length,complete:jobs.filter(s=>s.state==='COMPLETE').length,pending:jobs.reduce((n,s)=>n+s.pending.length,0),
  evaluated:outcomes.length,tracking:outcomes.filter(r=>r.status==='TRACKING').length,waiting:outcomes.filter(r=>r.status==='WAIT').length,
  skipped:outcomes.filter(r=>r.status==='SKIPPED').length,errors:outcomes.filter(r=>r.status==='ERROR').length,
  eventBlocked:jobs.reduce((n,s)=>n+Object.values(s.eventGates??{}).filter(e=>e.status==='BLOCKED').length,0),
  incompleteChains:audits.filter(a=>!a.fetch.complete).length,qualifiedContracts:audits.reduce((n,a)=>n+(a.scoreSummary?.qualified??0),0),
  riskPassedContracts:audits.reduce((n,a)=>n+(a.riskSummary?.passed??0),0),reasons:countBy(outcomes.filter(r=>r.status!=='TRACKING').map(r=>r.reason)).slice(0,20)}
 const byFeed=feeds.map(feed=>{
  const e=entryRows.filter(r=>r.feed===feed),c=closedRows.filter(r=>r.feed===feed),o=openRows.filter(r=>r.feed===feed)
  const measured=c.filter(r=>r.grossPnlUsd!==null)
  const strategies=[...new Set([...e,...c].map(r=>r.strategy))].sort().map(strategy=>{
   const rows=measured.filter(r=>r.strategy===strategy)
   return {strategy,entries:e.filter(r=>r.strategy===strategy).length,closed:c.filter(r=>r.strategy===strategy).length,
    measured:rows.length,grossPnlUsd:rows.length?round(rows.reduce((n,r)=>n+r.grossPnlUsd!,0)):null,
    winRate:rows.length?100*rows.filter(r=>r.grossPnlUsd!>0).length/rows.length:null}
  })
  return {feed,entries:e.length,calls:e.filter(r=>r.side==='CALL').length,puts:e.filter(r=>r.side==='PUT').length,
   closed:c.length,measured:measured.length,unmeasured:c.length-measured.length,open:o.length,
   grossPnlUsd:measured.length?round(measured.reduce((n,r)=>n+r.grossPnlUsd!,0)):null,
   winRate:measured.length?100*measured.filter(r=>r.grossPnlUsd!>0).length/measured.length:null,strategies}
 })
 const state=jobs.length||entered.length||closed.length||open.length?'OBSERVED' as const:'NO_DATA' as const
 return {version:'option-closing-v1',day,timezone:'America/New_York',currency:'USD',generatedAt,state,
  execution:'VIRTUAL_LONG_ONLY' as const,scanSummary,scans:jobs.map(s=>({scanId:s.scanId,barEnd:s.barEnd,updatedAt:s.updatedAt,feed:s.feed,state:s.state,total:s.total,pending:s.pending.length,
   outcomes:s.outcomes,marketContext:s.marketContext??null})),entries:entryRows,closures:closedRows,openPositions:openRows,byFeed,
  cashMovements:moves.map(r=>({recordId:String(r.record_id),kind:String(r.kind),at:String(r.at),cashChangeUsd:Number(r.cash_cents)/100,realizedPnlUsd:r.pnl_cents===null?null:Number(r.pnl_cents)/100})),
  portfolio:live?.portfolio?{...live.portfolio,movements:undefined}:null,risk:live?.risk??null,learning:live?.learning??null,automatic:live?.settings.automatic??null,error:live?.error??null,
  quality:{snapshotScope:live?'GENERATION_TIME_NOT_EXACT_CLOSE':'UNAVAILABLE_FOR_HISTORICAL_DAY',scans:jobs.length?'OBSERVED_ARCHIVES':'NO_ARCHIVE',
   measuredPnlScope:'Journal-matched measured gross exits only; no fees or slippage; feeds separated',historicalEntryBacktest:'INCOMPLETE',
   warnings:['Sanal işlemler; gerçek emir yok. Gösterge ve OPRA sonuçları ayrı.','Açık/ölçülemeyen/portföy dışı kayıtlar gerçekleşmiş PnL değildir.',
    'Tarama sayıları sembol-tarama gözlemleridir, benzersiz işlem sayısı değildir.',
    ...(live?['Portföy ve risk görünümü rapor üretim anıdır; tam seans kapanış markı değildir.']:['Geçmiş günün portföy/risk/model anlık görüntüsü yok; bugünkü değerler kullanılmadı.'])]}}
}
export type OptionClosingReport=ReturnType<typeof buildOptionClosingReport>
export function optionClosingMarkdown(report:OptionClosingReport|undefined,state:string){
 const out=['','## ABD Opsiyonları · USD','']
 if(!report)return [...out,state==='HOLIDAY'?'Resmî ABD seansı yok.':'Opsiyon raporu mevcut değil; veri yokluğu sıfır performans değildir.',''].join('\n')
 const fmt=(n:number|null|undefined)=>finite(n)?n.toFixed(2):'—'
 const esc=(s:string)=>s.replaceAll('|','/').replace(/[\r\n]/g,' ')
 out.push(report.day+' · '+report.state+' · Sanal CALL/PUT · '+report.generatedAt,
 'Tarama: '+report.scanSummary.jobs+' · Tamamlanan: '+report.scanSummary.complete+' · Bekleyen: '+report.scanSummary.pending+' · Hata: '+report.scanSummary.errors,
 'Olay vetosu: '+report.scanSummary.eventBlocked+' · Eksik zincir: '+report.scanSummary.incompleteChains+' · Puanı geçen sözleşme: '+report.scanSummary.qualifiedContracts,
 '', '| Akış | Yeni CALL/PUT | Kapanan | Ölçülen | Açık | Brüt gerçekleşen USD | Başarı % |','| --- | --- | --- | --- | --- | --- | --- |',
 ...report.byFeed.map(f=>'| '+f.feed+' | '+f.calls+'/'+f.puts+' | '+f.closed+' | '+f.measured+' | '+f.open+' | '+fmt(f.grossPnlUsd)+' | '+fmt(f.winRate)+' |'),
 '', '### Sanal portföy')
 const p=report.portfolio
 out.push(p?'Üretim anı: '+p.observedAt+' · Nakit '+fmt(p.cashUsd)+' · Portföy değeri '+fmt(p.equityUsd)+' · Birikimli ölçülen brüt PnL '+fmt(p.realizedPnlUsd)+' · Açık PnL '+fmt(p.unrealizedPnlUsd)+' · '+p.state:'Bu gün için doğrulanmış portföy anlık görüntüsü yok.')
 if(report.risk)out.push('Risk: '+fmt(report.risk.openPremiumUsd)+' açık prim · Günlük risk kaybı '+fmt(report.risk.dailyLossUsd)+' / '+fmt(report.risk.dailyLossLimitUsd)+' · '+(report.risk.dailyLocked?'Kilitli':'Kilit yok'))
 out.push('','### Strateji performansı (günlük kapanışlar, brüt USD)','| Akış | Strateji | Giriş | Kapanış | Ölçülen | Brüt PnL | Başarı % |','| --- | --- | --- | --- | --- | --- | --- |',
 ...report.byFeed.flatMap(f=>f.strategies.map(s=>'| '+f.feed+' | '+esc(s.strategy)+' | '+s.entries+' | '+s.closed+' | '+s.measured+' | '+fmt(s.grossPnlUsd)+' | '+fmt(s.winRate)+' |')),
 '', '### Yeni pozisyonlar', ...report.entries.map(r=>'- '+r.symbol+' · '+r.side+' · '+r.feed+' · '+r.strategy+' · '+r.expiration+' · Prim '+fmt(r.entry)+' · Puan '+fmt(r.score)+' · Adet '+(r.quantity??'—')),
 '', '### Kapanışlar',...report.closures.map(r=>'- '+r.symbol+' · '+r.side+' · '+r.feed+' · '+r.reason+' · Çıkış '+fmt(r.exit)+' · Brüt PnL '+fmt(r.grossPnlUsd)),
 '', '### Açık pozisyonlar',...report.openPositions.map(r=>'- '+r.symbol+' · '+r.side+' · '+r.feed+' · Stop '+fmt(r.activeStop)+' · Bid '+fmt(r.monitoring?.bid)+' · '+(r.monitoring?.alerts.join(', ')||'—')),
 '', '### Öğrenme ve veri kalitesi',report.learning?'Gölge öğrenme: '+report.learning.verified+' doğrulanmış örnek · '+report.learning.rejected+' reddedilen · '+report.learning.cohorts.length+' grup.':'Öğrenme anlık görüntüsü yok.',
 ...report.quality.warnings.map(w=>'- '+w),'Tam tarihsel giriş backtesti henüz tamamlanmadı.','Ayrıntılar JSON ekinde.','')
 return out.join('\n')
}
