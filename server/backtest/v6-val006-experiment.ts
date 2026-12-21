import { createHash } from 'node:crypto'
import { closeSync, fsyncSync, openSync, readFileSync, readdirSync, realpathSync, unlinkSync, writeFileSync, lstatSync } from 'node:fs'
import {join} from 'node:path'
import {snapshot,walkForward,combinatorialPurged,type Snapshot,type Plan,type Engine} from './v6-val002-pit.ts'
import {auditFamily,type Trial} from './v6-val004-leakage.ts'
/** Disposable synthetic-only reference. The root must be isolated, trusted and provisioned by caller.
 * Single local filesystem, exclusive lock and durable file records; not a production authorization boundary. */
const digest=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
function check(ok:unknown,why:string):asserts ok {if(!ok)throw new Error(why)}
const hash=(s:string)=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)
const id=(s:string)=>typeof s==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(s)
const unique=(x:readonly string[])=>new Set(x).size===x.length
type Config={id:string;configHash:string}
type Costs={id:string;policyHash:string}
export type Spec={id:string;engine:Engine;model:Config;baseline:Config;candidates:readonly Config[];seed:number;codeSha:string;scenarios:readonly Costs[];primaryScenario:string;alpha:number;embargoMs:number}
type Manifest={spec:Spec;snapshotHash:string;sourceHash:string;planHash:string;foldIds:string[];diagnosticHash:string;lockedHash:string;lockedFrom:number;lockedThrough:number;researchFrom:number;researchThrough:number}
export type Result={candidate:string;scenario:string;status:'complete'|'failed';score:number|null;p:number|null;artifactHash:string;foldPlanHash:string}
type Entry={kind:'register';manifest:Manifest}|{kind:'result';experiment:string;result:Result}|{kind:'reserve';experiment:string;selected:string;engine:Engine;lockedHash:string;lockedFrom:number;lockedThrough:number}|{kind:'finish';experiment:string;status:'complete'|'failed';artifactHash:string}
type RecordEntry={sequence:number;previous:string;event:Entry;hash:string}
const ZERO='0'.repeat(64)
const name=(n:number)=>String(n).padStart(6,'0')+'.json'
const resultKey=(c:string,s:string)=>c+'/'+s
function configOk(c:Config){return !!c&&id(c.id)&&hash(c.configHash)}
function createManifest(spec:Spec,s:Snapshot,p:Plan):Manifest{
  check(id(spec.id)&&['BIST','US','OPT'].includes(spec.engine)&&spec.engine===s.engine&&configOk(spec.model)&&configOk(spec.baseline)&&spec.candidates.length>0&&spec.candidates.length<=20&&spec.candidates.every(configOk)&&unique([spec.baseline.id,...spec.candidates.map(c=>c.id)])&&Number.isSafeInteger(spec.seed)&&spec.seed>0&&/^[a-f0-9]{40}$/.test(spec.codeSha),'experiment identity')
  check(spec.scenarios.length>=2&&spec.scenarios.length<=10&&spec.scenarios.every(c=>id(c.id)&&hash(c.policyHash))&&unique(spec.scenarios.map(c=>c.id))&&spec.scenarios.some(c=>c.id===spec.primaryScenario)&&Number.isFinite(spec.alpha)&&spec.alpha>0&&spec.alpha<1&&Number.isSafeInteger(spec.embargoMs)&&spec.embargoMs>=0,'scenario or trial family')
  const rebuilt=snapshot(s.engine,s.sourceHash,s.asOf,s.rows)
  check(rebuilt.hash===s.hash,'immutable snapshot')
  const plan=walkForward(rebuilt,p.mode,p.initialTrain,p.validationSize,p.lockedStart,p.warmupSize)
  check(plan.hash===p.hash&&JSON.stringify(plan)===JSON.stringify(p),'fold manifest')
  const diagnostic=combinatorialPurged(rebuilt,plan,3,1,spec.embargoMs)
  check(diagnostic.allUsable,'purge embargo diagnostics')
  const locked=rebuilt.rows.slice(plan.lockedStart)
  // End includes outcome horizon; disallow reused/overlapping locked intervals even if dataset is rehashed.
  const end=Math.max(...locked.map(r=>r.labelKnownAt))
  return {spec:structuredClone(spec),snapshotHash:rebuilt.hash,sourceHash:rebuilt.sourceHash,planHash:plan.hash,foldIds:plan.folds.map(f=>f.id),diagnosticHash:digest(diagnostic),lockedHash:digest([spec.engine,locked]),lockedFrom:locked[0]!.at,lockedThrough:end,researchFrom:Math.min(...rebuilt.rows.slice(0,plan.lockedStart).map(r=>r.featureKnownAt)),researchThrough:rebuilt.rows[plan.lockedStart-1]!.at}
}
function readJournal(root:string):RecordEntry[]{
  const files=readdirSync(root).filter(f=>f!=='.lock').sort()
  check(files.length<=10000&&files.every((f,i)=>f===name(i+1)),'journal gap or unexpected file')
  let previous=ZERO
  return files.map((f,i)=>{
    const path=join(root,f),st=lstatSync(path)
    check(st.isFile()&&!st.isSymbolicLink()&&st.size<=1024*1024,'journal file identity')
    const r=JSON.parse(readFileSync(path,'utf8')) as RecordEntry
    const body={sequence:r.sequence,previous:r.previous,event:r.event}
    check(r.sequence===i+1&&r.previous===previous&&r.hash===digest(body),'journal hash chain')
    previous=r.hash;return r
  })
}
function append(root:string,rows:RecordEntry[],event:Entry){
  check(rows.length<10000,'journal capacity')
  const body={sequence:rows.length+1,previous:rows.at(-1)?.hash??ZERO,event},content=JSON.stringify({...body,hash:digest(body)})
  check(Buffer.byteLength(content)<=1024*1024,'journal entry too large')
  const fd=openSync(join(root,name(body.sequence)),'wx',0o600)
  try{writeFileSync(fd,content);fsyncSync(fd)}finally{closeSync(fd)}
  // Directory metadata flush on POSIX. Windows power-loss guarantees require separate host testing.
  if(process.platform!=='win32'){const dir=openSync(root,'r');try{fsyncSync(dir)}finally{closeSync(dir)}}
}
function state(rows:RecordEntry[],experiment:string){
  const manifest=rows.find(x=>x.event.kind==='register'&&x.event.manifest.spec.id===experiment)?.event
  check(manifest?.kind==='register','unknown experiment')
  const results:Result[]=rows.flatMap(x=>x.event.kind==='result'&&x.event.experiment===experiment?[x.event.result]:[])
  const reserved=rows.find(x=>x.event.kind==='reserve'&&x.event.experiment===experiment)
  const finished=rows.find(x=>x.event.kind==='finish'&&x.event.experiment===experiment)
  return {manifest:manifest.manifest,results,reserved,finished}
}
function noSpentTuning(rows:RecordEntry[],m:Manifest){
  check(!rows.some(r=>r.event.kind==='reserve'&&r.event.engine===m.spec.engine&&r.event.lockedFrom<=m.researchThrough&&r.event.lockedThrough>=m.researchFrom),'spent OOS cannot enter research')
}
function selectedCandidate(m:Manifest,results:Result[]){
  const {spec}=m,all=[spec.baseline,...spec.candidates]
  const ids=all.flatMap(c=>spec.scenarios.map(s=>resultKey(c.id,s.id)))
  const trials:Trial[]=results.map(r=>({id:resultKey(r.candidate,r.scenario),status:r.status,split:'validation',p:r.status==='complete'?(r.candidate===spec.baseline.id?1:r.p):null,score:r.score,endedAt:1}))
  // Logical prereg/result boundary; real evaluation time and p validity remain external.
  const family=auditFamily({engine:spec.engine,frozenAt:0,firstEvaluationAt:1,lockedAt:2,ids,alpha:spec.alpha},trials)
  const byId=new Map(results.map(r=>[resultKey(r.candidate,r.scenario),r]))
  const adjusted=new Map(family.corrected.map(r=>[r.id,r]))
  const baseline=spec.scenarios.map(s=>byId.get(resultKey(spec.baseline.id,s.id))!)
  check(baseline.every(r=>r.status==='complete'),'baseline failed')
  const eligible=spec.candidates.filter(c=>spec.scenarios.every((s,i)=>{
    const k=resultKey(c.id,s.id),r=byId.get(k)!
    return r.status==='complete'&&r.score!>baseline[i]!.score!&&adjusted.get(k)!.reject
  }))
  eligible.sort((a,b)=>byId.get(resultKey(b.id,spec.primaryScenario))!.score!-byId.get(resultKey(a.id,spec.primaryScenario))!.score!||(a.id<b.id?-1:1))
  return eligible[0]?.id??null
}
export class ExperimentJournal{
  readonly #root:string
  constructor(root:string){const st=lstatSync(root);check(st.isDirectory()&&!st.isSymbolicLink(),'trusted directory required');this.#root=realpathSync(root)}
  #withLock<T>(fn:(rows:RecordEntry[])=>T):T{
    const path=join(this.#root,'.lock'),fd=openSync(path,'wx',0o600)
    try{return fn(readJournal(this.#root))}finally{closeSync(fd);unlinkSync(path)}
  }
  register(spec:Spec,s:Snapshot,p:Plan){
    const manifest=createManifest(spec,s,p)
    return this.#withLock(rows=>{check(!rows.some(r=>r.event.kind==='register'&&r.event.manifest.spec.id===spec.id),'duplicate experiment')
      noSpentTuning(rows,manifest);append(this.#root,rows,{kind:'register',manifest});return digest(manifest)})
  }
  record(experiment:string,result:Result){
    return this.#withLock(rows=>{
      const x=state(rows,experiment),s=x.manifest.spec
      check(!x.reserved&&!x.finished,'frozen after reserve');noSpentTuning(rows,x.manifest)
      check([s.baseline,...s.candidates].some(c=>c.id===result.candidate)&&s.scenarios.some(c=>c.id===result.scenario)&&hash(result.artifactHash)&&result.foldPlanHash===x.manifest.planHash,'undeclared result or fold identity')
      check(result.status==='complete'&&typeof result.score==='number'&&Number.isFinite(result.score)&&typeof result.p==='number'&&Number.isFinite(result.p)&&result.p>=0&&result.p<=1||result.status==='failed'&&result.score===null&&result.p===null,'result validity')
      check(!x.results.some(r=>resultKey(r.candidate,r.scenario)===resultKey(result.candidate,result.scenario)),'duplicate result')
      append(this.#root,rows,{kind:'result',experiment,result:structuredClone(result)})
    })
  }
  reserve(experiment:string){
    return this.#withLock(rows=>{
      const x=state(rows,experiment),m=x.manifest
      check(!x.reserved&&!x.finished,'OOS already consumed');noSpentTuning(rows,m)
      const selected=selectedCandidate(m,x.results);check(selected,'no eligible candidate')
      const usedResearch=new Set(rows.flatMap(r=>r.event.kind==='result'?[r.event.experiment]:[]))
      check(!rows.some(r=>r.event.kind==='register'&&r.event.manifest.spec.id!==experiment&&usedResearch.has(r.event.manifest.spec.id)&&r.event.manifest.spec.engine===m.spec.engine&&r.event.manifest.researchFrom<=m.lockedThrough&&r.event.manifest.researchThrough>=m.lockedFrom),'OOS previously used for research')
      check(!rows.some(r=>r.event.kind==='reserve'&&r.event.engine===m.spec.engine&&(r.event.lockedHash===m.lockedHash||r.event.lockedFrom<=m.lockedThrough&&r.event.lockedThrough>=m.lockedFrom)),'overlapping OOS already consumed')
      // Reservation is written BEFORE any external evaluation. It is never refunded, even on failure.
      const event:Entry={kind:'reserve',experiment,selected,engine:m.spec.engine,lockedHash:m.lockedHash,lockedFrom:m.lockedFrom,lockedThrough:m.lockedThrough}
      append(this.#root,rows,event);return {selected,lockedHash:m.lockedHash,syntheticOnly:true as const,activationEligible:false as const}
    })
  }
  finish(experiment:string,status:'complete'|'failed',artifactHash:string){
    return this.#withLock(rows=>{
      const x=state(rows,experiment)
      check(x.reserved&&!x.finished&&(status==='complete'||status==='failed')&&hash(artifactHash),'OOS finish state')
      append(this.#root,rows,{kind:'finish',experiment,status,artifactHash})
    })
  }
  inspect(experiment:string){return this.#withLock(rows=>structuredClone(state(rows,experiment)))}
}
