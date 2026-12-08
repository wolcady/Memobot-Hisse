import type { DatabaseSync } from 'node:sqlite'
import type { UsOptionContract, UsOptionFeed, UsStockFeed, UsPriceHistory, UsOptionIvSeries, UsOptionVolatilityContext, UsOptionVolatilityEvidence } from '../../shared/us-market.ts'
export const optionVolatilityVersion='option-volatility-v1'
const seriesVersion='atm30-side-v1'
const dayMs=86400000
const ny=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',dateStyle:'short'})
const finite=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n)
export function parseOptionIv(value:unknown):number|null{
 return finite(value)&&value>0&&value<=5?value:null
}
type SeriesInput={symbol:string;side:'CALL'|'PUT';feed:UsOptionFeed;stockFeed:UsStockFeed;spot:number;now:number;signalAt:string;contracts:readonly UsOptionContract[]}
export function atm30Sample(input:SeriesInput):UsOptionIvSeries|null{
 const {symbol,side,feed,stockFeed,spot,now,signalAt,contracts}=input
 if(!finite(spot)||spot<=0)return null
 const today=ny.format(now),start=Date.parse(today),signal=Date.parse(signalAt)
 if(!Number.isFinite(signal)||signal>now)return null
 const byExpiry=new Map<string,UsOptionContract[]>()
 for(const c of contracts){
  const iv=parseOptionIv(c.impliedVolatility),quote=Date.parse(c.quoteAt??''),received=Date.parse(c.greeks?.receivedAt??'')
  const dte=(Date.parse(c.expiration)-start)/dayMs
  if(c.side!==side||iv===null||!finite(dte)||dte<20||dte>40||!finite(c.strike)||Math.abs(c.strike/spot-1)>0.025||
   !finite(c.bid)||!finite(c.ask)||c.bid<=0||c.ask<c.bid||(c.ask-c.bid)/((c.ask+c.bid)/2)>0.15||
   !Number.isFinite(quote)||!Number.isFinite(received)||quote<signal||quote>received||received>now||
   now-quote>(feed==='opra'?90000:1200000)||ny.format(quote)!==today)continue
  const rows=byExpiry.get(c.expiration)??[]
  rows.push(c);byExpiry.set(c.expiration,rows)
 }
 const terms=[...byExpiry].flatMap(([expiration,rows])=>{
  const low=rows.filter(c=>c.strike<=spot).sort((a,b)=>b.strike-a.strike)[0]
  const high=rows.filter(c=>c.strike>=spot).sort((a,b)=>a.strike-b.strike)[0]
  if(!low||!high)return []
  const iv=low.strike===high.strike?low.impliedVolatility!:
   low.impliedVolatility!+(high.impliedVolatility!-low.impliedVolatility!)*(spot-low.strike)/(high.strike-low.strike)
  return [{expiration,days:(Date.parse(expiration)-start)/dayMs,iv}]
 }).sort((a,b)=>a.days-b.days)
 const lower=terms.filter(t=>t.days<=30).at(-1),upper=terms.find(t=>t.days>=30)
 if(!lower||!upper)return null
 const variance=lower.days===upper.days?lower.iv**2:
  (lower.iv**2*lower.days+(upper.iv**2*upper.days-lower.iv**2*lower.days)*(30-lower.days)/(upper.days-lower.days))/30
 const iv30=Math.sqrt(variance)
 if(parseOptionIv(iv30)===null)return null
 return {version:seriesVersion,symbol,side,feed,stockFeed,day:today,observedAt:new Date(now).toISOString(),iv30,
 expirations:[...new Set([lower.expiration,upper.expiration])]}
}
export const optionIvSchema='CREATE TABLE IF NOT EXISTS us_option_iv_daily (symbol TEXT NOT NULL, side TEXT NOT NULL, feed TEXT NOT NULL, stock_feed TEXT NOT NULL, version TEXT NOT NULL, day TEXT NOT NULL, observed_at TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(symbol,side,feed,stock_feed,version,day))'
/** First observed sample per day, immutable and point-in-time. No new chain requests. */
export function storeOptionIv(db:DatabaseSync,sample:UsOptionIvSeries){
 db.prepare('INSERT OR IGNORE INTO us_option_iv_daily(symbol,side,feed,stock_feed,version,day,observed_at,value) VALUES (?,?,?,?,?,?,?,?)')
 .run(sample.symbol,sample.side,sample.feed,sample.stockFeed,sample.version,sample.day,sample.observedAt,JSON.stringify(sample))
}
export function optionIvHistory(db:DatabaseSync,sample:UsOptionIvSeries){
 const since=new Date(Date.parse(sample.day)-364*dayMs).toISOString().slice(0,10)
 return db.prepare('SELECT value FROM us_option_iv_daily WHERE symbol=? AND side=? AND feed=? AND stock_feed=? AND version=? AND day>=? AND day<? AND observed_at<=? ORDER BY day')
 .all(sample.symbol,sample.side,sample.feed,sample.stockFeed,sample.version,since,sample.day,sample.observedAt)
 .map(row=>JSON.parse(String(row.value)) as UsOptionIvSeries)
}
export function ivStatistics(sample:UsOptionIvSeries|null,history:readonly UsOptionIvSeries[]){
 const result:{historyDays:number;historySpanDays:number;historyStatus:UsOptionVolatilityContext['historyStatus'];ivRank:number|null;ivPercentile:number|null}=
 {historyDays:0,historySpanDays:0,historyStatus:sample?'INSUFFICIENT':'NO_CURRENT',ivRank:null,ivPercentile:null}
 if(!sample)return result
 const since=Date.parse(sample.day)-364*dayMs,cutoff=Date.parse(sample.observedAt)
 const rows=new Map<string,UsOptionIvSeries>()
 for(const r of history){
  const day=Date.parse(r.day),seen=Date.parse(r.observedAt)
  if(r.symbol!==sample.symbol||r.side!==sample.side||r.feed!==sample.feed||r.stockFeed!==sample.stockFeed||r.version!==sample.version||
   !Number.isFinite(day)||day<since||r.day>=sample.day||!Number.isFinite(seen)||seen>cutoff||ny.format(seen)!==r.day||parseOptionIv(r.iv30)===null)continue
  const prev=rows.get(r.day);if(!prev||r.observedAt<prev.observedAt)rows.set(r.day,r)
 }
 const values=[...rows.values()]
 result.historyDays=values.length
 result.historySpanDays=values.length?(Date.parse(sample.day)-Math.min(...values.map(r=>Date.parse(r.day))))/dayMs:0
 if(values.length<200||result.historySpanDays<330)return result
 const ivs=values.map(r=>r.iv30),min=Math.min(sample.iv30,...ivs),max=Math.max(sample.iv30,...ivs)
 result.ivPercentile=100*ivs.filter(iv=>iv<sample.iv30).length/ivs.length
 if(max-min<1e-12){result.historyStatus='FLAT';return result}
 result.historyStatus='READY';result.ivRank=100*(sample.iv30-min)/(max-min)
 return result
}
export function realizedVolatility(history:UsPriceHistory|null|undefined,period:number,now:number):number|null{
 if(!history||history.missingSessions!==0||!finite(period)||period<2||Date.parse(history.observedAt)>now||!Number.isFinite(Date.parse(history.observedAt)))return null
 const bars=history.bars.slice(-(period+1))
 if(bars.length!==period+1||bars.some((b,i)=>!finite(b.close)||b.close<=0||!Number.isFinite(Date.parse(b.at))||
  ny.format(Date.parse(b.at))>=ny.format(now)||(i>0&&ny.format(Date.parse(b.at))<=ny.format(Date.parse(bars[i-1].at)))))return null
 if(now-Date.parse(bars.at(-1)!.at)>5*dayMs)return null
 const returns=bars.slice(1).map((b,i)=>Math.log(b.close/bars[i].close))
 const mean=returns.reduce((a,b)=>a+b,0)/returns.length
 const hv=Math.sqrt(returns.reduce((a,b)=>a+(b-mean)**2,0)/(returns.length-1)*252)
 return finite(hv)?hv:null
}
export function volatilityContext(sample:UsOptionIvSeries|null,history:readonly UsOptionIvSeries[],prices:UsPriceHistory|null|undefined,now:number):UsOptionVolatilityContext{
 return {version:optionVolatilityVersion,atm30:sample?.iv30??null,...ivStatistics(sample,history),
 hv20:realizedVolatility(prices,20,now),hv60:realizedVolatility(prices,60,now)}
}
export function evaluateOptionVolatility(contract:UsOptionContract,context:UsOptionVolatilityContext):UsOptionVolatilityEvidence|null{
 const iv=parseOptionIv(contract.impliedVolatility)
 if(iv===null)return null
 const ratio=context.hv20!==null&&context.hv20>0?iv/context.hv20:null
 const elevated=(ratio!==null&&ratio>=1.5)||(context.ivRank!==null&&context.ivRank>=80)||(context.ivPercentile!==null&&context.ivPercentile>=90)
 const crushRisk=elevated?'ELEVATED':ratio!==null&&context.ivRank!==null&&context.ivPercentile!==null?'NOT_ELEVATED':'UNKNOWN'
 const selectionPenalty=Math.min(0.15,(ratio!==null?Math.max(0,ratio-1.5)*0.05:0)+(context.ivRank!==null&&context.ivRank>=80?0.05:0))
 return {version:optionVolatilityVersion,contractIv:iv,context,ivHv20:ratio,crushRisk,
 stress:[10,20,30].map(relativeDropPercent=>({relativeDropPercent,shockedIv:iv*(1-relativeDropPercent/100),dropVolPoints:iv*relativeDropPercent})),selectionPenalty}
}
