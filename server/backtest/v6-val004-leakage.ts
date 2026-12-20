/** Synthetic research audit; not proof of real-data completeness or authorization. */
export type Engine = 'BIST'|'US'|'OPT'
export type Member = { symbol:string; from:number; until:number|null; knownAt:number; exitKnownAt:number|null }
export type Row = { id:string; engine:Engine; symbol:string; at:number; knownAt:number; labelEnd:number; labelKnownAt:number; label:0|1; split:'train'|'validation' }
export type Design = { engine:Engine; dates:readonly number[]; members:readonly Member[]; trainEnd:number; lockedAt:number; frozenAt:number; fittedIds:readonly string[]; minClassCount:number }
const int = (n:number) => Number.isSafeInteger(n)
function check(ok:unknown, message:string):asserts ok { if(!ok) throw new Error(message) }
const key = (symbol:string,at:number) => JSON.stringify([symbol,at])
const distinct = (a:readonly string[]) => new Set(a).size===a.length
/** Require the independent, point-in-time universe to contain historical exits as well as survivors.
 * Dates represent a declared complete research calendar; intervals are half-open.
 * The caller supplies the independently sourced manifest; this cannot establish its truth. */
export function auditRows(d:Design, rows:readonly Row[]){
  check(['BIST','US','OPT'].includes(d.engine)&&[d.trainEnd,d.lockedAt,d.frozenAt,d.minClassCount].every(int)&&d.frozenAt<d.trainEnd&&d.trainEnd<d.lockedAt&&d.minClassCount>=1,'design')
  check(d.dates.length>0&&d.dates.length<=10000&&d.members.length>0&&d.members.length<=10000&&d.dates.length*d.members.length<=1000000,'universe bounds')
  check(d.dates.every((v,i)=>int(v)&&v<d.lockedAt&&(i===0||v>d.dates[i-1]!)),'chronology or locked OOS')
  for(const m of d.members) check(typeof m.symbol==='string'&&m.symbol.length>0&&int(m.from)&&int(m.knownAt)&&m.knownAt<=m.from&&(m.until===null?m.exitKnownAt===null:int(m.until)&&m.until>m.from&&m.exitKnownAt!==null&&int(m.exitKnownAt)&&m.exitKnownAt>=m.from&&m.exitKnownAt<=m.until),'universe membership PIT')
  const expected=new Set<string>()
  for(const at of d.dates) for(const m of d.members) if(m.from<=at&&(m.until===null||at<m.until)){
    const k=key(m.symbol,at)
    check(!expected.has(k),'ambiguous universe membership')
    expected.add(k)
  }
  check(rows.length===expected.size&&rows.length>0&&distinct(rows.map(r=>r.id)),'incomplete universe or duplicate row')
  const train:Row[]=[],validation:Row[]=[]
  for(const r of rows){
    check(r.engine===d.engine&&typeof r.id==='string'&&r.id.length>0&&expected.delete(key(r.symbol,r.at)),'unexpected universe observation')
    check([r.at,r.knownAt,r.labelEnd,r.labelKnownAt].every(int)&&r.knownAt<=r.at&&r.at<=r.labelEnd&&r.labelEnd<=r.labelKnownAt&&(r.label===0||r.label===1),'feature look-ahead or invalid label')
    if(r.at<d.trainEnd){
      check(r.split==='train'&&r.labelKnownAt<d.trainEnd,'train/validation leakage')
      train.push(r)
    }else{
      check(r.split==='validation'&&r.labelKnownAt<d.lockedAt,'validation/locked OOS leakage')
      validation.push(r)
    }
  }
  check(expected.size===0&&train.length>0&&validation.length>0,'missing split')
  // Exact fit inputs: any validation row, omission, duplication or foreign ID is a veto.
  const trainIds=new Set(train.map(r=>r.id))
  check(d.fittedIds.length===train.length&&distinct(d.fittedIds)&&d.fittedIds.every(id=>trainIds.has(id)),'preprocessing fit leakage')
  const counts=(a:Row[])=>[a.filter(r=>r.label===0).length,a.filter(r=>r.label===1).length] as const
  const tr=counts(train), va=counts(validation)
  check(tr.every(n=>n>=d.minClassCount),'insufficient training class')
  // Balanced class weights only from train. Validation remains untouched, including missing classes.
  return {engine:d.engine,trainCounts:tr,validationCounts:va,trainWeights:[train.length/(2*tr[0]),train.length/(2*tr[1])] as const,
    validationImbalanced:Math.min(...va)<d.minClassCount,completeDeclaredUniverse:true,activationEligible:false as const}
}
export type Trial = { id:string; status:'complete'|'failed'; split:'validation'; p:number|null; score:number|null; endedAt:number }
export type Family = { engine:Engine; frozenAt:number; firstEvaluationAt:number; lockedAt:number; ids:readonly string[]; alpha:number }
/** Holm step-down on externally supplied valid marginal p-values, arbitrary dependence.
 * Failed trials count in the registered family as p=1. Never use OOS for selection.
 * No p-value validity, holdout durability, or correction across undeclared research is asserted. */
export function auditFamily(f:Family, trials:readonly Trial[]){
  check(['BIST','US','OPT'].includes(f.engine)&&[f.frozenAt,f.firstEvaluationAt,f.lockedAt].every(int)&&f.frozenAt<f.firstEvaluationAt&&f.firstEvaluationAt<f.lockedAt&&Number.isFinite(f.alpha)&&f.alpha>0&&f.alpha<1,'family design')
  check(f.ids.length>0&&f.ids.length<=10000&&distinct(f.ids)&&f.ids.every(id=>typeof id==='string'&&id.length>0),'family manifest')
  check(trials.length===f.ids.length&&distinct(trials.map(t=>t.id)),'missing or repeated experiment')
  const ids=new Set(f.ids)
  const ranked=trials.map(t=>{
    check(ids.delete(t.id)&&t.split==='validation'&&int(t.endedAt)&&t.endedAt>=f.firstEvaluationAt&&t.endedAt<f.lockedAt,'snooping or OOS use')
    check(t.status==='complete'&&typeof t.p==='number'&&Number.isFinite(t.p)&&t.p>=0&&t.p<=1&&typeof t.score==='number'&&Number.isFinite(t.score)||t.status==='failed'&&t.p===null&&t.score===null,'trial evidence')
    return {...t,effectiveP:t.status==='failed'?1:t.p!}
  }).sort((a,b)=>a.effectiveP-b.effectiveP||(a.id<b.id?-1:a.id>b.id?1:0))
  let previous=0
  const corrected=ranked.map((t,i)=>{
    const adjustedP=Math.min(1,Math.max(previous,(ranked.length-i)*t.effectiveP))
    previous=adjustedP
    return {...t,adjustedP,reject:t.status==='complete'&&adjustedP<=f.alpha}
  })
  const best=corrected.filter(t=>t.reject).sort((a,b)=>b.score!-a.score!||(a.id<b.id?-1:a.id>b.id?1:0))[0]
  return {engine:f.engine,familySize:f.ids.length,corrected,selected:best?.id??null,activationEligible:false as const}
}
