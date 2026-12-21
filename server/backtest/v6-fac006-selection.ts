import {createHash} from 'node:crypto'
import {walkForward,type Engine,type Plan,type Snapshot} from './v6-val002-pit.ts'
import {STRATEGY_IDS} from './v6-fac005-strategy-features.ts'

export const FAC006_VERSION='fac006.v1'
export type PolicyMode='BASELINE'|'SOFT'|'HARD_VETO'
export type WeightPolicy={id:string;mode:PolicyMode;weights:Readonly<Record<string,number>>}
export type Observation={
 sampleId:string;engine:Engine;market:string;feed:string;currency:string;interval:string;priceBasis:'RAW'|'PIT_ADJUSTED'
 strategyId:string;strategyVersion:string|null;side:'LONG'|'SHORT'|'FLAT';regime:string|null;regimeKnownAt:number|null
 forwardReturnPct:number;costPct:number
}
export type SelectionSpec={
 engine:Engine;market:string;feed:string;currency:string;interval:string;priceBasis:'RAW'|'PIT_ADJUSTED'
 strategyId:string;strategyVersion:string|null;regimes:readonly string[];policyFrozenAt:number
 minValidationObservations:number;minValidationFolds:number;minPositiveFoldFraction:number;minMeanGainPct:number
 minOosObservations:number;oosBlockCount:number
}
export type FoldComparison={foldId:string;observations:number;candidateMeanNetPct:number;baselineMeanNetPct:number;gainPct:number}
export type CandidateSummary={policyId:string;mode:PolicyMode;observations:number;executed:number;meanNetPct:number;meanGainPct:number;positiveFoldFraction:number;eligible:boolean;folds:FoldComparison[]}
export type OosBlock={blockId:string;observations:number;candidateMeanNetPct:number;baselineMeanNetPct:number;gainPct:number}
const finite=Number.isFinite
function need(ok:unknown,msg:string):asserts ok{if(!ok)throw new Error(msg)}
const validText=(x:unknown):x is string=>typeof x==='string'&&x.trim().length>0&&x.length<=128
const digest=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const equal=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b)
function weightFor(p:WeightPolicy,o:Observation,s:SelectionSpec,at:number):number{
 if(o.regime===null||o.regimeKnownAt===null||o.regimeKnownAt>at||!s.regimes.includes(o.regime))return 0
 if(p.mode==='BASELINE')return 1
 return p.weights[o.regime]??0
}
function net(p:WeightPolicy,o:Observation,s:SelectionSpec,at:number):{value:number;executed:boolean}{
 const w=weightFor(p,o,s,at)
 if(o.side==='FLAT'||w===0)return {value:0,executed:false}
 return {value:w*((o.side==='LONG'?1:-1)*o.forwardReturnPct-o.costPct),executed:true}
}
function average(a:readonly number[]):number{return a.reduce((x,y)=>x+y,0)/a.length}
export function evaluateRegimePolicies(snapshot:Snapshot,plan:Plan,spec:SelectionSpec,policies:readonly WeightPolicy[],input:readonly Observation[]){
 need(snapshot.engine===spec.engine&&plan.engine===spec.engine&&plan.snapshotHash===snapshot.hash,'engine or snapshot mismatch')
 const canonical=walkForward(snapshot,plan.mode,plan.initialTrain,plan.validationSize,plan.lockedStart,plan.warmupSize)
 need(equal(canonical,plan),'noncanonical walk-forward plan')
 need(validText(spec.market)&&validText(spec.feed)&&validText(spec.currency)&&validText(spec.interval),'namespace')
 need(spec.priceBasis==='RAW'||spec.priceBasis==='PIT_ADJUSTED','price basis')
 need((STRATEGY_IDS[spec.engine] as readonly string[]).includes(spec.strategyId),'unknown protected strategy ID')
 need(spec.strategyVersion===null||validText(spec.strategyVersion),'strategy version')
 need(spec.regimes.length>0&&spec.regimes.length<=32&&spec.regimes.every(validText)&&new Set(spec.regimes).size===spec.regimes.length,'regime catalog')
 need(Number.isSafeInteger(spec.policyFrozenAt)&&spec.policyFrozenAt>=0&&spec.policyFrozenAt<snapshot.rows[plan.folds[0]!.validation[0]!]!.at,'policy freeze time')
 need(Number.isSafeInteger(spec.minValidationObservations)&&spec.minValidationObservations>=2&&Number.isSafeInteger(spec.minValidationFolds)&&spec.minValidationFolds>=2,'validation minimums')
 need(finite(spec.minPositiveFoldFraction)&&spec.minPositiveFoldFraction>=0.5&&spec.minPositiveFoldFraction<=1&&finite(spec.minMeanGainPct)&&spec.minMeanGainPct>=0,'selection thresholds')
 need(Number.isSafeInteger(spec.minOosObservations)&&spec.minOosObservations>=2&&Number.isSafeInteger(spec.oosBlockCount)&&spec.oosBlockCount>=2&&spec.oosBlockCount<=6,'OOS thresholds')
 need(policies.length>=2&&policies.length<=64,'candidate family bounds')
 const ids=new Set<string>();let baselineCount=0
 for(const p of policies){
  need(validText(p.id)&&!ids.has(p.id),'duplicate or invalid policy ID');ids.add(p.id)
  need(p.mode==='BASELINE'||p.mode==='SOFT'||p.mode==='HARD_VETO','invalid policy mode')
  const keys=Object.keys(p.weights).sort()
  if(p.mode==='BASELINE'){baselineCount++;need(p.id==='baseline'&&keys.length===0,'baseline policy shape')}
  else{
   need(p.id!=='baseline'&&equal(keys,[...spec.regimes].sort()),'policy weights must cover declared regimes exactly')
   for(const regime of spec.regimes){const w=p.weights[regime];need(finite(w)&&w>=0&&w<=1,'invalid policy weight');if(p.mode==='HARD_VETO')need(w===0||w===1,'hard veto must be binary')}
  }
 }
 need(baselineCount===1,'exactly one baseline required')
 const baseline=policies.find(x=>x.mode==='BASELINE')!
 const firstLockedAt=snapshot.rows[plan.lockedStart]!.at
 need(plan.folds.length>=2,'insufficient validation folds')
 const validationIndex=new Map<number,string[]>()
 for(const f of plan.folds)for(const i of f.validation){const a=validationIndex.get(i)??[];a.push(f.id);validationIndex.set(i,a)}
 const oosIndices=Array.from({length:snapshot.rows.length-plan.lockedStart},(_,i)=>plan.lockedStart+i)
 const allowed=new Set([...validationIndex.keys(),...oosIndices].map(i=>snapshot.rows[i]!.id))
 const obsById=new Map<string,Observation>()
 for(const o of input){
  need(validText(o.sampleId)&&!obsById.has(o.sampleId),'duplicate or invalid sample ID')
  need(allowed.has(o.sampleId),'training, purged, or unexpected sample in selector input')
  need(o.engine===spec.engine&&o.market===spec.market&&o.feed===spec.feed&&o.currency===spec.currency&&o.interval===spec.interval&&o.priceBasis===spec.priceBasis,'mixed namespace')
  need(o.strategyId===spec.strategyId&&o.strategyVersion===spec.strategyVersion,'mixed strategy identity')
  need(o.side==='LONG'||o.side==='SHORT'||o.side==='FLAT','signal side')
  need(o.regime===null||validText(o.regime),'regime ID')
  need(o.regimeKnownAt===null||Number.isSafeInteger(o.regimeKnownAt)&&o.regimeKnownAt>=0,'regime timestamp')
  need(o.regime===null?o.regimeKnownAt===null:o.regimeKnownAt!==null,'regime knowledge time')
  need(finite(o.forwardReturnPct)&&finite(o.costPct)&&o.costPct>=0,'return or cost')
  const sample=snapshot.rows.find(x=>x.id===o.sampleId)!
  need(sample.labelEnd>sample.at&&sample.labelKnownAt>=sample.labelEnd,'invalid outcome label chronology')
  obsById.set(o.sampleId,o)
 }
 const validationRowsByFold=plan.folds.map(f=>{
  const rows=f.validation.map(i=>{const sample=snapshot.rows[i]!;const o=obsById.get(sample.id);need(o,'incomplete validation fold');return {sample,o}})
  return {id:f.id,rows}
 })
 const allValidation=validationRowsByFold.flatMap(f=>f.rows)
 const baselineByFold=validationRowsByFold.map(f=>average(f.rows.map(x=>net(baseline,x.o,spec,x.sample.at).value)))
 const candidates=policies.filter(p=>p.mode!=='BASELINE').map(p=>{
  const folds:FoldComparison[]=validationRowsByFold.map((f,i)=>{
   const values=f.rows.map(x=>net(p,x.o,spec,x.sample.at).value)
   const candidateMeanNetPct=average(values),baselineMeanNetPct=baselineByFold[i]!
   return {foldId:f.id,observations:values.length,candidateMeanNetPct,baselineMeanNetPct,gainPct:candidateMeanNetPct-baselineMeanNetPct}
  })
  const all=allValidation.map(x=>net(p,x.o,spec,x.sample.at))
  const meanNetPct=average(all.map(x=>x.value))
  const meanBaseline=average(allValidation.map(x=>net(baseline,x.o,spec,x.sample.at).value))
  const meanGainPct=meanNetPct-meanBaseline
  const positiveFoldFraction=folds.filter(x=>x.gainPct>0).length/folds.length
  const eligible=all.length>=spec.minValidationObservations&&folds.length>=spec.minValidationFolds&&meanGainPct>spec.minMeanGainPct&&positiveFoldFraction>=spec.minPositiveFoldFraction
  return {policyId:p.id,mode:p.mode,observations:all.length,executed:all.filter(x=>x.executed).length,meanNetPct,meanGainPct,positiveFoldFraction,eligible,folds}
 }).sort((a,b)=>b.meanGainPct-a.meanGainPct||a.policyId.localeCompare(b.policyId))
 const selectedId=candidates.find(x=>x.eligible)?.policyId??'baseline'
 const selected=policies.find(x=>x.id===selectedId)!
 const missingOos=oosIndices.map(i=>snapshot.rows[i]!.id).filter(id=>!obsById.has(id)).length
 const oosRows=oosIndices.flatMap(i=>{const sample=snapshot.rows[i]!,o=obsById.get(sample.id);return o?[{sample,o}]:[]})
 let oos:{status:'COMPLETE'|'INCOMPLETE'|'INSUFFICIENT';observations:number;missing:number;selectedPolicyId:string;meanNetPct:number|null;baselineMeanNetPct:number|null;gainPct:number|null;positiveBlockFraction:number|null;blocks:OosBlock[]}
 if(missingOos>0)oos={status:'INCOMPLETE',observations:oosRows.length,missing:missingOos,selectedPolicyId:selectedId,meanNetPct:null,baselineMeanNetPct:null,gainPct:null,positiveBlockFraction:null,blocks:[]}
 else if(oosRows.length<Math.max(spec.minOosObservations,spec.oosBlockCount))oos={status:'INSUFFICIENT',observations:oosRows.length,missing:0,selectedPolicyId:selectedId,meanNetPct:null,baselineMeanNetPct:null,gainPct:null,positiveBlockFraction:null,blocks:[]}
 else{
  const blocks:OosBlock[]=Array.from({length:spec.oosBlockCount},(_,bi)=>{
   const rows=oosRows.filter((_,i)=>Math.floor(i*spec.oosBlockCount/oosRows.length)===bi)
   const candidateMeanNetPct=average(rows.map(x=>net(selected,x.o,spec,x.sample.at).value))
   const baselineMeanNetPct=average(rows.map(x=>net(baseline,x.o,spec,x.sample.at).value))
   return {blockId:'oos-'+bi,observations:rows.length,candidateMeanNetPct,baselineMeanNetPct,gainPct:candidateMeanNetPct-baselineMeanNetPct}
  })
  const candidateMean=average(oosRows.map(x=>net(selected,x.o,spec,x.sample.at).value))
  const baselineMean=average(oosRows.map(x=>net(baseline,x.o,spec,x.sample.at).value))
  oos={status:'COMPLETE',observations:oosRows.length,missing:0,selectedPolicyId:selectedId,meanNetPct:candidateMean,baselineMeanNetPct:baselineMean,gainPct:candidateMean-baselineMean,positiveBlockFraction:blocks.filter(x=>x.gainPct>0).length/blocks.length,blocks}
 }
 const base={version:FAC006_VERSION,engine:spec.engine,market:spec.market,feed:spec.feed,strategyId:spec.strategyId,strategyVersion:spec.strategyVersion,snapshotHash:snapshot.hash,foldPlanHash:plan.hash,policyFreezeAt:spec.policyFrozenAt,selectionSource:'VALIDATION_ONLY' as const,selectedPolicyId:selectedId,selectionStatus:selectedId==='baseline'?'BASELINE_RETAINED' as const:'CHALLENGER_SELECTED' as const,validation:{baselineMeanNetPct:average(allValidation.map(x=>net(baseline,x.o,spec,x.sample.at).value)),candidates},oos}
 return {...base,hash:digest(base)}
}
