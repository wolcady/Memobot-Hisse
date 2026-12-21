/** Pre-holdout paper research: calibrated strategy cohort estimates, never orders. */
import {createHash} from 'node:crypto'
import {rankBistEqual} from './v6-bqt003-ranking.ts'
import {strategyScores,strategyIds,type Session} from './v6-bqt004-strategies.ts'
import {factors} from './v6-fac001-factors.ts'
import {estimateBistRoundTrip,type Policy} from './v6-val003-fill.ts'
import {blockBootstrap} from './v6-val005-metrics.ts'
export const horizons=[1,5] as const
type Horizon=typeof horizons[number]
type Strategy=typeof strategyIds[number]
export type Outcome={instrumentId:string;horizon:Horizon;entrySeq:number;endSeq:number;entryAt:number;endAt:number;knownAt:number;grossReturn:number|null;sourceHash:string}
export type History={session:Session;outcomes:readonly Outcome[]}
export type Calendar={seq:number;open:number;close:number;knownAt:number}
export type Settings={lockedAt:number;embargoMs:number;topK:number;minNotionalTRY:number;minDates:number;minNetReturn:number;minStopFraction:number;maxStopFraction:number;quantity:number;policy:Policy;calendar:readonly Calendar[];seed:number}
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const validHash=(x:string)=>/^[a-f0-9]{64}$/.test(x)
const time=(n:number)=>Number.isSafeInteger(n)&&n>=0
const finite=Number.isFinite
const mean=(v:readonly number[])=>v.reduce((s,x)=>s+x,0)/v.length
const quantile=(v:readonly number[],p:number)=>{const x=[...v].sort((a,b)=>a-b),k=(x.length-1)*p,i=Math.floor(k);return x[i]!+(x[Math.ceil(k)]!-x[i]!)*(k-i)}
function need(x:unknown,msg:string):asserts x{if(!x)throw new Error('BQT005: '+msg)}
const order=(a:string,b:string)=>a<b?-1:a>b?1:0

/** BQT-004 native raw strategy rule plus BQT-003 neutralized equal-weight tie-break.
 * Ranking scores are not returns; historical observed outcome cohorts calibrate return units. */
export function candidateSnapshot(s:Session,c:Pick<Settings,'topK'|'minNotionalTRY'>){
 need(Number.isSafeInteger(c.topK)&&c.topK>0&&c.topK<=100,'topK')
 const rules=strategyScores(s,c.minNotionalTRY),ranking=rankBistEqual(s.input)
 const rank=new Map(ranking.rows.map(r=>[r.id,r.score]))
 const rows=strategyIds.flatMap(strategy=>{
  const eligible=rules.rows.filter(r=>r.eligible&&r.scores[strategy]!==null&&rank.get(r.id)!=null)
   .sort((a,b)=>b.scores[strategy]!-a.scores[strategy]!||rank.get(b.id)!-rank.get(a.id)!||order(a.id,b.id))
  const selected=new Set(eligible.slice(0,c.topK).map(r=>r.id))
  return rules.rows.map(r=>({instrumentId:r.id,strategy,strategyScore:r.scores[strategy],rankingScore:rank.get(r.id)??null,eligible:r.eligible&&r.scores[strategy]!==null&&rank.get(r.id)!=null,selected:selected.has(r.id)}))
 })
 const body={at:s.input.asOf,seq:s.input.expectedSeq,feed:s.input.feed,factorHash:rules.hash,rankHash:ranking.sourceHash,rows}
 return {...body,hash:hash(body)}
}
function calibrate(items:readonly {snapshot:ReturnType<typeof candidateSnapshot>;outcomes:readonly Outcome[]}[],strategy:Strategy,horizon:Horizon,asOf:number,c:Settings){
 const dates:{seq:number;endSeq:number;endAt:number;mean:number;values:number[];sourceHashes:string[]}[]=[]
 let missing=0,notMature=0,overlap=0,lastEnd=-1,lastEndAt=-1
 for(const item of items){
  const selected=item.snapshot.rows.filter(x=>x.strategy===strategy&&x.selected)
  if(!selected.length)continue
  const labels=selected.map(x=>item.outcomes.find(o=>o.instrumentId===x.instrumentId&&o.horizon===horizon)!)
  // Availability gate before reading grossReturn. All selected labels must be mature.
  if(labels.some(y=>y.knownAt+c.embargoMs>=asOf||y.endAt>=c.lockedAt)){notMature++;continue}
  if(labels.some(y=>y.grossReturn===null)){missing++;continue}
  if(labels[0]!.entrySeq<=lastEnd||labels[0]!.entryAt<=lastEndAt){overlap++;continue}
  const values=labels.map(y=>y.grossReturn!)
  dates.push({seq:item.snapshot.seq,endSeq:labels[0]!.endSeq,endAt:labels[0]!.endAt,mean:mean(values),values,sourceHashes:labels.map(y=>y.sourceHash)})
  lastEnd=labels[0]!.endSeq;lastEndAt=labels[0]!.endAt
 }
 const coverage={dates:dates.length,observations:dates.reduce((s,x)=>s+x.values.length,0),missing,notMature,overlap}
 if(dates.length<c.minDates)return {coverage,estimate:null}
 const daily=dates.map(d=>d.mean),outcomes=dates.flatMap(d=>d.values)
 const ci=blockBootstrap(daily,2,1000,c.seed,.05)
 return {coverage,estimate:{gross:mean(daily),meanConfidence95:{low:ci.low,high:ci.high,method:'circular-block-bootstrap-approximate'},empiricalOutcomeInterval90:{low:quantile(outcomes,.05),high:quantile(outcomes,.95),method:'empirical-descriptive-not-calibrated'},trainingDates:dates.map(d=>d.seq),trainingHash:hash(dates),scientific:'NOT_ESTABLISHED' as const}}
}
export function generateBistSignals(current:Session,history:readonly History[],c:Settings){
 const asOf=current.input.asOf,seq=current.input.expectedSeq
 need(time(asOf)&&time(seq)&&time(c.lockedAt)&&asOf<c.lockedAt&&time(c.embargoMs)&&c.embargoMs>0&&history.length<=200&&history.reduce((n,r)=>n+r.session.input.members.length,0)<=20000,'chronology/bounds/locked')
 need(Number.isSafeInteger(c.minDates)&&c.minDates>=8&&c.minDates<=100&&finite(c.minNetReturn)&&c.minNetReturn>=0&&c.minStopFraction>0&&c.maxStopFraction>=c.minStopFraction&&c.maxStopFraction<1&&Number.isSafeInteger(c.quantity)&&c.quantity>0&&Number.isSafeInteger(c.seed)&&c.seed>0&&c.seed<=0xffffffff,'settings')
 need(c.calendar.length>=5&&c.calendar.length<=400&&c.calendar.every((s,i)=>[s.seq,s.open,s.close,s.knownAt].every(time)&&s.knownAt<=asOf&&s.open<s.close&&(!i||(s.seq===c.calendar[i-1]!.seq+1&&s.open>=c.calendar[i-1]!.close))),'PIT calendar')
 need(c.policy.market==='BIST'&&c.policy.quoteCurrency==='TRY'&&c.policy.baseCurrency==='TRY'&&time(c.policy.latencyMs)&&Number.isSafeInteger(c.policy.tickMinor)&&c.policy.tickMinor>0&&Number.isSafeInteger(c.policy.lot)&&c.policy.lot>0&&c.quantity%c.policy.lot===0,'paper policy')
 const next=c.calendar.find(s=>s.seq===seq+1)
 need(c.calendar.find(s=>s.seq===seq)?.close===current.closeAt&&current.closeAt<=asOf,'current session close')
 need(next&&next.open>asOf&&horizons.every(h=>c.calendar.some(s=>s.seq===seq+h)),'future session schedule missing')
 const schedule=new Map(c.calendar.map(s=>[s.seq,s])),configHash=hash(c)
 const material=history.map((row,i)=>{
  const s=row.session.input
  need(schedule.get(s.expectedSeq)?.close===row.session.closeAt&&row.session.closeAt<=s.asOf&&s.feed===current.input.feed&&s.asOf<asOf&&s.expectedSeq<seq&&(!i||(s.asOf>history[i-1]!.session.input.asOf&&s.expectedSeq>history[i-1]!.session.input.expectedSeq)),'historical chronology/feed')
  const snapshot=candidateSnapshot(row.session,c),ids=new Set(snapshot.rows.map(r=>r.instrumentId))
  need(row.outcomes.length===ids.size*horizons.length,'complete outcome manifest (null explicit)')
  const seen=new Set<string>()
  for(const o of row.outcomes){
   const k=o.instrumentId+':'+o.horizon
   need(ids.has(o.instrumentId)&&horizons.includes(o.horizon)&&!seen.has(k)&&o.entrySeq===s.expectedSeq+1&&o.endSeq===s.expectedSeq+o.horizon&&[o.entryAt,o.endAt,o.knownAt].every(time)&&o.entryAt>s.asOf&&o.endAt>o.entryAt&&o.knownAt>=o.endAt&&validHash(o.sourceHash),'outcome identity/horizon/PIT')
   seen.add(k)
   const entry=schedule.get(o.entrySeq),end=schedule.get(o.endSeq)
   need(entry&&end&&entry.knownAt<=s.asOf&&end.knownAt<=s.asOf&&o.entryAt===entry.open&&o.endAt===end.close&&o.entryAt>=s.asOf+c.policy.latencyMs,'label session/latency mismatch')
   if(o.knownAt+c.embargoMs<asOf&&o.endAt<c.lockedAt)need(o.grossReturn===null||finite(o.grossReturn)&&o.grossReturn>=-1,'mature outcome bounds')
  }
  for(const h of horizons){const l=row.outcomes.filter(o=>o.horizon===h);need(l.every(o=>o.entryAt===l[0]!.entryAt&&o.endAt===l[0]!.endAt),'mixed outcome sessions')}
  return {snapshot,outcomes:row.outcomes}
 })
 const snap=candidateSnapshot(current,c),models=strategyIds.flatMap(strategy=>horizons.map(horizon=>({strategy,horizon,...calibrate(material,strategy,horizon,asOf,c)})))
 const members=new Map(current.input.members.map(m=>[m.instrumentId,m]))
 const byId=new Map(snap.rows.map(r=>[r.instrumentId,r]))
 const risk=new Map([...byId.keys()].map(id=>{
  const m=members.get(id),a=m?.adjusted
  const vol=a?factors({series:a,asOf,expectedSeq:seq,sourceHash:m!.sourceHash}).values.volatility20.value:null
  const q=current.quotes[id]
  const costs=q?estimateBistRoundTrip(c.policy,q,c.quantity,asOf):null
  return [id,{vol,costs,quoteId:costs?q!.id:null}] as const
 }))
 const earliest=Math.max(asOf+c.policy.latencyMs,next.open),expiresAt=next.close
 const rows=snap.rows.flatMap(r=>horizons.map(horizon=>{
  const m=models.find(x=>x.strategy===r.strategy&&x.horizon===horizon)!,estimate=r.selected?m.estimate:null
  const {vol,costs,quoteId}=risk.get(r.instrumentId)!
  const reasons:string[]=[]
  if(!r.eligible)reasons.push('MISSING_OR_INELIGIBLE_FEATURE')
  else if(!r.selected)reasons.push('OUTSIDE_TOP_K')
  if(r.selected&&!estimate)reasons.push('INSUFFICIENT_MATURE_CALIBRATION')
  if(!costs)reasons.push('UNKNOWN_STALE_OR_ILLIQUID_QUOTE')
  if(vol===null)reasons.push('UNKNOWN_VOLATILITY')
  if(earliest>=expiresAt)reasons.push('LATENCY_EXCEEDS_VALIDITY')
  else if(earliest>next.open)reasons.push('ENTRY_DELAY_MISMATCH')
  if(c.calendar.find(s=>s.seq===seq+horizon)!.close>=c.lockedAt)reasons.push('HORIZON_CROSSES_LOCKED_BOUNDARY')
  const net=estimate&&costs?estimate.gross-costs.costReturn:null
  const netConfidence95=estimate&&costs?{low:estimate.meanConfidence95.low-costs.costReturn,high:estimate.meanConfidence95.high-costs.costReturn}:null
  if(netConfidence95&&netConfidence95.low<=c.minNetReturn)reasons.push('NET_CONFIDENCE_BELOW_GATE')
  const tick=c.policy.tickMinor,entry=costs?.entryMinor??null
  const stopFraction=vol===null?null:Math.min(c.maxStopFraction,Math.max(c.minStopFraction,vol*Math.sqrt(horizon)))
  const stop=entry!==null&&stopFraction!==null?Math.floor(entry*(1-stopFraction)/tick)*tick:null
  const take=entry!==null&&estimate?Math.floor(entry*(1+Math.max(0,estimate.gross))/tick)*tick:null
  if(entry!==null&&(stop===null||stop<=0||take===null||take<=entry))reasons.push('INVALID_PRICE_LEVELS')
  const identity={version:'bqt005.v1',instrumentId:r.instrumentId,strategy:r.strategy,horizon,asOf,source:snap.hash,configHash,trainingHash:m.estimate?.trainingHash??null}
  return {...r,horizon,id:hash(identity),asOf,entryValidFrom:earliest,expiresAt,forecastEnd:c.calendar.find(s=>s.seq===seq+horizon)!.close,
   estimate,expectedNetReturn:net,netConfidence95,quoteId,costScenario:costs,entryReferenceMinor:entry,stopReferenceMinor:stop,takeReferenceMinor:take,
   status:reasons.length?'REJECTED' as const:'PAPER_CANDIDATE' as const,reasons,activationEligible:false as const,execution:'NO_ORDERS' as const}
 }))
 const body={version:'bqt005.v1',asOf,seq,source:snap.hash,configHash,models,rows,lockedOos:'NOT_READ_NOT_CONSUMED',scientific:'NOT_ESTABLISHED',execution:'PAPER_ONLY_NO_ORDERS'}
 return {...body,hash:hash(body)}
}
