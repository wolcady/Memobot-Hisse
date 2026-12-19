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

// Current provider snapshots are NOT point-in-time vintages. No publication/availability
// or revision number is inferred from a retrieval, period label, or provider metadata.
export type SnapshotObservation = {source:Source;seriesId:string;periodStart:string;periodEnd:string;value:number|null;quality:'PRESENT'|'MISSING';nativeNote:string|null}
type Obj=Record<string,unknown>
function obj(x:unknown):Obj {check(x!==null&&typeof x==='object'&&!Array.isArray(x),'INVALID_RESPONSE');return x as Obj}
function arr(x:unknown):unknown[]{check(Array.isArray(x),'INVALID_RESPONSE');return x}
function str(x:unknown):string{check(typeof x==='string','INVALID_RESPONSE');return x}
function snapshotValue(x:unknown,missing:unknown):number|null{
  if(x===missing)return null
  check(typeof x==='string'&&/^-?\d+(?:\.\d+)?$/.test(x),'INVALID_VALUE')
  const n=Number(x);check(Number.isFinite(n),'INVALID_VALUE');return n
}
function snapshotRow(source:Source,seriesId:string,start:string,end:string,value:number|null,nativeNote:string|null):SnapshotObservation{
  day(start);day(end);return {source,seriesId,periodStart:start,periodEnd:end,value,quality:value===null?'MISSING':'PRESENT',nativeNote}
}
function uniqueSnapshot(rows:SnapshotObservation[]):SnapshotObservation[]{
  check(rows.length>0&&new Set(rows.map(r=>r.periodStart)).size===rows.length,'EMPTY_OR_DUPLICATE_PERIOD')
  return rows.sort((a,b)=>a.periodStart.localeCompare(b.periodStart))
}
export function parseBlsSnapshot(input:unknown):SnapshotObservation[]{
  const root=obj(input);check(root.status==='REQUEST_SUCCEEDED','BLS_REQUEST_FAILED')
  const series=arr(obj(root.Results).series);check(series.length===1,'SERIES_MISMATCH')
  const s=obj(series[0]);check(s.seriesID==='CUUR0000SA0','SERIES_MISMATCH')
  return uniqueSnapshot(arr(s.data).map(obj).filter(r=>r.period!=='M13').map(r=>{
    const year=str(r.year),p=str(r.period)
    check(/^\d{4}$/.test(year)&&/^M(0[1-9]|1[0-2])$/.test(p),'INVALID_PERIOD')
    const start=year+'-'+p.slice(1)+'-01',end=new Date(Date.UTC(+year,+p.slice(1),0)).toISOString().slice(0,10)
    const notes=Array.isArray(r.footnotes)?r.footnotes.map(obj).filter(n=>typeof n.code==='string').map(n=>String(n.code)).join(','):null
    return snapshotRow('BLS','CUUR0000SA0',start,end,snapshotValue(r.value,'-'),notes||null)
  }))
}
export function parseBeaRealGdpSnapshot(input:unknown):SnapshotObservation[]{
  const result=obj(obj(obj(input).BEAAPI).Results)
  return uniqueSnapshot(arr(result.Data).map(obj).filter(r=>r.TableName==='T10101'&&r.SeriesCode==='A191RL'&&r.LineNumber==='1').map(r=>{
    check(r.CL_UNIT==='Percent change, annual rate'&&r.UNIT_MULT==='0'&&r.METRIC_NAME==='Fisher Quantity Index','SERIES_MISMATCH')
    const p=str(r.TimePeriod);check(/^\d{4}Q[1-4]$/.test(p),'INVALID_PERIOD')
    const y=+p.slice(0,4),q=+p.slice(5),start=new Date(Date.UTC(y,(q-1)*3,1)).toISOString().slice(0,10)
    const end=new Date(Date.UTC(y,q*3,0)).toISOString().slice(0,10)
    return snapshotRow('BEA','T10101:A191RL',start,end,snapshotValue(r.DataValue,'(NA)'),null)
  }))
}
export const EVDS3_SERIES_ENDPOINT='https://evds3.tcmb.gov.tr/igmevdsms-dis/series='
export function parseEvdsUsdSellSnapshot(input:unknown):SnapshotObservation[]{
  const root=obj(input),items=arr(root.items)
  check(root.totalCount===items.length,'INCOMPLETE_RESPONSE')
  const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Istanbul',year:'numeric',month:'2-digit',day:'2-digit'})
  return uniqueSnapshot(items.map(obj).map(r=>{
    const native=str(r.Tarih);check(/^\d{2}-\d{2}-\d{4}$/.test(native),'INVALID_PERIOD')
    const d=native.split('-').reverse().join('-');day(d)
    const raw=str(obj(r.UNIXTIME).$numberLong);check(/^\d+$/.test(raw),'INVALID_TIME')
    const n=Number(raw);check(Number.isSafeInteger(n)&&Number.isFinite(new Date(n*1000).getTime()),'INVALID_TIME')
    const parts=fmt.formatToParts(new Date(n*1000)),field=(t:string)=>parts.find(p=>p.type===t)?.value
    check([field('year'),field('month'),field('day')].join('-')===d,'NATIVE_DATE_MISMATCH')
    return snapshotRow('EVDS','TP.DK.USD.S.YTL',d,d,snapshotValue(r.TP_DK_USD_S_YTL,null),null)
  }))
}
