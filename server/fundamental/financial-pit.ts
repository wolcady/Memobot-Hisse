/** V6 BDA-004: immutable, offline PIT financial statements; no acquisition or runtime wiring. */
export type Basis = { standard:'NOMINAL'; date:null } | { standard:'TMS29'|'IAS29'|'OTHER_RESTATED'; date:string }
export type Period = { fiscalYear:number; quarter:1|2|3|4; start:string; end:string }
export type Statement = 'BALANCE'|'INCOME'|'CASH_FLOW'
export type Row = { period:Period; kind:'CURRENT'|'COMPARATIVE'; basis:Basis; fields:Partial<Record<Statement,Record<string,number|null>>> }
export type Filing = {
  instrumentId:string; sourceId:string; mode:'OFFICIAL'|'SYNTHETIC'; seriesId:string; revision:number
  disclosureId:string; disclosureUrl:string; previousDisclosureId:string|null
  publishedAt:string; availableAt:string|null; observedAt:string
  period:Period; scope:'CONSOLIDATED'|'STANDALONE'; currency:string; unit:1|1000|1000000
  basis:Basis; taxonomy:string; status:'FILED'|'WITHDRAWN'; rows:Row[]
}
const check=(ok:unknown,code:string)=>{if(!ok)throw new Error('FIN_PIT:'+code)}
function date(s:string){check(typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s,'DATE');return s}
function stamp(s:string){check(typeof s==='string'&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s,'TIMESTAMP');return s}
const key=(s:string)=>typeof s==='string'&&/^[A-Za-z0-9_.:-]{1,120}$/.test(s)
const local=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Istanbul',year:'numeric',month:'2-digit',day:'2-digit'})
const ordinal=(p:Period)=>p.fiscalYear*4+p.quarter
function validatePeriod(p:Period){
  check(Number.isSafeInteger(p.fiscalYear)&&p.fiscalYear>=1900&&p.fiscalYear<=9999&&[1,2,3,4].includes(p.quarter)&&date(p.start)<=date(p.end),'PERIOD')
  check(Math.abs(Number(p.end.slice(0,4))-p.fiscalYear)<=1,'FISCAL_YEAR')
}
const samePeriod=(a:Period,b:Period)=>a.fiscalYear===b.fiscalYear&&a.quarter===b.quarter&&a.start===b.start&&a.end===b.end
function verifyBasis(b:Basis,end:string){
  check(b.standard==='NOMINAL'?b.date===null:['TMS29','IAS29','OTHER_RESTATED'].includes(b.standard)&&date(b.date!)===end,'BASIS')
}
const sameBasis=(a:Basis,b:Basis)=>a.standard===b.standard&&a.date===b.date
const identity=(f:Filing)=>JSON.stringify([f.instrumentId,f.sourceId,f.scope,f.period.fiscalYear,f.period.quarter,f.period.start,f.period.end])
function validate(f:Filing,mode:Filing['mode']){
  check(f.mode===mode&&[f.instrumentId,f.sourceId,f.seriesId,f.disclosureId,f.taxonomy].every(key)&&
    Number.isSafeInteger(f.revision)&&f.revision>=1&&/^[A-Z]{3}$/.test(f.currency)&&
    [1,1000,1000000].includes(f.unit)&&['CONSOLIDATED','STANDALONE'].includes(f.scope)&&['FILED','WITHDRAWN'].includes(f.status),'IDENTITY')
  const u=new URL(f.disclosureUrl)
  check(u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash&&
    (mode==='SYNTHETIC'?u.hostname==='example.invalid':
    ['kap.org.tr','www.kap.org.tr'].includes(u.hostname)&&/^\/tr\/Bildirim\/\d+$/i.test(u.pathname)&&u.pathname.split('/').at(-1)===f.disclosureId),'DISCLOSURE')
  validatePeriod(f.period);verifyBasis(f.basis,f.period.end)
  check(stamp(f.publishedAt)<=stamp(f.observedAt)&&f.period.end<=local.format(Date.parse(f.publishedAt)),'CHRONOLOGY')
  if(f.availableAt!==null) check(f.publishedAt<=stamp(f.availableAt)&&f.availableAt<=f.observedAt,'AVAILABILITY')
  check(f.revision===1?f.previousDisclosureId===null:key(f.previousDisclosureId??''),'PREDECESSOR')
  check(Array.isArray(f.rows)&&f.rows.length<=32,'ROWS')
  if(f.status==='WITHDRAWN'){check(f.rows.length===0,'WITHDRAWN_PAYLOAD');return}
  const seen=new Set<number>();let current=0
  for(const row of f.rows){
    validatePeriod(row.period)
    const isCurrent=samePeriod(row.period,f.period)
    check(row.kind===(isCurrent?'CURRENT':'COMPARATIVE')&&
      (isCurrent||ordinal(row.period)<ordinal(f.period)&&row.period.end<f.period.end)&&
      !seen.has(ordinal(row.period))&&sameBasis(row.basis,f.basis),'ROW_CONTEXT')
    seen.add(ordinal(row.period));if(isCurrent)current++
    check(row.fields&&typeof row.fields==='object'&&!Array.isArray(row.fields),'FIELDS')
    for(const [section,fields] of Object.entries(row.fields)){
      check(['BALANCE','INCOME','CASH_FLOW'].includes(section)&&fields&&typeof fields==='object'&&!Array.isArray(fields),'SECTION')
      for(const [name,value] of Object.entries(fields)){
        check(key(name)&&(value===null||typeof value==='number'&&Number.isFinite(value)&&Math.abs(value*f.unit)<=Number.MAX_SAFE_INTEGER),'AMOUNT')
      }
    }
  }
  check(current===1,'CURRENT_ROW')
}
export class FinancialPit {
  private chains:Map<string,Filing[]>
  constructor(input:readonly Filing[],mode:Filing['mode']='OFFICIAL'){
    check(['OFFICIAL','SYNTHETIC'].includes(mode),'MODE')
    const chains=new Map<string,Filing[]>(),periodIds=new Map<string,string>(),disclosures=new Set<string>()
    for(const f of structuredClone(input)){
      validate(f,mode)
      const id=identity(f), previous=periodIds.get(id)
      check(previous===undefined||previous===f.seriesId,'AMBIGUOUS_SERIES');periodIds.set(id,f.seriesId)
      const event=JSON.stringify([f.sourceId,f.disclosureId]);check(!disclosures.has(event),'DUPLICATE_DISCLOSURE');disclosures.add(event)
      const chain=chains.get(f.seriesId)??[];chain.push(f);chains.set(f.seriesId,chain)
    }
    for(const chain of chains.values()){
      chain.sort((a,b)=>a.revision-b.revision)
      check(chain[0].revision===1,'MISSING_ORIGINAL')
      for(let i=1;i<chain.length;i++){
        const a=chain[i-1],b=chain[i]
        check(b.revision===a.revision+1&&b.previousDisclosureId===a.disclosureId&&identity(b)===identity(a)&&
          b.publishedAt>=a.publishedAt&&b.observedAt>=a.observedAt&&
          (a.availableAt===null||b.availableAt===null||b.availableAt>=a.availableAt),'REVISION_CHAIN')
      }
    }
    this.chains=chains
  }
  /** Durable store adapter can persist all versions; export is detached, not a mutable cache. */
  archive(): Filing[] { return structuredClone([...this.chains.values()].flat()) }
  /** A known withdrawal or unverified availability supersedes the older filed version, never falls back silently. */
  asOf(instrumentId:string,sourceId:string,scope:Filing['scope'],period:Period,cutoff:string){
    stamp(cutoff);validatePeriod(period)
    check(key(instrumentId)&&key(sourceId)&&['CONSOLIDATED','STANDALONE'].includes(scope),'QUERY')
    const chain=[...this.chains.values()].find(c=>c[0].instrumentId===instrumentId&&c[0].sourceId===sourceId&&c[0].scope===scope&&samePeriod(c[0].period,period))
    const f=chain?.filter(r=>r.publishedAt<=cutoff&&r.observedAt<=cutoff).at(-1)
    if(!f) return {status:'UNKNOWN',filing:null} as const
    // If an earlier revision was not evidenced available at cutoff, do not certify the chain.
    if(chain!.some(r=>r.revision<=f.revision&&(r.availableAt===null||r.availableAt>cutoff))) return {status:'UNKNOWN_AVAILABILITY',filing:null} as const
    if(f.status==='WITHDRAWN')return {status:'WITHDRAWN',filing:null} as const
    return {status:'READY',filing:structuredClone(f)} as const
  }
}
/** Compare only selected rows in one known filing: comparative restatement never backdates itself. */
export function amount(f:Filing,p:Period,section:Statement,field:string){
  const row=f.rows.find(r=>samePeriod(r.period,p)),v=row?.fields[section]?.[field]
  if(v===undefined||v===null)return null
  return v*f.unit
}
/** Derive stand-alone quarterly flows only within one known filing with matching basis, fiscal start and consecutive quarters. */
export function quarterFlow(f:Filing,p:Period,section:'INCOME'|'CASH_FLOW',field:string){
  const current=f.rows.find(r=>samePeriod(r.period,p))
  if(!current||!sameBasis(current.basis,f.basis))return null
  const value=amount(f,p,section,field)
  if(value===null||p.quarter===1)return value
  const prev=f.rows.find(r=>r.period.fiscalYear===p.fiscalYear&&r.period.quarter===p.quarter-1&&r.period.start===p.start&&r.period.end<p.end&&sameBasis(r.basis,current.basis))
  if(!prev)return null
  const older=amount(f,prev.period,section,field)
  const diff=older===null?null:value-older
  return diff!==null&&Math.abs(diff)<=Number.MAX_SAFE_INTEGER?diff:null
}
