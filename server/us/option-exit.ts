import { defaultUsOptionExitSettings } from '../../shared/us-market.ts'
import type { UsOptionExitSettings,UsOptionExitPlan,UsOptionExitReason,UsOptionRecommendation } from '../../shared/us-market.ts'
export const optionExitVersion='option-exit-v1'
const dayMs=86400000
const ny=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',dateStyle:'short'})
const finite=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n)
export function parseOptionExit(input:unknown):UsOptionExitSettings{
 if(input===undefined)return {...defaultUsOptionExitSettings}
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Opsiyon çıkış ayarları geçersiz.')
 const v=input as Partial<UsOptionExitSettings>
 if(typeof v.breakEvenEnabled!=='boolean'||typeof v.trailingEnabled!=='boolean')throw Error('Dinamik stop tercihleri geçersiz.')
 const result={...defaultUsOptionExitSettings,breakEvenEnabled:v.breakEvenEnabled,trailingEnabled:v.trailingEnabled}
 const ranges=[['breakEvenTriggerPercent',5,150],['trailingTriggerPercent',5,200],['trailingDistancePercent',5,50],['maxHoldDays',1,60],['exitBeforeExpiryDays',1,14]] as const
 for(const [key,min,max] of ranges){const n=v[key];if(!finite(n)||!Number.isInteger(n)||n<min||n>max)throw Error('Opsiyon çıkış sınırı geçersiz: '+key);result[key]=n}
 if(result.breakEvenEnabled&&result.trailingEnabled&&result.trailingTriggerPercent<result.breakEvenTriggerPercent)throw Error('Trailing tetikleyicisi break-even tetikleyicisinden düşük olamaz.')
 return result
}
export function exitPolicyKey(policy:UsOptionExitSettings|undefined){
 return policy?[optionExitVersion,Number(policy.breakEvenEnabled),policy.breakEvenTriggerPercent,Number(policy.trailingEnabled),policy.trailingTriggerPercent,policy.trailingDistancePercent,policy.maxHoldDays,policy.exitBeforeExpiryDays].join('-'):'fixed-exit'
}
export function newOptionExitPlan(entry:{at:string;stop:number},policy:UsOptionExitSettings):UsOptionExitPlan{
 const opened=Date.parse(entry.at)
 if(!Number.isFinite(opened)||!finite(entry.stop)||entry.stop<=0)throw Error('Opsiyon çıkış planı giriş verisi geçersiz.')
 return {version:optionExitVersion,policy:{...policy},initialStop:entry.stop,activeStop:entry.stop,peakBid:null,
 timeDeadline:new Date(opened+policy.maxHoldDays*dayMs).toISOString(),mode:'FIXED',updatedAt:entry.at,lastQuoteAt:null,changes:[],reason:null}
}
type Quote={at:string;bid:number;ask:number}
type ExitOutcome={status:UsOptionRecommendation['status'];reason:UsOptionExitReason|null;plan?:UsOptionExitPlan}
/** Evaluate the previously armed stop before raising it on a new observation. */
export function decideOptionExit(record:UsOptionRecommendation,quote:Quote,now:number,invalidated:boolean):ExitOutcome{
 const plan=record.exitPlan
 const active=plan?.activeStop??record.stop
 const stopped=quote.bid<=active
 const stopReason:UsOptionExitReason=plan?.mode==='TRAILING'?'TRAILING_STOP':plan?.mode==='BREAK_EVEN'?'BREAK_EVEN':'FIXED_STOP'
 let status:UsOptionRecommendation['status']=stopped?'STOP':invalidated?'INVALIDATED':quote.bid>=record.target?'TARGET':'OPEN'
 let reason:UsOptionExitReason|null=stopped?stopReason:invalidated?'UNDERLYING_INVALIDATED':status==='TARGET'?'TARGET':null
 if(!plan)return {status,reason}
 const quoteTime=Date.parse(quote.at)
 const dte=(Date.parse(record.contract.expiration)-Date.parse(ny.format(quoteTime)))/dayMs
 // Deadline exits require a new quote observed at or after the deadline, never a carried mark.
 if(status==='OPEN'&&dte<=plan.policy.exitBeforeExpiryDays){status='EXPIRY_EXIT';reason='EXPIRY_EXIT'}
 else if(status==='OPEN'&&quoteTime>=Date.parse(plan.timeDeadline)){status='TIME_EXIT';reason='TIME_EXIT'}
 const peak=Math.max(plan.peakBid??quote.bid,quote.bid)
 const next:UsOptionExitPlan={...plan,peakBid:peak,updatedAt:new Date(now).toISOString(),lastQuoteAt:quote.at,reason}
 if(status!=='OPEN')return {status,reason,plan:next}
 const p=plan.policy,ret=(peak/record.entry-1)*100
 let stop=active,mode=plan.mode
 if(p.breakEvenEnabled&&ret+1e-9>=p.breakEvenTriggerPercent&&record.entry>stop){stop=record.entry;mode='BREAK_EVEN'}
 if(p.trailingEnabled&&ret+1e-9>=p.trailingTriggerPercent){
  const trailing=Math.floor(peak*(1-p.trailingDistancePercent/100)*10000+1e-8)/10000
  if(trailing>stop){stop=trailing;mode='TRAILING'}
 }
 // Do not arm a new stop at/above the current bid; no retrospective execution.
 if(stop>active&&stop<quote.bid&&mode!=='FIXED'){
  next.activeStop=stop;next.mode=mode
  next.changes=[...plan.changes.slice(-99),{at:next.updatedAt,quoteAt:quote.at,from:active,to:stop,mode}]
 }
 return {status,reason,plan:next}
}
