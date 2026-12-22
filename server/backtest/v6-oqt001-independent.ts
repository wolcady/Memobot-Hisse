/** OQT-001: offline independent gate for one US option candidate. No order path. */
export type UqtEnvelope = {sourceTask:'V6-UQT-005';sourceId:string;sourceHash:string;feed:string;asOf:string;availableAt:string;observedAt:string;direction:'LONG'|'SHORT';horizonSessions:number;eventContext:string|null;event:null|{id:string;sourceId:string;eventAt:string;availableAt:string;observedAt:string}}
export type OptionCandidateSnapshot = {contractId:string;side:'CALL'|'PUT';expiryDate:string;strike:number;underlyingPrice:number;feed:'SYNTHETIC'|'INDICATIVE_REQUESTED'|'OPRA'|'UNSPECIFIED';sourceId:string;revision:string;snapshotHash:string;eventAt:string;availableAt:string;observedAt:string;bid:number;ask:number;bidSize:number;askSize:number;impliedVolatility:number;greeks:{delta:number;gamma:number;theta:number;vega:number;rho:number}}
export type Oqt001Policy = {version:string;maxSignalAgeMs:number;maxOptionAgeMs:number;minCalendarDteDays:number;maxCalendarDteDays:number;maxSpreadBps:number;minAbsDelta:number;maxAbsDelta:number;minIv:number;maxIv:number}
export type Oqt001Input = {decisionId:string;asOf:string;equity:UqtEnvelope;option:OptionCandidateSnapshot;policy:Oqt001Policy}
export type Oqt001Reason='INVALID_DECISION_SCOPE'|'UQT_SOURCE_INVALID'|'UQT_FEED_UNSUPPORTED'|'UQT_CONTEXT_INVALID'|'UQT_CONTEXT_STALE_OR_FUTURE'|'EVENT_CONTEXT_UNTIMESTAMPED'|'EVENT_CONTEXT_INVALID'|'OPTION_IDENTITY_INVALID'|'OPTION_FEED_UNSPECIFIED'|'OPTION_SNAPSHOT_INVALID'|'OPTION_SNAPSHOT_STALE_OR_FUTURE'|'OPTION_QUOTE_INVALID'|'OPTION_SPREAD_EXCEEDED'|'OPTION_DTE_OUTSIDE_POLICY'|'OPTION_IV_OUTSIDE_POLICY'|'OPTION_GREEKS_INVALID'|'POLICY_INVALID'
const finite=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)
const id=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_.:-]{1,120}$/.test(x)
const sha=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
const utc=(x:unknown):x is string=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x
const date=(x:unknown):x is string=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00.000Z'))&&new Date(x+'T00:00:00.000Z').toISOString().slice(0,10)===x
const stamped=(x:{eventAt:string;availableAt:string;observedAt:string},t:string)=>utc(x.eventAt)&&utc(x.availableAt)&&utc(x.observedAt)&&x.eventAt<=x.availableAt&&x.availableAt<=x.observedAt&&x.observedAt<=t
const validPolicy=(p:Oqt001Policy)=>id(p.version)&&finite(p.maxSignalAgeMs)&&p.maxSignalAgeMs>0&&finite(p.maxOptionAgeMs)&&p.maxOptionAgeMs>0&&finite(p.minCalendarDteDays)&&p.minCalendarDteDays>=0&&finite(p.maxCalendarDteDays)&&p.maxCalendarDteDays>=p.minCalendarDteDays&&finite(p.maxSpreadBps)&&p.maxSpreadBps>=0&&finite(p.minAbsDelta)&&p.minAbsDelta>=0&&finite(p.maxAbsDelta)&&p.maxAbsDelta<=1&&p.maxAbsDelta>=p.minAbsDelta&&finite(p.minIv)&&p.minIv>0&&finite(p.maxIv)&&p.maxIv>=p.minIv
/** Evaluates one supplied candidate; it never ranks/selects a chain (OQT-002). */
export function evaluateOqt001(input:Oqt001Input){
 const r=new Set<Oqt001Reason>(); const signal=input.equity;const option=input.option;const p=input.policy
 if(!id(input.decisionId)||!utc(input.asOf))r.add('INVALID_DECISION_SCOPE')
 if(!validPolicy(p))r.add('POLICY_INVALID')
 const asOf=utc(input.asOf)?input.asOf:'1970-01-01T00:00:00.000Z'
 if(!signal||signal.sourceTask!=='V6-UQT-005'||!id(signal.sourceId)||!sha(signal.sourceHash)||!signal.feed)r.add('UQT_SOURCE_INVALID')
 if(signal&&!['SYNTHETIC','IEX','SIP','US_DAILY'].includes(signal.feed))r.add('UQT_FEED_UNSUPPORTED')
 if(!signal||!['LONG','SHORT'].includes(signal.direction)||!Number.isSafeInteger(signal.horizonSessions)||signal.horizonSessions<=0||!(signal.eventContext===null||id(signal.eventContext)))r.add('UQT_CONTEXT_INVALID')
 if(signal&&(!(utc(signal.asOf)&&utc(signal.availableAt)&&utc(signal.observedAt)&&signal.asOf<=signal.availableAt&&signal.availableAt<=signal.observedAt&&signal.observedAt<=asOf)||Date.parse(asOf)-Date.parse(signal.observedAt)>p.maxSignalAgeMs))r.add('UQT_CONTEXT_STALE_OR_FUTURE')
 if(signal?.eventContext!==null&&signal?.eventContext!==undefined&&!signal.event)r.add('EVENT_CONTEXT_UNTIMESTAMPED')
 if(signal?.event&&(!id(signal.event.id)||!id(signal.event.sourceId)||!stamped(signal.event,asOf)))r.add('EVENT_CONTEXT_INVALID')
 if(!option||!id(option.contractId)||!id(option.sourceId)||!id(option.revision)||!sha(option.snapshotHash)||!date(option.expiryDate)||!['CALL','PUT'].includes(option.side)||!finite(option.strike)||option.strike<=0||!finite(option.underlyingPrice)||option.underlyingPrice<=0)r.add('OPTION_IDENTITY_INVALID')
 if(option&&!['SYNTHETIC','INDICATIVE_REQUESTED','OPRA'].includes(option.feed))r.add('OPTION_FEED_UNSPECIFIED')
 if(option&&!stamped(option,asOf))r.add('OPTION_SNAPSHOT_INVALID')
 if(option&&stamped(option,asOf)&&Date.parse(asOf)-Date.parse(option.observedAt)>p.maxOptionAgeMs)r.add('OPTION_SNAPSHOT_STALE_OR_FUTURE')
 if(!option||!finite(option.bid)||!finite(option.ask)||option.bid<=0||option.ask<option.bid||!finite(option.bidSize)||!finite(option.askSize)||option.bidSize<=0||option.askSize<=0)r.add('OPTION_QUOTE_INVALID')
 const mid=option&&finite(option.bid)&&finite(option.ask)?(option.bid+option.ask)/2:NaN
 const spreadBps=finite(mid)&&mid>0&&option?(option.ask-option.bid)/mid*10000:null
 if(spreadBps!==null&&spreadBps>p.maxSpreadBps)r.add('OPTION_SPREAD_EXCEEDED')
 const dte=option&&date(option.expiryDate)&&utc(input.asOf)?(Date.parse(option.expiryDate+'T00:00:00.000Z')-Date.parse(input.asOf.slice(0,10)+'T00:00:00.000Z'))/86400000:NaN
 if(!finite(dte)||dte<p.minCalendarDteDays||dte>p.maxCalendarDteDays)r.add('OPTION_DTE_OUTSIDE_POLICY')
 if(!option||!finite(option.impliedVolatility)||option.impliedVolatility<p.minIv||option.impliedVolatility>p.maxIv)r.add('OPTION_IV_OUTSIDE_POLICY')
 const g=option?.greeks
 if(!option||!g||![g.delta,g.gamma,g.theta,g.vega,g.rho].every(finite)||Math.abs(g.delta)<p.minAbsDelta||Math.abs(g.delta)>p.maxAbsDelta||(option.side==='CALL'?g.delta<=0:g.delta>=0)||Math.abs(g.delta)>1||g.gamma<0||g.vega<0)r.add('OPTION_GREEKS_INVALID')
 const vetoReasons=[...r].sort()
 return {version:'oqt001.independent-gate.v1' as const,decisionId:input.decisionId,asOf:input.asOf,status:vetoReasons.length?'VETOED' as const:'ELIGIBLE_FOR_FURTHER_EVALUATION' as const,independentVeto:vetoReasons.length>0,vetoReasons,action:'NO_ORDER' as const,paperAllowed:false as const,signal:signal?{sourceTask:signal.sourceTask,sourceId:signal.sourceId,sourceHash:signal.sourceHash,feed:signal.feed,direction:signal.direction,horizonSessions:signal.horizonSessions,eventContext:signal.eventContext}:null,contract:option?{contractId:option.contractId,side:option.side,expiryDate:option.expiryDate,strike:option.strike,underlyingPrice:option.underlyingPrice,feed:option.feed,sourceId:option.sourceId,revision:option.revision,snapshotHash:option.snapshotHash,impliedVolatility:option.impliedVolatility,greeks:option.greeks}:null,calendarDteDays:finite(dte)?dte:null,spreadBps,measureSeparation:{equityContext:'P_DIRECTION_CONTEXT' as const,optionIvAndGreeks:'Q_OPTION_ANALYTICS' as const},policyVersion:p.version}
}
