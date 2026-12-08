import type { DatabaseSync } from 'node:sqlite'
import type { UsOptionBacktestSettings,UsOptionBacktestReport,UsOptionBacktestTrade,UsOptionBacktestMetrics,UsOptionRecommendation } from '../../shared/us-market.ts'
import { observeOption } from './options-strategy.ts'
import { optionExitVersion } from './option-exit.ts'
export const optionBacktestVersion='option-observed-replay-v1'
const traceVersion='option-trace-v1',maxPoints=30000,maxRecords=100,maxTotalPoints=200000
const dayMs=86400000
const finite=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)
const cents=(n:number)=>Math.round(n*100)
type Quote={at:string;bid:number;ask:number}
type Observation={now:number;quote:Quote|null;stock:Quote|null}
type Record=UsOptionRecommendation
export const optionBacktestSchema=[
 'CREATE TABLE IF NOT EXISTS us_option_replay_entries (record_id TEXT PRIMARY KEY, version TEXT NOT NULL, value TEXT NOT NULL, points INTEGER NOT NULL DEFAULT 0, overflow INTEGER NOT NULL DEFAULT 0)',
 'CREATE TABLE IF NOT EXISTS us_option_replay_points (record_id TEXT NOT NULL, seq INTEGER NOT NULL, value TEXT NOT NULL, PRIMARY KEY(record_id,seq))'
].join('; ')
export function parseOptionBacktest(input:unknown):UsOptionBacktestSettings{
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Backtest ayarları geçersiz.')
 const v=input as Partial<UsOptionBacktestSettings>
 if(!finite(v.lookbackDays)||!Number.isInteger(v.lookbackDays)||v.lookbackDays<1||v.lookbackDays>180||
  (v.feed!=='opra'&&v.feed!=='indicative')||!finite(v.feePerContractUsd)||v.feePerContractUsd<0||v.feePerContractUsd>10||
  !finite(v.slippageBps)||!Number.isInteger(v.slippageBps)||v.slippageBps<0||v.slippageBps>500)throw Error('Backtest sınırları geçersiz: 1–180 gün, 0–10 USD komisyon, 0–500 bps kayma.')
 return {lookbackDays:v.lookbackDays,feed:v.feed,feePerContractUsd:cents(v.feePerContractUsd)/100,slippageBps:v.slippageBps}
}
/** Called in the same transaction as a funded position admission. */
export function archiveOptionEntry(db:DatabaseSync,record:Record){
 if(!record.portfolioEntry||record.exitPlan?.version!==optionExitVersion||record.status!=='OPEN')throw Error('Backtest başlangıç kaydı geçersiz.')
 // Keep immutable admission facts, not a mutable final record or full chart/audit payload.
 const compact={...record,chart:[],history:[],chainAudit:undefined,monitoring:undefined}
 db.prepare('INSERT INTO us_option_replay_entries(record_id,version,value) VALUES (?,?,?)').run(record.id,traceVersion,JSON.stringify(compact))
}
/** Called only after successful optimistic record update, before COMMIT. */
export function archiveOptionObservation(db:DatabaseSync,id:string,observation:Observation){
 const row=db.prepare('SELECT points,overflow FROM us_option_replay_entries WHERE record_id=?').get(id)
 if(!row||Number(row.overflow))return
 const n=Number(row.points)
 if(n>=maxPoints){db.prepare('UPDATE us_option_replay_entries SET overflow=1 WHERE record_id=?').run(id);return}
 db.prepare('INSERT INTO us_option_replay_points(record_id,seq,value) VALUES (?,?,?)').run(id,n+1,JSON.stringify(observation))
 db.prepare('UPDATE us_option_replay_entries SET points=? WHERE record_id=?').run(n+1,id)
}
function tradeFromReplay(entry:Record,actual:Record,observations:readonly Observation[],settings:UsOptionBacktestSettings,cutoff:number):UsOptionBacktestTrade|null{
 const funding=entry.portfolioEntry
 if(!funding||entry.exitPlan?.version!==optionExitVersion||entry.id!==actual.id||entry.status!=='OPEN'||entry.optionFeed!==settings.feed||
  entry.at!==actual.at||entry.contract.symbol!==actual.contract.symbol||entry.strategy!==actual.strategy||
  !finite(entry.entry)||entry.entry<=0||funding.multiplier!==100||!Number.isSafeInteger(funding.quantity)||funding.quantity<1||
  !finite(entry.contract.ask)||entry.contract.ask!==entry.entry||!finite(Date.parse(entry.at)))return null
 const entryTime=Date.parse(entry.at),entryQuoteTime=Date.parse(entry.contract.quoteAt??'')
 if(!finite(entryQuoteTime)||entryQuoteTime>entryTime||entryQuoteTime<Date.parse(entry.signalAt)||entryTime-entryQuoteTime>(settings.feed==='opra'?90000:1200000))return null
 let record=entry,last=entryTime
 for(const observation of observations){
  if(!finite(observation.now)||observation.now<last||observation.now>cutoff||record.status!=='OPEN')return null
  last=observation.now
  record=observeOption(record,observation.quote??undefined,observation.now,observation.stock??undefined)
 }
 if(record.status==='OPEN'||record.status==='EXPIRED_UNMEASURED'||record.status!==actual.status||record.closedAt!==actual.closedAt||record.exitBid!==actual.exitBid||
  record.exitPlan?.reason!==actual.exitPlan?.reason||record.exitPlan?.activeStop!==actual.exitPlan?.activeStop||
  !record.closedAt||!finite(record.exitBid)||record.exitBid<0)return null
 const qty=funding.quantity,multiplier=funding.multiplier
 const cost=cents(entry.entry*qty*multiplier),proceeds=cents(record.exitBid*qty*multiplier)
 const slip=settings.slippageBps/10000
 const executionBuy=cents(entry.entry*(1+slip)*qty*multiplier)
 const executionSell=cents(record.exitBid*(1-slip)*qty*multiplier)
 const fee=cents(settings.feePerContractUsd*qty)*2
 const gross=proceeds-cost,net=executionSell-executionBuy-fee
 if(![cost,proceeds,executionBuy,executionSell,fee,gross,net].every(Number.isSafeInteger)||executionBuy<=0)return null
 return {id:entry.id,symbol:entry.symbol,strategy:entry.strategy,side:entry.contract.side,entryAt:entry.at,closedAt:record.closedAt,
  exitReason:record.exitPlan?.reason??record.status,quantity:qty,entry:entry.entry,exit:record.exitBid,grossPnlUsd:gross/100,costUsd:(gross-net)/100,
  netPnlUsd:net/100,netReturnPercent:100*net/(executionBuy+cents(settings.feePerContractUsd*qty)),observations:observations.length}
}
/** Reconstruct exactly one completed admission from immutable trace. */
export function verifiedOptionReplay(db:DatabaseSync,actual:Record,settings:UsOptionBacktestSettings,now:number){
 const row=db.prepare('SELECT version,value,points,overflow FROM us_option_replay_entries WHERE record_id=?').get(actual.id)
 if(!row||row.version!==traceVersion||Number(row.overflow))return null
 const n=Number(row.points)
 if(!Number.isSafeInteger(n)||n<1||n>maxPoints)return null
 const rows=db.prepare('SELECT seq,value FROM us_option_replay_points WHERE record_id=? ORDER BY seq').all(actual.id)
 if(rows.length!==n||rows.some((p,i)=>Number(p.seq)!==i+1))return null
 try{
  const entry=JSON.parse(String(row.value)) as Record
  const trade=tradeFromReplay(entry,actual,rows.map(p=>JSON.parse(String(p.value))),settings,now)
  return trade?{entry,trade}:null
 }catch{return null}
}
export function optionReplayMetrics(trades:readonly UsOptionBacktestTrade[]):UsOptionBacktestMetrics{
 let gross=0,costs=0,net=0,positive=0,negative=0,wins=0,losses=0,peak=0,drawdown=0,returns=0
 for(const trade of [...trades].sort((a,b)=>a.closedAt.localeCompare(b.closedAt)||a.id.localeCompare(b.id))){
  gross+=cents(trade.grossPnlUsd);costs+=cents(trade.costUsd);const pnl=cents(trade.netPnlUsd);net+=pnl;returns+=trade.netReturnPercent
  if(pnl>0){wins++;positive+=pnl}else if(pnl<0){losses++;negative-=pnl}
  peak=Math.max(peak,net);drawdown=Math.max(drawdown,peak-net)
 }
 return {trades:trades.length,wins,losses,breakEven:trades.length-wins-losses,winRate:trades.length?100*wins/trades.length:null,
 grossPnlUsd:gross/100,costsUsd:costs/100,netPnlUsd:net/100,averageReturnPercent:trades.length?returns/trades.length:null,
 profitFactor:negative>0?positive/negative:null,realizedDrawdownUsd:trades.length?drawdown/100:null}
}
export function runOptionBacktest(db:DatabaseSync,settings:UsOptionBacktestSettings,now:number):UsOptionBacktestReport{
 const from=new Date(now-settings.lookbackDays*dayMs).toISOString(),through=new Date(now).toISOString()
 // All admissions in range are counted, even open, legacy, and unresolved records.
 const filter="r.at>=? AND r.at<=? AND json_extract(r.value,'$.optionFeed')=?"
 const args=[from,through,settings.feed] as const
 const counts=db.prepare("SELECT count(*) n, coalesce(sum(CASE WHEN e.record_id IS NULL THEN 1 ELSE 0 END),0) legacy, coalesce(sum(CASE WHEN r.status='OPEN' THEN 1 ELSE 0 END),0) open, coalesce(sum(CASE WHEN r.status='EXPIRED_UNMEASURED' THEN 1 ELSE 0 END),0) unmeasured FROM us_option_records r LEFT JOIN us_option_replay_entries e ON e.record_id=r.id WHERE "+filter).get(...args)!
 const count=Number(counts.n),legacy=Number(counts.legacy),open=Number(counts.open),unmeasured=Number(counts.unmeasured)
 const eligibleFilter=filter+" AND r.status NOT IN ('OPEN','EXPIRED_UNMEASURED') AND e.record_id IS NOT NULL"
 const measured=Number(db.prepare("SELECT count(*) n FROM us_option_records r JOIN us_option_replay_entries e ON e.record_id=r.id WHERE "+eligibleFilter).get(...args)?.n??0)
 const rows=db.prepare("SELECT r.id,r.value actual,e.value entry,e.version,e.points,e.overflow FROM us_option_records r JOIN us_option_replay_entries e ON e.record_id=r.id WHERE "+eligibleFilter+" ORDER BY r.at DESC,r.id LIMIT ?").all(...args,maxRecords)
 const coverage={admissions:count,legacy,open,unmeasured,overflow:0,mismatch:0,budgetExcluded:Math.max(0,measured-rows.length),replayed:0,observations:0}
 const trades:UsOptionBacktestTrade[]=[]
 for(const row of rows){
  const n=Number(row.points)
  if(Number(row.overflow)||n>maxPoints){coverage.overflow++;continue}
  if(!Number.isSafeInteger(n)||n<1||row.version!==traceVersion){coverage.mismatch++;continue}
  if(coverage.observations+n>maxTotalPoints){coverage.budgetExcluded++;continue}
  const points=db.prepare('SELECT seq,value FROM us_option_replay_points WHERE record_id=? ORDER BY seq').all(String(row.id))
  coverage.observations+=points.length
  if(points.length!==n||points.some((p,i)=>Number(p.seq)!==i+1)){coverage.mismatch++;continue}
  try{
   const trade=tradeFromReplay(JSON.parse(String(row.entry)),JSON.parse(String(row.actual)),points.map(p=>JSON.parse(String(p.value))),settings,now)
   if(trade){trades.push(trade);coverage.replayed++}else coverage.mismatch++
  }catch{coverage.mismatch++}
 }
 trades.sort((a,b)=>a.closedAt.localeCompare(b.closedAt)||a.id.localeCompare(b.id))
 let total=0
 const realizedCurve=trades.map(t=>({at:t.closedAt,netPnlUsd:(total+=cents(t.netPnlUsd))/100}))
 const strategies=[...new Set(trades.map(t=>t.strategy))].sort().map(strategy=>({strategy,metrics:optionReplayMetrics(trades.filter(t=>t.strategy===strategy))}))
 const incomplete=coverage.replayed<count
 return {version:optionBacktestVersion,mode:'OBSERVED_ADMISSION_REPLAY',generatedAt:through,from,through,settings,state:!trades.length?'NO_DATA':incomplete?'PARTIAL':'READY',
 coverage,metrics:optionReplayMetrics(trades),strategies,trades,realizedCurve,warnings:[
 'Yalnızca V5-016 sonrası eksiksiz arşivlenen, daha önce kabul edilmiş sanal pozisyonların gözlem yeniden oynatımıdır; tüm piyasa/strateji giriş backtesti değildir.',
 'Giriş ask ve ölçülen çıkış bid üzerine varsayımsal komisyon ve kayma uygulanır; maliyetler karar yolunu veya pozisyon adedini yeniden hesaplamaz.',
 'Maksimum düşüş yalnızca sıralı kapanış PnL eğrisidir; portföy mark-to-market drawdown değildir. Açık/ölçülemeyen/eksik kayıtlar performansa eklenmez.',
 'Gözlemler arasında oluşan fiyat hareketleri bilinmez; tarihi zincir, reddedilen fırsatlar ve zamanında erişilen temel/haber verisi yeniden oluşturulmaz.',
 ...(settings.feed==='indicative'?['Gösterge akışı gerçek OPRA kotasyonu değildir.']:[]),
 ...(incomplete?['Kapsam kısmi: sonuçlar tüm girişleri temsil etmez.']:[])
 ]}
}
