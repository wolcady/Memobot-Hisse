import { defaultUsOptionRiskSettings } from '../../shared/us-market.ts'
import type { UsOptionRiskSettings,UsOptionRiskView,UsOptionRiskEvidence,UsOptionRiskReturn,UsOptionRecommendation,UsPriceHistory,UsOptionContract,UsOptionLiquidityEvidence } from '../../shared/us-market.ts'
export const optionRiskVersion='option-risk-v1'
const ny=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',dateStyle:'short'})
const dayMs=86400000
const finite=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)
const money=(v:number)=>Math.round(v*100)/100
export const riskDay=(now:number)=>ny.format(now)
export const optionRiskSchema='CREATE TABLE IF NOT EXISTS us_option_risk_locks (day TEXT PRIMARY KEY, at TEXT NOT NULL)'
export function parseOptionRisk(value:unknown):UsOptionRiskSettings{
 if(value===undefined)return {...defaultUsOptionRiskSettings}
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Opsiyon risk ayarları geçersiz.')
 const input=value as Partial<UsOptionRiskSettings>
 const ranges=[['referenceCapitalUsd',1000,10000000],['maxPositionPremiumPercent',1,10],['maxTotalPremiumPercent',1,50],
 ['maxDailyLossPercent',1,20],['maxCorrelatedPremiumPercent',1,25],['maxDirectionalPremiumPercent',1,30],['maxPositions',1,24],['maxContracts',1,100]] as const
 const result={...defaultUsOptionRiskSettings}
 for(const [key,min,max] of ranges){
  const n=input[key]
  if(!finite(n)||!Number.isInteger(n)||n<min||n>max)throw Error('Opsiyon risk limiti desteklenen aralığın dışında: '+key)
  result[key]=n
 }
 if(result.maxPositionPremiumPercent>Math.min(result.maxTotalPremiumPercent,result.maxCorrelatedPremiumPercent,result.maxDirectionalPremiumPercent,result.maxDailyLossPercent)||
 result.maxCorrelatedPremiumPercent>result.maxTotalPremiumPercent||result.maxDirectionalPremiumPercent>result.maxTotalPremiumPercent)throw Error('Opsiyon risk limitlerinin sıralaması geçersiz.')
 return result
}
export type RiskRecord=Pick<UsOptionRecommendation,'symbol'|'contract'|'entry'|'stop'|'at'|'status'|'closedAt'|'exitBid'|'history'|'optionFeed'|'riskEvidence'|'stockFeed'>
function validExposure(r:RiskRecord):number|null{
 const e=r.riskEvidence
 if(!e||e.version!==optionRiskVersion||e.multiplier!==100||!Number.isSafeInteger(e.quantity)||e.quantity<1||!finite(r.entry)||r.entry<=0||
 !finite(e.maximumLossUsd)||Math.abs(e.maximumLossUsd-money(r.entry*100*e.quantity))>0.011)return null
 return e.maximumLossUsd
}
export function riskReturns(history:UsPriceHistory|null|undefined,now:number):UsOptionRiskReturn[]{
 if(!history||history.missingSessions!==0||!Number.isFinite(Date.parse(history.observedAt))||Date.parse(history.observedAt)>now)return []
 const bars=history.bars.slice(-61)
 if(bars.length<41||bars.some((b,i)=>!finite(b.close)||b.close<=0||!Number.isFinite(Date.parse(b.at))||
 ny.format(Date.parse(b.at))>=riskDay(now)||(i>0&&Date.parse(b.at)<=Date.parse(bars[i-1].at))))return []
 if(now-Date.parse(bars.at(-1)!.at)>5*dayMs)return []
 return bars.slice(1).map((b,i)=>({day:ny.format(Date.parse(b.at)),previousDay:ny.format(Date.parse(bars[i].at)),value:Math.log(b.close/bars[i].close)}))
}
export function signedCorrelation(a:readonly UsOptionRiskReturn[],b:readonly UsOptionRiskReturn[],sameSide:boolean,now:number):number|null{
 const rows=new Map(b.map(r=>[r.previousDay+'/'+r.day,r.value]))
 const pairs=a.flatMap(r=>{const v=rows.get(r.previousDay+'/'+r.day);return finite(r.value)&&finite(v)&&r.previousDay<r.day&&r.day<riskDay(now)?[{x:r.value,y:v,day:r.day}]:[]})
 if(pairs.length<40||new Set(pairs.map(p=>p.day)).size!==pairs.length||now-Date.parse(pairs.map(p=>p.day).sort().at(-1)!)>15*dayMs)return null
 const mx=pairs.reduce((s,p)=>s+p.x,0)/pairs.length,my=pairs.reduce((s,p)=>s+p.y,0)/pairs.length
 const xx=pairs.reduce((s,p)=>s+(p.x-mx)**2,0),yy=pairs.reduce((s,p)=>s+(p.y-my)**2,0)
 if(xx<=0||yy<=0)return null
 const raw=pairs.reduce((s,p)=>s+(p.x-mx)*(p.y-my),0)/Math.sqrt(xx*yy)
 return finite(raw)?Math.max(-1,Math.min(1,raw))*(sameSide?1:-1):null
}
export function optionRiskSnapshot(records:readonly RiskRecord[],limits:UsOptionRiskSettings,now:number,locked=false):UsOptionRiskView{
 const day=riskDay(now),open=records.filter(r=>r.status==='OPEN')
 let openPremiumUsd=0,callPremiumUsd=0,putPremiumUsd=0,realizedGrossLossUsd=0,openEntryLossUsd=0,unknownMarkPremiumUsd=0,legacyUnknownCount=0
 for(const r of records){
  const closed=Date.parse(r.closedAt??'')
  if(r.status!=='OPEN'&&(!Number.isFinite(closed)||closed>now||riskDay(closed)!==day))continue
  const cost=validExposure(r)
  if(cost===null){legacyUnknownCount++;continue}
  const qty=r.riskEvidence!.quantity
  if(r.status==='OPEN'){
   openPremiumUsd+=cost
   if(r.contract.side==='CALL')callPremiumUsd+=cost;else putPremiumUsd+=cost
   const mark=r.history.at(-1)??{at:r.contract.quoteAt??'',bid:r.contract.bid}
   const stamp=Date.parse(mark.at)
   if(!finite(mark.bid)||mark.bid<0||!Number.isFinite(stamp)||stamp>now||now-stamp>(r.optionFeed==='opra'?90000:1200000))unknownMarkPremiumUsd+=cost
   else openEntryLossUsd+=Math.max(0,cost-mark.bid*100*qty)
  }else{
   // Unmeasured expiry reserves the entire premium as a risk loss, not a booked realized PnL.
   const exit=r.exitBid
   realizedGrossLossUsd+=finite(exit)&&exit>=0?Math.max(0,cost-exit*100*qty):cost
  }
 }
 const dailyLossUsd=money(realizedGrossLossUsd+openEntryLossUsd),dailyLossLimitUsd=money(limits.referenceCapitalUsd*limits.maxDailyLossPercent/100)
 const dailyLocked=locked||dailyLossUsd>=dailyLossLimitUsd
 const reasons:string[]=[]
 if(dailyLocked)reasons.push('DAILY_LOSS_LOCK')
 if(legacyUnknownCount)reasons.push('LEGACY_EXPOSURE_UNKNOWN')
 if(dailyLossUsd+unknownMarkPremiumUsd>=dailyLossLimitUsd)reasons.push('DAILY_LOSS_BUDGET')
 if(open.length>=limits.maxPositions)reasons.push('POSITION_LIMIT')
 if(openPremiumUsd>=limits.referenceCapitalUsd*limits.maxTotalPremiumPercent/100)reasons.push('TOTAL_PREMIUM_LIMIT')
 return {version:optionRiskVersion,day,limits,openCount:open.length,openPremiumUsd:money(openPremiumUsd),callPremiumUsd:money(callPremiumUsd),putPremiumUsd:money(putPremiumUsd),
 realizedGrossLossUsd:money(realizedGrossLossUsd),openEntryLossUsd:money(openEntryLossUsd),unknownMarkPremiumUsd:money(unknownMarkPremiumUsd),dailyLossUsd,dailyLossLimitUsd,dailyLocked,legacyUnknownCount,reasons}
}
export function evaluateOptionRisk(input:{symbol:string;contract:UsOptionContract;liquidity:UsOptionLiquidityEvidence;stop:number;stockFeed:RiskRecord['stockFeed'];returns:UsOptionRiskReturn[];records:readonly RiskRecord[];book:UsOptionRiskView;now:number;availableCashUsd?:number}):
 {evidence:UsOptionRiskEvidence;reason?:never}|{evidence?:never;reason:string}{
 const {symbol,contract:c,liquidity:l,stop,returns,records,book,now}=input
 const limits=book.limits
 if(book.reasons.length)return {reason:book.reasons[0]}
 if(records.some(r=>r.status==='OPEN'&&r.symbol===symbol))return {reason:'DUPLICATE_UNDERLYING'}
 if(l.multiplier!==100||l.deliverableShares!==100||!finite(c.ask)||c.ask<=0||!finite(stop)||stop<=0||stop>=c.ask||
 !finite(l.premiumCostUsd)||Math.abs(l.premiumCostUsd-c.ask*100)>0.011||!Number.isSafeInteger(l.askSize)||l.askSize<1)return {reason:'INVALID_PREMIUM'}
 let correlatedPremiumUsd=0,unknownCorrelationCount=0,maxSignedCorrelation:number|null=null
 for(const r of records.filter(r=>r.status==='OPEN')){
  const cost=validExposure(r)
  if(cost===null)return {reason:'LEGACY_EXPOSURE_UNKNOWN'}
  const corr=r.stockFeed===input.stockFeed?signedCorrelation(returns,r.riskEvidence!.returns??[],r.contract.side===c.side,now):null
  if(corr===null){unknownCorrelationCount++;correlatedPremiumUsd+=cost}
  else {maxSignedCorrelation=maxSignedCorrelation===null?corr:Math.max(maxSignedCorrelation,corr);if(corr>=0.7)correlatedPremiumUsd+=cost}
 }
 const pct=(p:number)=>limits.referenceCapitalUsd*p/100
 const budgets:[string,number][]=[
 ['POSITION_PREMIUM_LIMIT',pct(limits.maxPositionPremiumPercent)],
 ['TOTAL_PREMIUM_LIMIT',pct(limits.maxTotalPremiumPercent)-book.openPremiumUsd],
 ['DIRECTIONAL_PREMIUM_LIMIT',pct(limits.maxDirectionalPremiumPercent)-(c.side==='CALL'?book.callPremiumUsd:book.putPremiumUsd)],
 ['CORRELATION_LIMIT',pct(limits.maxCorrelatedPremiumPercent)-correlatedPremiumUsd],
 ['DAILY_LOSS_BUDGET',book.dailyLossLimitUsd-book.dailyLossUsd-book.unknownMarkPremiumUsd],
 ]
 if(input.availableCashUsd!==undefined){
  if(!finite(input.availableCashUsd)||input.availableCashUsd<0)return {reason:'PORTFOLIO_CASH_INVALID'}
  budgets.push(['PORTFOLIO_CASH_LIMIT',input.availableCashUsd])
 }
 budgets.sort((a,b)=>a[1]-b[1])
 const budget=budgets[0][1],unit=c.ask*100
 const qty=Math.min(limits.maxContracts,l.askSize,Math.floor((budget+1e-8)/unit))
 if(qty<1)return {reason:budgets[0][0]}
 const premium=money(unit*qty)
 return {evidence:{version:optionRiskVersion,evaluatedAt:new Date(now).toISOString(),quantity:qty,multiplier:100,premiumUsd:premium,maximumLossUsd:premium,
 plannedStopLossUsd:money((c.ask-stop)*100*qty),referenceCapitalUsd:limits.referenceCapitalUsd,availableBudgetUsd:money(budget),
 correlatedPremiumUsd:money(correlatedPremiumUsd),unknownCorrelationCount,maxSignedCorrelation,returns:returns.slice(-60),limits:{...limits}}}
}
