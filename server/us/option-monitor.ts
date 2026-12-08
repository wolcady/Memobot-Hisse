import type { UsOptionContract,UsOptionFeed,UsOptionMonitoring,UsOptionMonitorPoint,UsOptionRecommendation,UsOptionGreeksSnapshot } from '../../shared/us-market.ts'
import { optionDay,optionQuoteAge } from './options-strategy.ts'
import { parseOptionIv } from './option-volatility.ts'
export const optionMonitorVersion='option-monitor-v1'
type Quote={at:string;bid:number;ask:number}
type Session={core_start:string;core_end:string}
type SnapshotSource={optionSnapshots:(symbols:readonly string[],feed:UsOptionFeed)=>Promise<Map<string,UsOptionContract>>;optionQuotes:(symbols:readonly string[],feed:UsOptionFeed)=>Promise<Map<string,Quote>>}
export type MonitorSource={snapshots:Map<string,UsOptionContract>;fallback:Map<string,Quote>;degraded:boolean}
const finite=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)
const age=(at:string|null|undefined,now:number,max:number)=>{
 const time=Date.parse(at??'');return Number.isFinite(time)&&time<=now&&now-time<=max
}
export function sessionQuote(q:Quote|undefined,session:Session|undefined,now:number,maxAge:number,allowZero=true):Quote|undefined{
 if(!q||!session||!age(q.at,now,maxAge)||!finite(q.bid)||!finite(q.ask)||q.bid<0||(!allowZero&&q.bid===0)||q.ask<=0||q.ask<q.bid)return undefined
 const t=Date.parse(q.at)
 return t>=Date.parse(session.core_start)&&t<=Date.parse(session.core_end)?q:undefined
}
export function snapshotQuote(c:UsOptionContract|undefined):Quote|undefined{
 return c&&c.quoteAt&&finite(c.bid)&&finite(c.ask)?{at:c.quoteAt,bid:c.bid,ask:c.ask}:undefined
}
/** Missing/stale snapshots trigger one bounded same-feed fallback batch. */
export async function fetchMonitorSource(provider:SnapshotSource,symbols:readonly string[],feed:UsOptionFeed,clock=Date.now):Promise<MonitorSource>{
 let snapshots=new Map<string,UsOptionContract>(),fallback=new Map<string,Quote>(),degraded=false
 try{snapshots=await provider.optionSnapshots(symbols,feed)}catch{degraded=true}
 const missing=symbols.filter(s=>{const q=snapshotQuote(snapshots.get(s));return !q||!age(q.at,clock(),optionQuoteAge(feed))||q.bid<0||q.ask<=0||q.ask<q.bid})
 if(missing.length){
  degraded=true
  try{fallback=await provider.optionQuotes(missing,feed)}catch{/* retain valid snapshots and mark missing */}
 }
 return {snapshots,fallback,degraded}
}
function currentGreeks(c:UsOptionContract|undefined,record:UsOptionRecommendation,q:Quote|undefined,now:number):UsOptionGreeksSnapshot|null{
 const g=c?.greeks
 if(!c||!g||!q||c.symbol!==record.contract.symbol||c.quoteAt!==q.at||c.bid!==q.bid||c.ask!==q.ask||
 !age(g.receivedAt,now,optionQuoteAge(record.optionFeed))||Date.parse(g.receivedAt)<Date.parse(q.at)||
 g.source!=='ALPACA'||g.calculatedAt!==null||!finite(g.delta)||!finite(g.gamma)||!finite(g.theta)||!finite(g.vega)||!finite(g.rho)||
 Math.abs(g.delta)>1||g.gamma<0||g.vega<0||(record.contract.side==='CALL'?g.delta<0||g.rho<0:g.delta>0||g.rho>0))return null
 return {...g}
}
const round=(n:number)=>Math.round(n*100)/100
/** Monitoring is observational; never modifies entry/stop/target or triggers exits. */
export function monitorOption(record:UsOptionRecommendation,input:{session?:Session;snapshot?:UsOptionContract;fallback?:Quote;stock?:Quote;now:number;closed?:boolean}):UsOptionMonitoring{
 const {now,session}=input,previous=record.monitoring,alerts:string[]=[]
 const matching=input.snapshot?.symbol===record.contract.symbol?input.snapshot:undefined
 const sq=sessionQuote(snapshotQuote(matching),session,now,optionQuoteAge(record.optionFeed))
 const fq=sessionQuote(input.fallback,session,now,optionQuoteAge(record.optionFeed))
 const quote=sq&&(!fq||Date.parse(sq.at)>=Date.parse(fq.at))?sq:fq
 const source=quote?(quote===sq?'SNAPSHOT':'QUOTE_FALLBACK'):'NONE'
 const stock=sessionQuote(input.stock,session,now,120000,false)
 const aligned=quote&&stock&&Math.abs(Date.parse(stock.at)-Date.parse(quote.at))<=120000?stock:undefined
 const underlying=aligned?(aligned.bid+aligned.ask)/2:null
 const greeks=source==='SNAPSHOT'?currentGreeks(matching,record,quote,now):null
 // IV is model data from the matched snapshot, not a separate time-stamped tick.
 const iv=source==='SNAPSHOT'&&matching?.greeks&&age(matching.greeks.receivedAt,now,optionQuoteAge(record.optionFeed))?parseOptionIv(matching.impliedVolatility):null
 const entryIv=parseOptionIv(record.contract.impliedVolatility)
 const ivChangePoints=iv!==null&&entryIv!==null?round((iv-entryIv)*100):null
 const premiumReturnPercent=quote&&finite(record.entry)&&record.entry>0?round((quote.bid/record.entry-1)*100):null
 const quantity=record.portfolioEntry?.quantity,multiplier=record.portfolioEntry?.multiplier
 const funded=finite(quantity)&&Number.isSafeInteger(quantity)&&quantity>0&&multiplier===100&&finite(record.portfolioEntry?.costUsd)
 const positionValueUsd=quote&&funded?round(quote.bid*quantity!*multiplier!):null
 const daysToExpiry=Math.max(0,(Date.parse(record.contract.expiration)-Date.parse(optionDay(now)))/86400000)
 const spreadPercent=quote?round(100*(quote.ask-quote.bid)/((quote.ask+quote.bid)/2)):null
 const stopDistancePercent=quote&&quote.bid>0?round(100*(quote.bid-(record.exitPlan?.activeStop??record.stop))/quote.bid):null
 const targetDistancePercent=quote&&quote.bid>0?round(100*(record.target-quote.bid)/quote.bid):null
 if(session&&!quote)alerts.push('QUOTE_UNAVAILABLE')
 if(session&&!aligned)alerts.push('UNDERLYING_UNALIGNED')
 if(session&&!greeks)alerts.push('GREEKS_UNAVAILABLE')
 if(session&&iv===null)alerts.push('IV_UNAVAILABLE')
 if(source==='QUOTE_FALLBACK')alerts.push('QUOTE_FALLBACK')
 if(spreadPercent!==null&&spreadPercent>record.settings.maxSpreadPercent)alerts.push('WIDE_SPREAD')
 if(stopDistancePercent!==null&&stopDistancePercent<=5)alerts.push('NEAR_STOP')
 if(iv!==null&&entryIv!==null&&iv<=entryIv*0.8)alerts.push('IV_DROP_20_PERCENT')
 if(greeks&&underlying!==null&&greeks.gamma!==null&&greeks.gamma*underlying*0.01>0.2)alerts.push('HIGH_GAMMA')
 if(daysToExpiry<=3)alerts.push('EXPIRY_WITHIN_3_DAYS')
 if(!funded)alerts.push('LEGACY_QUANTITY_UNKNOWN')
 const state=input.closed?'CLOSED':!session?'SESSION_CLOSED':!quote?'UNAVAILABLE':!aligned||!greeks||iv===null?'PARTIAL':'CURRENT'
 const points=[...(previous?.points??[])]
 // Only a strictly newer quote contributes an observation; no duplicate bars from repeated snapshots.
 if(quote&&(!points.length||Date.parse(quote.at)>Date.parse(points.at(-1)!.quoteAt))){
  const p:UsOptionMonitorPoint={at:new Date(now).toISOString(),quoteAt:quote.at,bid:quote.bid,ask:quote.ask,underlying,iv,
   delta:greeks?.delta??null,gamma:greeks?.gamma??null,theta:greeks?.theta??null,vega:greeks?.vega??null,rho:greeks?.rho??null}
  points.push(p)
 }
 const max=previous?.maxObservedReturnPercent??null,min=previous?.minObservedReturnPercent??null
 return {version:optionMonitorVersion,observedAt:new Date(now).toISOString(),state,source,quoteAt:quote?.at??null,bid:quote?.bid??null,ask:quote?.ask??null,
 underlyingAt:aligned?.at??null,underlying,underlyingChangePercent:underlying!==null&&record.underlyingPrice>0?round((underlying/record.underlyingPrice-1)*100):null,
 greeks,iv,ivChangePoints,premiumReturnPercent,positionValueUsd,unrealizedPnlUsd:positionValueUsd!==null?round(positionValueUsd-record.portfolioEntry!.costUsd):null,
 remainingPremiumRiskUsd:positionValueUsd,stopDistancePercent,targetDistancePercent,spreadPercent,daysToExpiry,
 maxObservedReturnPercent:premiumReturnPercent===null?max:max===null?premiumReturnPercent:Math.max(max,premiumReturnPercent),
 minObservedReturnPercent:premiumReturnPercent===null?min:min===null?premiumReturnPercent:Math.min(min,premiumReturnPercent),alerts,points:points.slice(-120)}
}
