import { createHash } from 'node:crypto'

/** Synthetic/research contract only; never authorizes data access, model activation or orders. */
export type Engine = 'BIST'|'US'|'OPT'
export type Sample = { id:string; at:number; featureKnownAt:number; labelEnd:number; labelKnownAt:number; feature:number }
export type Snapshot = { engine:Engine; sourceHash:string; asOf:number; rows:readonly Readonly<Sample>[]; hash:string }
export type Fold = { id:string; train:number[]; validation:number[]; warmup:number[]; purgedTrain:number[]; purgedValidation:number[] }
export type Plan = { snapshotHash:string; engine:Engine; lockedStart:number; mode:'anchored'|'rolling'; initialTrain:number; validationSize:number; warmupSize:number; folds:Fold[]; hash:string }
const sha = (value:unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
function requireValid(ok:unknown, reason:string): asserts ok { if(!ok) throw new Error(reason) }
const integer = (n:number) => Number.isSafeInteger(n)
const range = (a:number,b:number) => Array.from({length:b-a},(_,i)=>a+i)
const validHash = (x:string) => /^[0-9a-f]{64}$/.test(x)
const maturedBefore = (s:Sample, boundary:number) => s.labelEnd < boundary && s.labelKnownAt < boundary

export function snapshot(engine:Engine, sourceHash:string, asOf:number, input:readonly Sample[]):Snapshot {
  requireValid(['BIST','US','OPT'].includes(engine)&&validHash(sourceHash)&&integer(asOf),'snapshot identity')
  requireValid(input.length>=4&&input.length<=10000,'snapshot bound')
  const ids=new Set<string>()
  let last=-Infinity
  const rows=input.map(r=>{
    requireValid(typeof r.id==='string'&&r.id.length>0&&r.id.length<=128&&!ids.has(r.id),'duplicate sample')
    requireValid([r.at,r.featureKnownAt,r.labelEnd,r.labelKnownAt].every(integer)&&Number.isFinite(r.feature),'sample bounds')
    requireValid(r.at>last&&r.featureKnownAt<=r.at&&r.at<=r.labelEnd&&r.labelEnd<=r.labelKnownAt&&r.labelKnownAt<=asOf,'PIT or delayed label as-of')
    ids.add(r.id);last=r.at
    return Object.freeze({id:r.id,at:r.at,featureKnownAt:r.featureKnownAt,labelEnd:r.labelEnd,labelKnownAt:r.labelKnownAt,feature:r.feature})
  })
  const body={engine,sourceHash,asOf,rows:Object.freeze(rows)}
  return Object.freeze({...body,hash:sha(body)})
}
function checkSnapshot(s:Snapshot) {
  requireValid(snapshot(s.engine,s.sourceHash,s.asOf,s.rows).hash===s.hash,'snapshot integrity')
}
function hashPlan(p:Omit<Plan,'hash'>) { return sha(p) }
function checkPlan(s:Snapshot,p:Plan) {
  checkSnapshot(s)
  const {hash,...body}=p
  requireValid(p.snapshotHash===s.hash&&p.engine===s.engine&&hashPlan(body)===hash&&
    walkForward(s,p.mode,p.initialTrain,p.validationSize,p.lockedStart,p.warmupSize).hash===hash,'plan identity')
}

/** Closed information intervals: same-time labels are conservatively excluded. */
export function walkForward(s:Snapshot, mode:'anchored'|'rolling', initialTrain:number,
  validationSize:number, lockedStart:number, warmupSize:number):Plan {
  checkSnapshot(s)
  requireValid(['anchored','rolling'].includes(mode)&&[initialTrain,validationSize,lockedStart,warmupSize].every(integer)&&
    initialTrain>=2&&validationSize>=1&&lockedStart>initialTrain&&lockedStart<s.rows.length&&
    warmupSize>=1&&warmupSize<=initialTrain,'fold bounds')
  const lockedAt=s.rows[lockedStart]!.at
  const folds:Fold[]=[]
  for(let first=initialTrain;first<lockedStart;first+=validationSize) {
    const end=Math.min(first+validationSize,lockedStart), validationAt=s.rows[first]!.at
    const candidates=range(mode==='anchored'?0:first-initialTrain,first)
    const train=candidates.filter(i=>maturedBefore(s.rows[i]!,validationAt))
    const purgedTrain=candidates.filter(i=>!train.includes(i))
    // Validation is selection-only; no label may cross into locked final OOS.
    const validation=range(first,end).filter(i=>maturedBefore(s.rows[i]!,lockedAt))
    const purgedValidation=range(first,end).filter(i=>!validation.includes(i))
    requireValid(train.length>0&&validation.length>0,'empty fold after purge')
    folds.push({id:mode+'-'+first,train,validation,warmup:range(first-warmupSize,first),purgedTrain,purgedValidation})
  }
  const body={snapshotHash:s.hash,engine:s.engine,lockedStart,mode,initialTrain,validationSize,warmupSize,folds}
  return {...body,hash:hashPlan(body)}
}
const overlaps=(a:Sample,from:number,through:number)=>a.at<=through&&a.labelEnd>=from

/** CPCV diagnostic is NOT a causal deployment simulation: train may include future groups.
 * Final OOS is excluded entirely. Report combination/path cardinality, not fabricated path metrics. */
export function combinatorialPurged(s:Snapshot,p:Plan,groups:number,testGroups:number,embargoMs:number) {
  checkPlan(s,p)
  requireValid([groups,testGroups,embargoMs].every(integer)&&groups>=3&&groups<=8&&testGroups>=1&&testGroups<groups&&embargoMs>=0,'CPCV bounds')
  const lockedAt=s.rows[p.lockedStart]!.at
  const eligible=range(0,p.lockedStart).filter(i=>maturedBefore(s.rows[i]!,lockedAt))
  requireValid(eligible.length>=groups,'CPCV group size')
  const blocks=range(0,groups).map(g=>eligible.slice(Math.floor(g*eligible.length/groups),Math.floor((g+1)*eligible.length/groups)))
  const combinations:number[][]=[]
  function choose(from:number, chosen:number[]) {
    if(chosen.length===testGroups){combinations.push(chosen);return}
    for(let g=from;g<groups;g++) choose(g+1,[...chosen,g])
  }
  choose(0,[])
  const splits=combinations.map(selected=>{
    const test=selected.flatMap(g=>blocks[g]!)
    const intervals=selected.map(g=>{
      const b=blocks[g]!
      return {start:s.rows[b[0]!]!.at,end:Math.max(...b.map(i=>s.rows[i]!.labelEnd))}
    })
    const others=range(0,groups).filter(g=>!selected.includes(g)).flatMap(g=>blocks[g]!)
    const purged=others.filter(i=>intervals.some(v=>overlaps(s.rows[i]!,v.start,v.end)))
    const embargoed=others.filter(i=>!purged.includes(i)&&intervals.some(v=>s.rows[i]!.at>v.end&&s.rows[i]!.at-v.end<=embargoMs))
    const train=others.filter(i=>!purged.includes(i)&&!embargoed.includes(i))
    return {selected,test,train,purged,embargoed,usable:train.length>0,
      futureTraining:train.some(i=>s.rows[i]!.at>s.rows[test[0]!]!.at)}
  })
  return {splits,combinations:splits.length,theoreticalPaths:splits.length*testGroups/groups,
    allUsable:splits.every(x=>x.usable),deploymentEligible:false as const}
}

/** In-process single-use gate; a durable/global OOS ledger is a later operational/experiment gate. */
export class OosLock {
  readonly #snapshot:Snapshot
  readonly #plan:Plan
  #selected:string|null=null
  #spent=false
  constructor(s:Snapshot,p:Plan){checkPlan(s,p);this.#snapshot=s;this.#plan=structuredClone(p)}
  select(candidate:string,validationFoldIds:readonly string[]){
    requireValid(!this.#selected&&!this.#spent&&candidate.trim().length>0,'selection already frozen')
    requireValid(JSON.stringify(validationFoldIds)===JSON.stringify(this.#plan.folds.map(f=>f.id)),'validation proof mismatch')
    this.#selected=candidate
  }
  consume(candidate:string,s:Snapshot){
    checkSnapshot(s)
    requireValid(this.#selected===candidate&&candidate.length>0&&!this.#spent&&s.hash===this.#snapshot.hash,'locked OOS already spent or identity mismatch')
    this.#spent=true
    return Object.freeze(range(this.#plan.lockedStart,s.rows.length))
  }
}

/** Warmup observations seed feature history but never emit a scored point. */
type FoldState={ identity:string; cursor:number; observationCursor:number; previous:number[]; scored:{index:number; mean:number}[] }
function foldIdentity(s:Snapshot,p:Plan,f:Fold){return sha([s.hash,p.hash,f.id])}
function getFold(s:Snapshot,p:Plan,id:string){
  checkPlan(s,p);const f=p.folds.find(f=>f.id===id);requireValid(f,'fold identity');return f
}
export function startFold(s:Snapshot,p:Plan,id:string):FoldState{
  const f=getFold(s,p,id)
  return {identity:foldIdentity(s,p,f),cursor:0,observationCursor:f.warmup.at(-1)!+1,previous:f.warmup.map(i=>s.rows[i]!.feature).slice(-2),scored:[]}
}
export function advanceFold(s:Snapshot,p:Plan,id:string,state:FoldState,from:number,to:number):FoldState{
  const f=getFold(s,p,id)
  requireValid(state.identity===foldIdentity(s,p,f)&&integer(from)&&integer(to)&&from===state.cursor&&to>from&&to<=f.validation.length&&
    state.scored.length===from&&integer(state.observationCursor)&&state.previous.length>0&&state.previous.length<=2,'fold partition')
  const next=structuredClone(state)
  for(let k=from;k<to;k++){
    const index=f.validation[k]!
    // Intervening feature observations can seed history even if their labels were purged.
    // They are never scored or used as labels.
    requireValid(next.observationCursor<=index&&next.observationCursor>=0,'observation cursor')
    while(next.observationCursor<index){
      next.previous=[...next.previous,s.rows[next.observationCursor]!.feature].slice(-2)
      next.observationCursor++
    }
    const mean=next.previous.reduce((sum,v)=>sum+v,0)/next.previous.length
    requireValid(Number.isFinite(mean),'feature value')
    next.scored.push({index,mean})
    next.previous=[...next.previous,s.rows[index]!.feature].slice(-2)
    next.observationCursor=index+1
    next.cursor++
  }
  return next
}
export function sealFold(state:FoldState){return JSON.stringify({state,hash:sha(state)})}
export function restoreFold(s:Snapshot,p:Plan,id:string,encoded:string):FoldState{
  requireValid(encoded.length<=1024*1024,'checkpoint bound')
  const envelope=JSON.parse(encoded)
  const st=envelope.state as FoldState,f=getFold(s,p,id)
  requireValid(envelope.hash===sha(st)&&st.identity===foldIdentity(s,p,f)&&integer(st.cursor)&&st.cursor>=0&&st.cursor<=f.validation.length&&
    st.scored.length===st.cursor,'checkpoint integrity')
  // Revalidate prior state from deterministic inputs, not just a recomputable checksum.
  const initial=startFold(s,p,id)
  const expected=st.cursor===0?initial:advanceFold(s,p,id,initial,0,st.cursor)
  requireValid(JSON.stringify(st)===JSON.stringify(expected),'checkpoint state')
  return structuredClone(st)
}
export function finishFold(s:Snapshot,p:Plan,id:string,st:FoldState){
  const f=getFold(s,p,id)
  requireValid(st.cursor===f.validation.length,'incomplete fold')
  return restoreFold(s,p,id,sealFold(st)).scored
}

/** Metric ledger uses chronological net PnL observations in integer cents. Each traded row is
 * one closed outcome for this fixture; production overlapping lots require actual execution ledger. */
export type LedgerRow={ id:string; pnlCents:number; traded:boolean }
export type LedgerPart={ start:number; openingCash:number; rows:LedgerRow[]; hash:string }
export function ledgerPart(start:number,openingCash:number,rows:readonly LedgerRow[]):LedgerPart{
  requireValid(integer(start)&&start>=0&&integer(openingCash)&&openingCash>0&&rows.length>0,'ledger part')
  requireValid(rows.every(r=>typeof r.id==='string'&&r.id.length>0&&integer(r.pnlCents)&&typeof r.traded==='boolean'&&(r.traded||r.pnlCents===0)),'ledger row')
  const body={start,openingCash,rows:rows.map(r=>({...r}))}
  return {...body,hash:sha(body)}
}
export function mergedMetrics(ids:readonly string[],initialCash:number,parts:readonly LedgerPart[]){
  requireValid(integer(initialCash)&&initialCash>0&&ids.length>0&&new Set(ids).size===ids.length,'ledger manifest')
  let cash=initialCash,peak=cash,mdd=0,grossWin=0,grossLoss=0,cursor=0
  const equity:number[]=[],returns:number[]=[]
  for(const part of parts){
    const {hash,...body}=part
    requireValid(sha(body)===hash&&part.start===cursor&&part.openingCash===cash&&part.rows.length>0,'ledger integrity or partition')
    const validated=ledgerPart(part.start,part.openingCash,part.rows)
    requireValid(validated.hash===hash,'ledger row identity')
    for(const row of part.rows){
      requireValid(cursor<ids.length&&row.id===ids[cursor],'missing/duplicate/out-of-order ledger')
      const previous=cash;cash+=row.pnlCents
      requireValid(integer(cash)&&cash>0,'equity invalid')
      returns.push(row.pnlCents/previous);equity.push(cash);peak=Math.max(peak,cash)
      mdd=Math.max(mdd,(peak-cash)/peak)
      if(row.traded){grossWin+=Math.max(0,row.pnlCents);grossLoss+=Math.max(0,-row.pnlCents)}
      requireValid(integer(grossWin)&&integer(grossLoss),'profit sum bound')
      cursor++
    }
  }
  requireValid(cursor===ids.length,'incomplete ledger')
  const mean=returns.reduce((a,b)=>a+b,0)/returns.length
  const variance=returns.length>1?returns.reduce((a,b)=>a+(b-mean)**2,0)/(returns.length-1):0
  return {equity,returns,netPnlCents:cash-initialCash,finalCash:cash,profitFactor:grossLoss>0?grossWin/grossLoss:null,
    maxDrawdown:mdd,sharpePerObservation:variance>0?mean/Math.sqrt(variance):null}
}
