import type { UsOptionChainAudit, UsOptionChainFetchEvidence, UsOptionContract, UsOptionFeed, UsOptionSettings } from '../../shared/us-market.ts'

import { evaluateOptionGreeks } from './option-greeks.ts'
import { parseOptionIv } from './option-volatility.ts'
import type { UsOptionGreeksEvidence } from '../../shared/us-market.ts'

export const optionChainVersion='option-chain-v3'
export const maxChainPages=9
const dayMs=86400000
const ny=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',dateStyle:'short'})
const finite=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)
export function optionIdentity(symbol:string){
 const parts=/^([A-Z0-9.]{1,6})(\d{6})([CP])(\d{8})$/.exec(symbol)
 if(!parts)return null
 const expiration='20'+parts[2].slice(0,2)+'-'+parts[2].slice(2,4)+'-'+parts[2].slice(4)
 const at=Date.parse(expiration),strike=Number(parts[4])/1000
 if(!Number.isFinite(at)||new Date(at).toISOString().slice(0,10)!==expiration||strike<=0)return null
 return {root:parts[1],expiration,strike,side:parts[3]==='C'?'CALL' as const:'PUT' as const}
}
type Page={snapshots?:unknown;next_page_token?:unknown}
type Scope={from:string;through:string;side?:'CALL'|'PUT';low?:number;high?:number}
export type OptionWindowResult={truncated:boolean;contracts:UsOptionContract[];fetchEvidence:UsOptionChainFetchEvidence}
const sorted=(rows:UsOptionContract[])=>rows.sort((a,b)=>a.expiration.localeCompare(b.expiration)||a.strike-b.strike||a.side.localeCompare(b.side)||a.symbol.localeCompare(b.symbol))
function day(n:number){return new Date(n).toISOString().slice(0,10)}
// Receipt time can differ across pages without changing the vendor values.
function comparable(c:UsOptionContract){return JSON.stringify({...c,greeks:c.greeks?{...c.greeks,receivedAt:undefined}:undefined})}
/** Bound total provider requests, never publish incomplete results as complete. */
export async function collectOptionChain(underlying:string,scope:Scope,feed:UsOptionFeed,
 read:(query:URLSearchParams)=>Promise<Page>,decode:(symbol:string,snapshot:unknown,now:number)=>UsOptionContract|null,clock=Date.now):Promise<OptionWindowResult>{
 const evidence:UsOptionChainFetchEvidence={pages:0,partitions:0,rawCount:0,uniqueCount:0,excludedRoot:0,invalidIdentity:0,outOfScope:0,duplicateCount:0,conflicts:0,complete:false}
 const root=underlying.toUpperCase()
 const rows=new Map<string,UsOptionContract>(),bad=new Set<string>()
 const validScope=(item:ReturnType<typeof optionIdentity>,window:Scope)=>!!item&&item.expiration>=window.from&&item.expiration<=window.through&&
  (!window.side||item.side===window.side)&&(window.low===undefined||item.strike>=window.low-1e-8)&&(window.high===undefined||item.strike<=window.high+1e-8)
 async function partition(window:Scope,canSplit:boolean):Promise<boolean>{
  evidence.partitions++
  const query=new URLSearchParams({feed,limit:'400',root_symbol:root})
  if(window.from===window.through)query.set('expiration_date',window.from)
  else {query.set('expiration_date_gte',window.from);query.set('expiration_date_lte',window.through)}
  if(window.side)query.set('type',window.side.toLowerCase())
  if(window.low!==undefined)query.set('strike_price_gte',String(window.low))
  if(window.high!==undefined)query.set('strike_price_lte',String(window.high))
  const tokens=new Set<string>(),local=new Map<string,UsOptionContract>(),localBad=new Set<string>()
  let complete=false,reason:'limit'|'invalid'='limit'
  for(let i=0;i<3&&evidence.pages<maxChainPages;i++){
   evidence.pages++
   const response=await read(query)
   if(!response||typeof response.snapshots!=='object'||response.snapshots===null||Array.isArray(response.snapshots))throw Error('Opsiyon zinciri snapshots alanı geçersiz.')
   for(const [symbol,snapshot] of Object.entries(response.snapshots)){
    evidence.rawCount++
    const identity=optionIdentity(symbol)
    if(!identity){evidence.invalidIdentity++;continue}
    if(identity.root!==root){evidence.excludedRoot++;continue}
    if(!validScope(identity,window)){evidence.outOfScope++;continue}
    if(!snapshot||typeof snapshot!=='object'||Array.isArray(snapshot)){evidence.invalidIdentity++;continue}
    const contract=decode(symbol,snapshot,clock())
    if(!contract){evidence.invalidIdentity++;continue}
    if(localBad.has(symbol))continue
    const old=local.get(symbol)
    if(old){
     evidence.duplicateCount++
     if(comparable(old)!==comparable(contract)){evidence.conflicts++;localBad.add(symbol);local.delete(symbol)}
    }else local.set(symbol,contract)
   }
   const token=response.next_page_token
   if(token===null||token===undefined||token===''){complete=true;break}
   if(typeof token!=='string'||tokens.has(token)){reason='invalid';break}
   tokens.add(token);query.set('page_token',token)
  }
  // On a broad truncated query, discard its partial rows and fetch disjoint expiry halves.
  if(!complete&&reason==='limit'&&canSplit&&window.from<window.through&&evidence.pages<maxChainPages){
   const first=Date.parse(window.from),last=Date.parse(window.through)
   const middle=first+Math.floor((last-first)/dayMs/2)*dayMs
   const left=await partition({...window,through:day(middle)},false)
   const right=await partition({...window,from:day(middle+dayMs)},false)
   return left&&right
  }
  for(const symbol of localBad){bad.add(symbol);rows.delete(symbol)}
  for(const [symbol,contract] of local){
   if(bad.has(symbol))continue
   const old=rows.get(symbol)
   if(old){evidence.duplicateCount++;if(comparable(old)!==comparable(contract)){evidence.conflicts++;bad.add(symbol);rows.delete(symbol)}}
   else rows.set(symbol,contract)
  }
  return complete
 }
 const complete=await partition(scope,true)
 evidence.uniqueCount=rows.size
 evidence.complete=complete&&evidence.conflicts===0&&evidence.invalidIdentity===0&&evidence.outOfScope===0
 return {truncated:!evidence.complete,contracts:sorted([...rows.values()]),fetchEvidence:evidence}
}
export function auditOptionChain(input:{underlying:string;side:'CALL'|'PUT';feed:UsOptionFeed;from:string;through:string;low:number;high:number;
 contracts:readonly UsOptionContract[];fetchEvidence?:UsOptionChainFetchEvidence;truncated:boolean;settings:UsOptionSettings;signalAt:string;now:number;underlyingPrice:number}){
 const {underlying,side,feed,from,through,low,high,contracts,settings,signalAt,now}=input
 const fetch:UsOptionChainFetchEvidence=input.fetchEvidence??{pages:0,partitions:0,rawCount:contracts.length,uniqueCount:contracts.length,excludedRoot:0,invalidIdentity:0,outOfScope:0,duplicateCount:0,conflicts:0,complete:false}
 const rejected:Record<string,number>={}
 const greekProfiles=new Map<string,UsOptionGreeksEvidence>()
 const greekCoverage={evaluated:0,passed:0,missing:0,invalid:0,stale:0}
 const reject=(reason:string)=>{rejected[reason]=(rejected[reason]??0)+1;return false}
 const counts=new Map<string,number>()
 for(const c of contracts)counts.set(c.symbol,(counts.get(c.symbol)??0)+1)
 const signal=Date.parse(signalAt),today=ny.format(now)
 const eligible=contracts.filter(c=>{
  const id=optionIdentity(c.symbol)
  if(!id||id.root!==underlying||id.expiration!==c.expiration||id.side!==c.side||id.strike!==c.strike||counts.get(c.symbol)!==1)return reject('IDENTITY')
  if(c.side!==side)return reject('SIDE')
  if(c.expiration<from||c.expiration>through||c.strike<low-1e-8||c.strike>high+1e-8)return reject('SCOPE')
  const at=Date.parse(c.quoteAt??'')
  if(!Number.isFinite(signal)||!Number.isFinite(at)||at<signal||at>now||now-at>(feed==='opra'?90000:1200000)||ny.format(at)!==today)return reject('QUOTE_TIME')
  if(!finite(c.bid)||!finite(c.ask)||c.bid<=0||c.ask<c.bid)return reject('QUOTE')
  if(!finite(c.delta)||(side==='CALL'?c.delta<=0:c.delta>=0)||Math.abs(c.delta)<0.25||Math.abs(c.delta)>0.75)return reject('DELTA')
  const spread=(c.ask-c.bid)/((c.ask+c.bid)/2)*100
  if(!finite(spread)||spread>settings.maxSpreadPercent)return reject('SPREAD')
  const stop=Number((c.ask*(1-settings.stopPercent/100)).toFixed(4)),target=Number((c.ask*(1+settings.targetPercent/100)).toFixed(4))
  if(!(stop>0&&stop<c.bid&&target>c.ask))return reject('PREMIUM_PLAN')
  greekCoverage.evaluated++
  const greeks=evaluateOptionGreeks(c,input.underlyingPrice,feed,now)
  if(!greeks.evidence){
   if(greeks.reason==='GREEKS_MISSING')greekCoverage.missing++
   else if(greeks.reason==='GREEKS_INVALID')greekCoverage.invalid++
   else greekCoverage.stale++
   return reject(greeks.reason)
  }
  greekCoverage.passed++
  if(parseOptionIv(c.impliedVolatility)===null)return reject('IV_MISSING_OR_INVALID')
  greekProfiles.set(c.symbol,greeks.evidence)
  return true
 })
 const complete=!input.truncated&&fetch.complete&&fetch.uniqueCount===contracts.length
 const audit:UsOptionChainAudit={version:optionChainVersion,observedAt:new Date(now).toISOString(),underlying,side,feed,from,through,strikeLow:low,strikeHigh:high,
  received:contracts.length,eligible:complete?eligible.length:0,greekCoverage,fetch:{...fetch,complete},rejected}
 return {audit,contracts:complete?eligible:[],greekProfiles:complete?greekProfiles:new Map<string,UsOptionGreeksEvidence>()}
}
