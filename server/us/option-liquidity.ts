import type { UsOptionContract,UsOptionFeed,UsOptionLiquidityEvidence,UsOptionSettings } from '../../shared/us-market.ts'
export const optionLiquidityVersion='option-liquidity-v1'
export const liquidityShortlistLimit=100
export const optionLiquidityRules={minOpenInterest:100,minPreviousVolume:20,minQuoteSize:1,maxSpreadPercent:15,minPremium:0.1,preferredDte:30} as const
const dayMs=86400000
const ny=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',dateStyle:'short'})
const finite=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n)
export function nonnegativeInteger(value:unknown):number|null{
 if(typeof value==='string'&&/^\d+$/.test(value))value=Number(value)
 return typeof value==='number'&&Number.isSafeInteger(value)&&value>=0?value:null
}
const numeric=(value:unknown)=>typeof value==='string'&&/^\d+(\.\d+)?$/.test(value)?Number(value):finite(value)?value:null
export interface ContractMetadata { symbol:string; underlying:string; root:string; expiration:string; side:'CALL'|'PUT'; strike:number; standard:boolean; active:boolean; openInterest:number|null; openInterestDate:string|null; observedAt:string }
export function parseContractMetadata(input:unknown,now:number):ContractMetadata|null{
 if(!input||typeof input!=='object'||Array.isArray(input))return null
 const r=input as Record<string,unknown>
 const strike=numeric(r.strike_price)
 if(typeof r.symbol!=='string'||typeof r.underlying_symbol!=='string'||typeof r.root_symbol!=='string'||typeof r.expiration_date!=='string'||
  !['call','put'].includes(String(r.type))||strike===null||strike<=0)return null
 const d=Array.isArray(r.deliverables)&&r.deliverables.length===1?r.deliverables[0]:null
 const standard=numeric(r.size)===100&&numeric(r.multiplier)===100&&r.style==='american'&&!!d&&d.type==='equity'&&
  d.symbol===r.underlying_symbol&&typeof r.underlying_asset_id==='string'&&r.underlying_asset_id.length>0&&d.asset_id===r.underlying_asset_id&&numeric(d.amount)===100&&numeric(d.allocation_percentage)===100&&d.delayed_settlement===false
 return {symbol:r.symbol,underlying:r.underlying_symbol,root:r.root_symbol,expiration:r.expiration_date,side:r.type==='call'?'CALL':'PUT',strike,standard,
  active:r.status==='active'&&r.tradable===true,openInterest:nonnegativeInteger(r.open_interest),openInterestDate:typeof r.open_interest_date==='string'?r.open_interest_date:null,observedAt:new Date(now).toISOString()}
}
export interface OptionVolume { day:string; volume:number; observedAt:string }
export function parsePreviousOptionVolume(input:unknown,day:string,now:number):OptionVolume|null{
 if(!Array.isArray(input))return null
 const rows=input.filter(r=>r&&typeof r.t==='string'&&Number.isFinite(Date.parse(r.t))&&ny.format(Date.parse(r.t))===day&&Date.parse(r.t)<=now)
 if(rows.length!==1)return null
 const volume=nonnegativeInteger(rows[0].v)
 return volume===null?null:{day,volume,observedAt:new Date(now).toISOString()}
}
export function liquidityShortlist(contracts:readonly UsOptionContract[],spot:number,now:number){
 const today=Date.parse(ny.format(now))
 const priority=(c:UsOptionContract)=>{
  const spread=c.bid!==null&&c.ask!==null&&c.ask+c.bid>0?(c.ask-c.bid)/((c.ask+c.bid)/2):1
  return spread+Math.abs((c.delta??0)* (c.side==='PUT'?-1:1)-0.5)*0.7+
   Math.abs((Date.parse(c.expiration)-today)/dayMs-30)*0.002+Math.abs(c.strike/spot-1)*0.2
 }
 return [...contracts].sort((a,b)=>priority(a)-priority(b)||a.symbol.localeCompare(b.symbol)).slice(0,liquidityShortlistLimit)
}
type Result={evidence:UsOptionLiquidityEvidence;reason?:never}|{evidence?:never;reason:string}
export function evaluateOptionLiquidity(input:{contract:UsOptionContract;metadata?:ContractMetadata;volume?:OptionVolume;previousDay:string;underlying:string;spot:number;feed:UsOptionFeed;settings:UsOptionSettings;now:number}):Result{
 const {contract:c,metadata:m,volume:v,previousDay,underlying,spot,feed,settings,now}=input
 const fresh=(at:string)=>Number.isFinite(Date.parse(at))&&Date.parse(at)<=now&&now-Date.parse(at)<=15*60000
 if(!m||!fresh(m.observedAt))return {reason:'METADATA_MISSING'}
 if(m.symbol!==c.symbol||m.root!==underlying||m.underlying!==underlying||m.expiration!==c.expiration||m.side!==c.side||m.strike!==c.strike||!m.standard||!m.active)return {reason:'NONSTANDARD_OR_INACTIVE'}
 const today=ny.format(now)
 if(m.openInterest===null||!m.openInterestDate||![previousDay,today].includes(m.openInterestDate)||previousDay>=today)return {reason:'OI_MISSING_OR_STALE'}
 if(m.openInterest<optionLiquidityRules.minOpenInterest)return {reason:'OI_LOW'}
 if(!v||v.day!==previousDay||!fresh(v.observedAt))return {reason:'VOLUME_MISSING'}
 if(v.volume<optionLiquidityRules.minPreviousVolume)return {reason:'VOLUME_LOW'}
 if(c.bidSize==null||c.askSize==null||!Number.isSafeInteger(c.bidSize)||!Number.isSafeInteger(c.askSize)||c.bidSize<1||c.askSize<1)return {reason:'QUOTE_SIZE'}
 if(!finite(c.bid)||!finite(c.ask)||c.bid<=0||c.ask<c.bid||c.ask<optionLiquidityRules.minPremium)return {reason:'PREMIUM'}
 const qt=Date.parse(c.quoteAt??'')
 if(!Number.isFinite(qt)||qt>now||now-qt>(feed==='opra'?90000:1200000)||ny.format(qt)!==today)return {reason:'QUOTE_STALE'}
 const spreadPercent=100*(c.ask-c.bid)/((c.ask+c.bid)/2)
 if(spreadPercent>Math.min(settings.maxSpreadPercent,optionLiquidityRules.maxSpreadPercent))return {reason:'SPREAD'}
 const dte=(Date.parse(c.expiration)-Date.parse(today))/dayMs
 if(!finite(dte)||dte<settings.minDays||dte>settings.maxDays||!finite(spot)||spot<=0)return {reason:'SCOPE'}
 const moneynessPercent=100*(c.strike/spot-1)*(c.side==='CALL'?1:-1)
 const clamp=(x:number)=>Math.min(1,Math.max(0,x))
 const liquidityScore=100*(0.4*clamp(1-spreadPercent/15)+0.25*clamp(Math.log10(m.openInterest/100)/2)+0.2*clamp(Math.log10(v.volume/20)/2)+0.15*clamp(Math.min(c.bidSize,c.askSize)/10))
 const selectionPenalty=0.15*(1-liquidityScore/100)+Math.min(0.08,Math.abs(dte-30)*0.002)
 return {evidence:{version:optionLiquidityVersion,observedAt:new Date(now).toISOString(),volumeDay:v.day,previousSessionVolume:v.volume,
  openInterest:m.openInterest,openInterestDate:m.openInterestDate,bidSize:c.bidSize,askSize:c.askSize,multiplier:100,deliverableShares:100,
  premiumCostUsd:c.ask*100,spreadCostUsd:(c.ask-c.bid)*100,spreadPercent,dte,moneynessPercent,liquidityScore,selectionPenalty,indicative:feed==='indicative'}}
}
