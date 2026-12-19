// UDA-005 offline macro vintage contract. No network, secrets or activation.
export type Source = 'BLS' | 'BEA' | 'TREASURY' | 'EVDS'
export type Operation = 'ACQUIRE' | 'RETAIN' | 'TRAIN'
export type Grant = {source:Source;seriesId:string;operation:Operation;verdict:'ALLOW'|'DENY'|'UNKNOWN';evidence:string;checkedAt:string;expiresAt:string}
export type Series = {source:Source;seriesId:string;frequency:'DAILY'|'MONTHLY'|'QUARTERLY';unit:string;basis:string;maxAgeMs:number}
export type Vintage = {source:Source;seriesId:string;periodStart:string;periodEnd:string;unit:string;basis:string;
  revision:number;vintageId:string;previousId:string|null;value:number|null;
  publishedAt:string;availableAt:string;observedAt:string;publicationEvidence:string}
export type Result = {status:'READY';vintage:Vintage;mode:'SYNTHETIC'|'OBSERVED';ageMs:number;releaseLagMs:number;observationLagMs:number} |
  {status:'UNKNOWN';reason:'RIGHTS'|'MISSING'|'REVISION_GAP'|'CONFLICT'|'STALE'|'WITHDRAWN'}
function check(x:unknown,msg:string): asserts x {if(!x)throw new Error(msg)}
function time(s:string):number {
  check(typeof s==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(s),'UTC_REQUIRED')
  const t=Date.parse(s);check(Number.isFinite(t)&&new Date(t).toISOString().slice(0,19)===s.slice(0,19),'INVALID_TIME');return t
}
function day(s:string):number {check(/^\d{4}-\d{2}-\d{2}$/.test(s),'INVALID_DAY');return time(s+'T00:00:00Z')}
const allowedSources=new Set(['BLS','BEA','TREASURY','EVDS'])
export function permitted(source:string,seriesId:string,op:Operation,grants:readonly Grant[],asOf:string):boolean {
  const now=time(asOf)
  if(!allowedSources.has(source)||!seriesId.trim())return false
  const candidates=grants.filter(g=>g.source===source&&g.seriesId===seriesId&&g.operation===op&&time(g.checkedAt)<=now)
  if(!candidates.length)return false
  const latest=Math.max(...candidates.map(g=>time(g.checkedAt)))
  const selected=candidates.filter(g=>time(g.checkedAt)===latest)
  return selected.every(g=>g.verdict==='ALLOW'&&g.evidence.trim()&&time(g.expiresAt)>now)
}
// Credential *references* only. A broker secret is never an acceptable macro key.
export function dataCredentialRef(source:Source,ref:string|null):boolean {
  if(source==='TREASURY')return ref===null
  if(source==='BLS'&&ref===null)return true
  return ref==='macro:'+source+':api-key'
}
function validateSeries(s:Series){
  check(allowedSources.has(s.source)&&s.seriesId.trim()&&s.unit.trim()&&s.basis.trim(),'INVALID_SERIES')
  check(['DAILY','MONTHLY','QUARTERLY'].includes(s.frequency)&&Number.isSafeInteger(s.maxAgeMs)&&s.maxAgeMs>0,'INVALID_SERIES')
}
function validatePeriod(s:Series,start:string,end:string){
  const a=day(start),b=day(end)
  check(a<=b,'INVALID_PERIOD')
  const dt=new Date(a),month=dt.getUTCMonth()
  if(s.frequency==='DAILY')check(a===b,'INVALID_PERIOD')
  else {
    check(dt.getUTCDate()===1&&(s.frequency==='MONTHLY'||month%3===0),'INVALID_PERIOD')
    const endExpected=Date.UTC(dt.getUTCFullYear(),month+(s.frequency==='MONTHLY'?1:3),0)
    check(b===endExpected,'INVALID_PERIOD')
  }
}
function validateVintage(s:Series,v:Vintage){
  check(v.source===s.source&&v.seriesId===s.seriesId&&v.unit===s.unit&&v.basis===s.basis,'SERIES_MISMATCH')
  validatePeriod(s,v.periodStart,v.periodEnd)
  check(Number.isSafeInteger(v.revision)&&v.revision>=1&&v.vintageId.trim()&&
    (v.revision===1?v.previousId===null:typeof v.previousId==='string'&&v.previousId.trim()),'INVALID_REVISION')
  check(v.value===null||Number.isFinite(v.value),'INVALID_VALUE')
  check(day(v.periodEnd)<=time(v.publishedAt)&&time(v.publishedAt)<=time(v.availableAt)&&
    time(v.availableAt)<=time(v.observedAt)&&v.publicationEvidence.trim(),'INVALID_PUBLICATION')
}
export class MacroArchive {
  readonly #series:Series
  readonly #rows:Vintage[]
  readonly #mode:'SYNTHETIC'|'OBSERVED'
  constructor(series:Series,rows:readonly Vintage[],mode:'SYNTHETIC'|'OBSERVED'){
    check(mode==='SYNTHETIC'||mode==='OBSERVED','INVALID_MODE')
    this.#series=structuredClone(series);this.#rows=structuredClone([...rows]);this.#mode=mode
    validateSeries(this.#series);this.#rows.forEach(v=>validateVintage(this.#series,v))
  }
  snapshot(){return structuredClone({series:this.#series,rows:this.#rows,mode:this.#mode})}
  select(start:string,end:string,asOf:string,grants:readonly Grant[],purpose:'RETAIN'|'TRAIN'='RETAIN'):Result{
    validatePeriod(this.#series,start,end);const cutoff=time(asOf)
    if(this.#mode==='OBSERVED'&&(!permitted(this.#series.source,this.#series.seriesId,'RETAIN',grants,asOf)||
      !permitted(this.#series.source,this.#series.seriesId,purpose,grants,asOf)))return {status:'UNKNOWN',reason:'RIGHTS'}
    const known=this.#rows.filter(v=>v.periodStart===start&&v.periodEnd===end&&time(v.observedAt)<=cutoff)
    if(!known.length)return {status:'UNKNOWN',reason:'MISSING'}
    const revisions=new Map<number,Vintage>(),ids=new Set<string>()
    for(const v of known){
      const earlier=revisions.get(v.revision)
      if(earlier){
        if(JSON.stringify(earlier)!==JSON.stringify(v))return {status:'UNKNOWN',reason:'CONFLICT'}
        continue
      }
      if(ids.has(v.vintageId))return {status:'UNKNOWN',reason:'CONFLICT'}
      revisions.set(v.revision,v);ids.add(v.vintageId)
    }
    const ordered=[...revisions.values()].sort((a,b)=>a.revision-b.revision)
    for(let i=0;i<ordered.length;i++){
      const v=ordered[i]!,prev=ordered[i-1]
      if(v.revision!==i+1||(prev&&(v.previousId!==prev.vintageId||
        time(v.publishedAt)<time(prev.publishedAt)||time(v.availableAt)<time(prev.availableAt)||
        time(v.observedAt)<time(prev.observedAt))))return {status:'UNKNOWN',reason:'REVISION_GAP'}
    }
    const current=ordered.at(-1)!
    if(current.value===null)return {status:'UNKNOWN',reason:'WITHDRAWN'}
    const ageMs=cutoff-time(current.availableAt)
    if(ageMs>this.#series.maxAgeMs)return {status:'UNKNOWN',reason:'STALE'}
    return structuredClone({status:'READY',vintage:current,mode:this.#mode,ageMs,
      releaseLagMs:time(current.publishedAt)-day(current.periodEnd),
      observationLagMs:time(current.observedAt)-time(current.availableAt)})
  }
}
