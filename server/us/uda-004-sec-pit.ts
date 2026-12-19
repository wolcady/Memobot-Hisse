// Offline EDGAR point-in-time contract. No network or runtime activation.
export type IssuerBinding = {
  instrumentId: string; cik: string; validFrom: string; validUntil: string | null; observedAt: string
}
export type Filing = {
  cik: string; accession: string; form: string; filed: string; reportDate: string;
  acceptedAt: string; availableAt: string; observedAt: string; publicationEvidence: string
}
export type Fact = {
  cik: string; accession: string; form: string; filed: string;
  taxonomy: 'us-gaap' | 'ifrs-full'; concept: string; unit: string;
  start: string | null; end: string; value: number; observedAt: string
}
export type FactQuery = Pick<Fact, 'taxonomy' | 'concept' | 'unit' | 'start' | 'end'> & {
  instrumentId: string; asOf: string
}
export type PitResult = { status: 'READY'; fact: Fact; filing: Filing; mode: 'SYNTHETIC' | 'OBSERVED' } |
  { status: 'UNKNOWN'; reason: 'IDENTITY' | 'NO_VISIBLE_FACT' | 'CONFLICT' }
const forms = new Set(['10-K','10-K/A','10-Q','10-Q/A','20-F','20-F/A','40-F','40-F/A','6-K','6-K/A','8-K','8-K/A'])
const accessionPattern = /^\d{10}-\d{2}-\d{6}$/
function ensure(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new Error(reason)
}
function time(s: string): number {
  ensure(typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(s), 'UTC_REQUIRED')
  const n = Date.parse(s)
  ensure(Number.isFinite(n) && new Date(n).toISOString().slice(0,19) === s.slice(0,19), 'INVALID_TIME')
  return n
}
function day(s: string): string {
  ensure(typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    new Date(time(s+'T00:00:00Z')).toISOString().slice(0,10) === s, 'INVALID_DATE')
  return s
}
export function normalizeCik(cik: string | number): string {
  const s = String(cik)
  ensure(/^\d{1,10}$/.test(s) && Number(s)>0, 'INVALID_CIK')
  return s.padStart(10,'0')
}
function validateBinding(b: IssuerBinding) {
  ensure(b.instrumentId.trim() && normalizeCik(b.cik)===b.cik, 'INVALID_BINDING')
  const start=time(b.validFrom)
  time(b.observedAt)
  ensure(b.validUntil===null || time(b.validUntil)>start, 'INVALID_BINDING_INTERVAL')
}
function validateFiling(f: Filing) {
  ensure(normalizeCik(f.cik)===f.cik && accessionPattern.test(f.accession) && forms.has(f.form), 'INVALID_FILING')
  ensure(day(f.reportDate)<=day(f.filed), 'INVALID_REPORT_DATE')
  ensure(time(f.acceptedAt)<=time(f.availableAt) && time(f.availableAt)<=time(f.observedAt), 'INVALID_PUBLICATION_ORDER')
  ensure(f.publicationEvidence.trim(), 'PUBLICATION_EVIDENCE_REQUIRED')
}
function validateFact(f: Fact) {
  ensure(normalizeCik(f.cik)===f.cik && accessionPattern.test(f.accession) && forms.has(f.form), 'INVALID_FACT')
  ensure((f.taxonomy==='us-gaap'||f.taxonomy==='ifrs-full') && f.concept.trim() && f.unit.trim(), 'INVALID_FACT_KEY')
  ensure(day(f.end)<=day(f.filed) && (f.start===null || day(f.start)<=f.end), 'INVALID_FACT_PERIOD')
  ensure(Number.isFinite(f.value), 'INVALID_VALUE')
  time(f.observedAt)
}
function copy<T>(v: T): T { return structuredClone(v) }
// Join facts to immutable accession metadata, never infer availability from filed date.
export class SecPitArchive {
  readonly #mode: 'SYNTHETIC' | 'OBSERVED'
  readonly #bindings: IssuerBinding[]
  readonly #filings: Filing[]
  readonly #facts: Fact[]
  constructor(bindings: readonly IssuerBinding[], filings: readonly Filing[], facts: readonly Fact[], mode: 'SYNTHETIC' | 'OBSERVED') {
    ensure(mode==='SYNTHETIC'||mode==='OBSERVED','INVALID_MODE'); this.#mode=mode
    this.#bindings=copy([...bindings]); this.#filings=copy([...filings]); this.#facts=copy([...facts])
    this.#bindings.forEach(validateBinding); this.#filings.forEach(validateFiling); this.#facts.forEach(validateFact)
  }
  snapshot() { return copy({mode:this.#mode,bindings:this.#bindings, filings:this.#filings, facts:this.#facts}) }
  select(q: FactQuery): PitResult {
    const cutoff=time(q.asOf)
    day(q.end); if(q.start!==null) ensure(day(q.start)<=q.end,'INVALID_QUERY_PERIOD')
    // Each observation is a complete mapping snapshot for this instrument.
    const known=this.#bindings.filter(b=>b.instrumentId===q.instrumentId && time(b.observedAt)<=cutoff)
    const latest=known.reduce((max,b)=>Math.max(max,time(b.observedAt)),-Infinity)
    const ciks=new Set(known.filter(b=>time(b.observedAt)===latest && time(b.validFrom)<=cutoff &&
      (b.validUntil===null||cutoff<time(b.validUntil))).map(b=>b.cik))
    if(ciks.size!==1) return {status:'UNKNOWN',reason:'IDENTITY'}
    const cik=[...ciks][0]!
    const visible=this.#facts.filter(f=>f.cik===cik && f.taxonomy===q.taxonomy && f.concept===q.concept &&
      f.unit===q.unit && f.start===q.start && f.end===q.end && time(f.observedAt)<=cutoff)
    const candidates: {fact:Fact;filing:Filing}[]=[]
    for(const fact of visible){
      const matches=this.#filings.filter(f=>f.cik===cik && f.accession===fact.accession && time(f.observedAt)<=cutoff)
      // A visible unlinked fact is a coverage hole; not permission to fall back.
      if(!matches.length) return {status:'UNKNOWN',reason:'NO_VISIBLE_FACT'}
      const filing=matches[0]!
      if(matches.some(f=>f.form!==filing.form || f.filed!==filing.filed || f.reportDate!==filing.reportDate ||
         time(f.acceptedAt)!==time(filing.acceptedAt) || time(f.availableAt)!==time(filing.availableAt)))
        return {status:'UNKNOWN',reason:'CONFLICT'}
      if(fact.form!==filing.form || fact.filed!==filing.filed || fact.end>filing.reportDate ||
        time(fact.observedAt)<time(filing.availableAt))
        return {status:'UNKNOWN',reason:'CONFLICT'}
      candidates.push({fact,filing})
    }
    if(!candidates.length) return {status:'UNKNOWN',reason:'NO_VISIBLE_FACT'}
    // Same accession must not change silently; later filings can restate earlier periods.
    const values=new Map<string,number>()
    for(const {fact} of candidates){
      if(values.has(fact.accession)&&values.get(fact.accession)!==fact.value) return {status:'UNKNOWN',reason:'CONFLICT'}
      values.set(fact.accession,fact.value)
    }
    candidates.sort((a,b)=>time(b.filing.acceptedAt)-time(a.filing.acceptedAt))
    const best=candidates[0]!
    if(candidates.some(c=>time(c.filing.acceptedAt)===time(best.filing.acceptedAt) &&
      c.fact.accession!==best.fact.accession)) return {status:'UNKNOWN',reason:'CONFLICT'}
    return copy({status:'READY',mode:this.#mode,...best})
  }
}
// SEC companyfacts rows carry filed date, not intraday publication time.
// Keep observedAt from the actual snapshot, not from the historical filing date.
export function parseCompanyFacts(input: unknown, expectedCik: string, observedAt: string): Fact[] {
  time(observedAt)
  ensure(normalizeCik(expectedCik)===expectedCik,'INVALID_CIK')
  const doc=input as {cik?:string|number;facts?:Record<string,Record<string,{units?:Record<string,unknown[]>}>>}
  ensure(doc && normalizeCik(doc.cik ?? '')===expectedCik,'CIK_MISMATCH')
  ensure(doc.facts && typeof doc.facts==='object' && !Array.isArray(doc.facts),'INVALID_FACTS')
  const out:Fact[]=[]
  for(const taxonomy of ['us-gaap','ifrs-full'] as const){
    for(const [concept,body] of Object.entries(doc.facts[taxonomy]??{})){
      ensure(body && body.units && typeof body.units==='object','INVALID_UNITS')
      for(const [unit,rows] of Object.entries(body.units)){
        ensure(Array.isArray(rows),'INVALID_ROWS')
        for(const item of rows){
          const r=item as {accn:string;form:string;filed:string;start?:string;end:string;val:number}
          ensure(r && typeof r.form==='string','INVALID_ROW')
          if(!forms.has(r.form)) continue
          const fact:Fact={cik:expectedCik,accession:r.accn,form:r.form,filed:r.filed,taxonomy,concept,unit,
            start:r.start??null,end:r.end,value:r.val,observedAt}
          validateFact(fact);out.push(fact)
        }
      }
    }
  }
  return out
}
// SEC submissions recent columnar table. Publication evidence is external;
// acceptedAt alone is deliberately insufficient. Rows without evidence are omitted.
export function parseSubmissions(input: unknown, expectedCik: string, observedAt: string,
  publication: Readonly<Record<string,{availableAt:string;evidence:string}>>): Filing[] {
  time(observedAt)
  const d=input as {cik?:string|number;filings?:{recent?:Record<string,unknown>}}
  ensure(d && normalizeCik(d.cik??'')===expectedCik,'CIK_MISMATCH')
  const recent=d.filings?.recent
  ensure(recent,'INVALID_SUBMISSIONS')
  const keys=['accessionNumber','form','filingDate','reportDate','acceptanceDateTime'] as const
  const cols=keys.map(k=>recent[k])
  ensure(cols.every(c=>Array.isArray(c)),'INVALID_SUBMISSIONS_COLUMNS')
  const arrays=cols as unknown[][]
  ensure(arrays.every(c=>c.length===arrays[0]!.length),'COLUMN_LENGTH_MISMATCH')
  const out:Filing[]=[]
  for(let i=0;i<arrays[0]!.length;i++){
    const [accession,form,filed,reportDate,acceptedAt]=arrays.map(c=>c[i])
    ensure(typeof accession==='string' && typeof form==='string','INVALID_SUBMISSION_ROW')
    if(!forms.has(form)||!Object.hasOwn(publication,accession)) continue
    const p=publication[accession]!
    ensure(typeof filed==='string' && typeof reportDate==='string' && typeof acceptedAt==='string','INVALID_SUBMISSION_ROW')
    const f:Filing={cik:expectedCik,accession,form,filed,reportDate,acceptedAt,availableAt:p.availableAt,observedAt,publicationEvidence:p.evidence}
    validateFiling(f);out.push(f)
  }
  return out
}
