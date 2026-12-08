import type { UsOptionContract, UsOptionGreeksEvidence, UsOptionGreeksSnapshot, UsOptionFeed } from '../../shared/us-market.ts'

export const optionGreeksVersion='option-greeks-v1'
const finite=(value:unknown):value is number=>typeof value==='number'&&Number.isFinite(value)
const raw=(value:unknown)=>finite(value)?value:null
export function parseOptionGreeks(input:unknown,now:number):UsOptionGreeksSnapshot{
 const row=input&&typeof input==='object'&&!Array.isArray(input)?input as {[key:string]:unknown}:{}
 return {source:'ALPACA',receivedAt:new Date(now).toISOString(),calculatedAt:null,
  delta:raw(row.delta),gamma:raw(row.gamma),theta:raw(row.theta),vega:raw(row.vega),rho:raw(row.rho)}
}
export type GreeksRejection='GREEKS_MISSING'|'GREEKS_INVALID'|'GREEKS_STALE'
/**
 * Vendor Greeks are model outputs, not independently time-stamped market ticks.
 * Validate receipt and matching quote; do not fabricate calculation time or scale.
 */
export function evaluateOptionGreeks(contract:UsOptionContract,spot:number,feed:UsOptionFeed,now:number):
 {evidence:UsOptionGreeksEvidence;reason?:never}|{evidence?:never;reason:GreeksRejection}{
 const g=contract.greeks
 if(!g)return {reason:'GREEKS_MISSING'}
 const {delta,gamma,theta,vega,rho}=g
 if([delta,gamma,theta,vega,rho].some(value=>value===null||value===undefined))return {reason:'GREEKS_MISSING'}
 if(!finite(delta)||!finite(gamma)||!finite(theta)||!finite(vega)||!finite(rho)||!finite(spot)||spot<=0||
   g.source!=='ALPACA'||g.calculatedAt!==null||contract.delta!==delta||
   Math.abs(delta)<0.25||Math.abs(delta)>0.75||
   (contract.side==='CALL'?delta<=0||rho<0:delta>=0||rho>0)||gamma<0||vega<0)
  return {reason:'GREEKS_INVALID'}
 const received=Date.parse(g.receivedAt),quote=Date.parse(contract.quoteAt??'')
 const maxAge=feed==='opra'?90000:1200000
 if(!Number.isFinite(received)||!Number.isFinite(quote)||received<quote||received>now||quote>now||now-received>maxAge||now-quote>maxAge)
  return {reason:'GREEKS_STALE'}
 // Local Taylor sensitivity per quoted premium unit, no multiplier or time/IV/rate shock.
 const shock=spot*0.01,sign=contract.side==='CALL'?1:-1
 const deltaChange=gamma*shock,curvature=0.5*gamma*shock*shock
 const favorablePremiumChange=delta*sign*shock+curvature
 const adversePremiumChange=-delta*sign*shock+curvature
 if(![deltaChange,favorablePremiumChange,adversePremiumChange].every(Number.isFinite))return {reason:'GREEKS_INVALID'}
 const gammaRisk=deltaChange>0.2?'HIGH':'NORMAL'
 // Conservative initial preference only; not a calibrated probability or final strategy score.
 const selectionPenalty=Math.min(0.15,Math.max(0,deltaChange-0.2)*0.5)
 return {evidence:{version:optionGreeksVersion,source:g.source,receivedAt:g.receivedAt,calculatedAt:null,quoteAt:contract.quoteAt!,
  delta,gamma,theta,vega,rho,underlyingPrice:spot,shockPercent:1,deltaChange,favorablePremiumChange,adversePremiumChange,gammaRisk,
  thetaSign:theta<0?'NEGATIVE':theta>0?'POSITIVE':'ZERO',selectionPenalty}}
}
