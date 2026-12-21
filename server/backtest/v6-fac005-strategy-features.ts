import {createHash} from 'node:crypto'
import {strategyCatalog} from '../../shared/strategy.ts'
import {usOptionStrategyIds,usTechnicalStrategies} from '../../shared/us-market.ts'
import type {Engine} from './v6-val002-pit.ts'

export const STRATEGY_FEATURE_VERSION='fac005.v1'
export const STRATEGY_IDS:Readonly<Record<Engine,readonly string[]>>={
 BIST:strategyCatalog.map(x=>x.id),
 US:usTechnicalStrategies,
 OPT:usOptionStrategyIds,
}
export type SignalSide='LONG'|'SHORT'|'FLAT'
export type StrategySignal={
 engine:Engine;market:string;symbol:string;feed:string;currency:string;interval:string;priceBasis:'RAW'|'PIT_ADJUSTED'
 strategyId:string;strategyVersion:string|null;signalAt:number;knownAt:number;side:SignalSide;strength:number|null
 status:'OK'|'UNKNOWN';reason?:string
}
export type SignalFeature={
 featureId:string;version:string;engine:Engine;market:string;symbol:string;feed:string;currency:string;interval:string;priceBasis:'RAW'|'PIT_ADJUSTED'
 strategyId:string;strategyVersion:string|null;signalAt:number;knownAt:number;asOf:number;sideValue:number|null;strength:number|null
 status:'OK'|'UNKNOWN';reason:string|null;hash:string
}
export type ConditionalOutcome={
 id:string;signal:StrategySignal;horizonBars:number;regime:string;labelEnd:number;labelKnownAt:number;forwardReturnPct:number;costPct:number
}
export type ConditionalGroup={engine:Engine;market:string;feed:string;strategyId:string;strategyVersion:string|null;horizonBars:number;regime:string;observations:number;wins:number;winRate:number;meanGrossReturnPct:number;meanNetReturnPct:number}
const finite=Number.isFinite
function need(ok:unknown,message:string):asserts ok{if(!ok)throw new Error(message)}
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const safeText=(x:string)=>x.trim().length>0&&x.length<=128
export function projectStrategySignal(signal:StrategySignal,asOf:number):SignalFeature{
 need(Number.isSafeInteger(asOf)&&asOf>=0,'invalid snapshot time')
 need((STRATEGY_IDS[signal.engine] as readonly string[]).includes(signal.strategyId),'unknown or changed protected strategy ID')
 need(safeText(signal.market)&&safeText(signal.symbol)&&safeText(signal.feed)&&safeText(signal.currency)&&safeText(signal.interval),'invalid strategy feature identity')
 need(signal.strategyVersion===null||safeText(signal.strategyVersion),'invalid strategy version')
 need(signal.priceBasis==='RAW'||signal.priceBasis==='PIT_ADJUSTED','invalid price basis')
 need(signal.side==='LONG'||signal.side==='SHORT'||signal.side==='FLAT','invalid signal side')
 need(signal.strength===null||(finite(signal.strength)&&signal.strength>=0&&signal.strength<=100),'invalid signal strength')
 need(signal.status==='OK'||signal.status==='UNKNOWN','invalid signal status')
 need(Number.isSafeInteger(signal.signalAt)&&signal.signalAt>=0&&Number.isSafeInteger(signal.knownAt)&&signal.knownAt>=0,'invalid signal timestamps')
 let status=signal.status,reason=signal.reason??null
 if(signal.signalAt>signal.knownAt){status='UNKNOWN';reason='SIGNAL_AFTER_KNOWLEDGE_TIME'}
 else if(signal.signalAt>asOf||signal.knownAt>asOf){status='UNKNOWN';reason='NOT_KNOWN_AT_SNAPSHOT'}
 else if(status==='UNKNOWN')reason=reason??'UPSTREAM_UNKNOWN'
 const sideValue=status==='OK'?(signal.side==='LONG'?1:signal.side==='SHORT'?-1:0):null
 const base={featureId:['FAC005',signal.engine,signal.strategyId,signal.strategyVersion??'UNVERSIONED'].map(encodeURIComponent).join('/'),version:STRATEGY_FEATURE_VERSION,engine:signal.engine,market:signal.market,symbol:signal.symbol,feed:signal.feed,currency:signal.currency,interval:signal.interval,priceBasis:signal.priceBasis,strategyId:signal.strategyId,strategyVersion:signal.strategyVersion,signalAt:signal.signalAt,knownAt:signal.knownAt,asOf,sideValue,strength:status==='OK'?signal.strength:null,status,reason}
 return {...base,hash:hash(base)}
}
export function conditionalPerformanceMatrix(rows:readonly ConditionalOutcome[],asOf:number):{version:string;asOf:number;groups:ConditionalGroup[];excluded:{unknownSignal:number;unmaturedLabel:number;flatSignal:number};hash:string}{
 need(Number.isSafeInteger(asOf)&&asOf>=0,'invalid snapshot time')
 const ids=new Set<string>();const grouped=new Map<string,{meta:Omit<ConditionalGroup,'observations'|'wins'|'winRate'|'meanGrossReturnPct'|'meanNetReturnPct'>;gross:number[];net:number[];wins:number}>()
 let unknownSignal=0,unmaturedLabel=0,flatSignal=0
 for(const row of rows){
  need(safeText(row.id)&&!ids.has(row.id),'duplicate or invalid outcome ID');ids.add(row.id)
  const s=row.signal
  need((STRATEGY_IDS[s.engine] as readonly string[]).includes(s.strategyId),'unknown or changed protected strategy ID')
  need(Number.isSafeInteger(row.horizonBars)&&row.horizonBars>0&&safeText(row.regime),'invalid conditional grouping')
  need(Number.isSafeInteger(row.labelEnd)&&Number.isSafeInteger(row.labelKnownAt)&&row.labelEnd>=s.signalAt&&row.labelKnownAt>=row.labelEnd,'invalid label chronology')
  need(finite(row.forwardReturnPct)&&finite(row.costPct)&&row.costPct>=0,'invalid outcome or cost')
  if(s.status!=='OK'||s.signalAt>s.knownAt){unknownSignal++;continue}
  if(s.signalAt>asOf||s.knownAt>asOf||row.labelEnd>asOf||row.labelKnownAt>asOf){unmaturedLabel++;continue}
  if(s.side==='FLAT'){flatSignal++;continue}
  const meta={engine:s.engine,market:s.market,feed:s.feed,strategyId:s.strategyId,strategyVersion:s.strategyVersion,horizonBars:row.horizonBars,regime:row.regime}
  const key=JSON.stringify(meta);let g=grouped.get(key)
  if(!g){g={meta,gross:[],net:[],wins:0};grouped.set(key,g)}
  const direction=s.side==='LONG'?1:-1;const gross=direction*row.forwardReturnPct;const net=gross-row.costPct
  g.gross.push(gross);g.net.push(net);if(net>0)g.wins++
 }
 const groups=[...grouped.values()].map(g=>({ ...g.meta,observations:g.net.length,wins:g.wins,winRate:g.wins/g.net.length,meanGrossReturnPct:g.gross.reduce((a,b)=>a+b,0)/g.gross.length,meanNetReturnPct:g.net.reduce((a,b)=>a+b,0)/g.net.length})).sort((a,b)=>JSON.stringify([a.engine,a.market,a.feed,a.strategyId,a.strategyVersion,a.horizonBars,a.regime]).localeCompare(JSON.stringify([b.engine,b.market,b.feed,b.strategyId,b.strategyVersion,b.horizonBars,b.regime])))
 const base={version:STRATEGY_FEATURE_VERSION,asOf,groups,excluded:{unknownSignal,unmaturedLabel,flatSignal}}
 return {...base,hash:hash(base)}
}
