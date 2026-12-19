import test from 'node:test'
import assert from 'node:assert/strict'
import { SecPitArchive, normalizeCik, parseCompanyFacts, parseSubmissions } from './uda-004-sec-pit.ts'
import type { IssuerBinding, Filing, Fact, FactQuery } from './uda-004-sec-pit.ts'
const cik='0000000123', a='0000000123-25-000001', b='0000000123-26-000002'
const ts=(d:string,t='12:00:00')=>d+'T'+t+'Z'
const binding:IssuerBinding={instrumentId:'stable-1',cik,validFrom:ts('2020-01-01'),validUntil:null,observedAt:ts('2020-01-01')}
const first:Filing={cik,accession:a,form:'10-K',filed:'2025-02-01',reportDate:'2024-12-31',
 acceptedAt:ts('2025-02-01'),availableAt:ts('2025-02-01','12:01:00'),observedAt:ts('2025-02-01','12:02:00'),publicationEvidence:'synthetic-original'}
const later:Filing={...first,accession:b,form:'10-K/A',filed:'2026-02-01',acceptedAt:ts('2026-02-01'),
 availableAt:ts('2026-02-01','12:01:00'),observedAt:ts('2026-02-01','12:02:00'),publicationEvidence:'synthetic-amendment'}
const fact:Fact={cik,accession:a,form:first.form,filed:first.filed,taxonomy:'us-gaap',concept:'Revenue',unit:'USD',start:'2024-01-01',end:'2024-12-31',value:100,observedAt:ts('2025-02-01','12:03:00')}
const revised:Fact={...fact,accession:b,form:later.form,filed:later.filed,value:90,observedAt:ts('2026-02-01','12:03:00')}
const query:FactQuery={instrumentId:'stable-1',taxonomy:'us-gaap',concept:'Revenue',unit:'USD',start:fact.start,end:fact.end,asOf:ts('2026-03-01')}
const archive=(fs:Fact[]=[fact,revised],fl:Filing[]=[first,later],bs:IssuerBinding[]=[binding])=>new SecPitArchive(bs,fl,fs,'SYNTHETIC')
const value=(x:ReturnType<SecPitArchive['select']>)=>x.status==='READY'?x.fact.value:null
test('original is preserved and known amendment selected only after observation',()=>{
 const ar=archive()
 assert.equal(value(ar.select({...query,asOf:ts('2025-03-01')})),100)
 assert.equal(value(ar.select({...query,asOf:ts('2026-02-01','12:02:59')})),100)
 assert.equal(value(ar.select(query)),90)
 assert.equal(ar.snapshot().facts.length,2)
})
test('acceptance and publication do not imply first observation',()=>{
 for(const t of ['12:00:00','12:01:00','12:02:00','12:02:59'])
  assert.equal(archive().select({...query,asOf:ts('2025-02-01',t)}).status,'UNKNOWN')
 assert.equal(value(archive().select({...query,asOf:fact.observedAt})),100)
})
test('current snapshot cannot be backdated',()=>{
 const ar=archive([{...fact,observedAt:ts('2026-03-01')}],[first])
 assert.equal(ar.select({...query,asOf:ts('2025-03-01')}).status,'UNKNOWN')
})
test('issuer identity must be known, effective and unique',()=>{
 for(const bs of [[{...binding,observedAt:ts('2027-01-01')}],[{...binding,validUntil:ts('2025-03-01')}],[binding,{...binding,cik:'0000000124'}]])
  assert.deepEqual(archive([fact],[first],bs).select(query),{status:'UNKNOWN',reason:'IDENTITY'})
})
test('exact taxonomy, concept, unit and duration; no implicit currency conversion',()=>{
 const ar=archive([fact],[first])
 for(const q of [{...query,taxonomy:'ifrs-full' as const},{...query,unit:'EUR'},{...query,concept:'Assets'},{...query,start:null}])
  assert.equal(ar.select(q).status,'UNKNOWN')
})
test('zero is not missing and later comparative period may restate',()=>{
 const comp={...later,form:'10-K',reportDate:'2025-12-31'}
 assert.equal(value(archive([fact,{...revised,form:'10-K',value:0}],[first,comp]).select(query)),0)
})
test('unlinked, contradictory filing and conflicting same accession fail closed',()=>{
 assert.equal(archive([fact,revised],[first]).select(query).status,'UNKNOWN')
 assert.equal(archive([fact,{...fact,value:101}],[first]).select(query).status,'UNKNOWN')
 assert.equal(archive([fact],[first,{...first,reportDate:'2024-12-30'}]).select(query).status,'UNKNOWN')
})
test('same acceptance timestamp different accession is ambiguous',()=>{
 const f={...first,accession:b}; const x={...fact,accession:b}
 assert.equal(archive([fact,x],[first,f]).select(query).status,'UNKNOWN')
})
test('bad chronology, invalid dates, timezone ambiguity and nonfinite values are rejected',()=>{
 assert.throws(()=>archive([fact],[{...first,availableAt:ts('2025-01-01')}]),/PUBLICATION_ORDER/)
 assert.throws(()=>archive([{...fact,end:'2024-02-30'}],[first]),/INVALID_TIME/)
 assert.throws(()=>archive([{...fact,value:NaN}],[first]),/INVALID_VALUE/)
 assert.throws(()=>archive([fact],[{...first,acceptedAt:'2025-02-01T12:00:00'}]),/UTC_REQUIRED/)
})
test('archive copies inputs and outputs; JSON roundtrip retains history',()=>{
 const mutable={...fact};const ar=archive([mutable,revised]);mutable.value=999
 const snap=ar.snapshot();snap.facts[0]!.value=999
 assert.equal(value(ar.select({...query,asOf:ts('2025-03-01')})),100)
 const v=JSON.parse(JSON.stringify(ar.snapshot()))
 assert.equal(value(new SecPitArchive(v.bindings,v.filings,v.facts,v.mode).select(query)),90)
})
test('companyfacts parser keeps exact accession, units, dates and snapshot observation',()=>{
 const input={cik:123,facts:{'us-gaap':{Revenue:{units:{USD:[{accn:a,form:'10-K',filed:first.filed,start:fact.start,end:fact.end,val:100}]}}}}}
 assert.equal(normalizeCik(123),cik)
 assert.deepEqual(parseCompanyFacts(input,cik,fact.observedAt),[fact])
 assert.throws(()=>parseCompanyFacts(input,'0000000124',fact.observedAt),/CIK_MISMATCH/)
})
test('submissions joins exact accession and requires separate publication evidence',()=>{
 const input={cik,filings:{recent:{accessionNumber:[a],form:[first.form],filingDate:[first.filed],reportDate:[first.reportDate],acceptanceDateTime:[first.acceptedAt]}}}
 assert.deepEqual(parseSubmissions(input,cik,first.observedAt,{}),[])
 assert.deepEqual(parseSubmissions(input,cik,first.observedAt,{[a]:{availableAt:first.availableAt,evidence:first.publicationEvidence}}),[first])
 assert.throws(()=>parseSubmissions({...input,filings:{recent:{...input.filings.recent,form:[]}}},cik,first.observedAt,{}),/COLUMN_LENGTH/)
})
test('later mapping snapshot closes an old open identity and carries fixture designation',()=>{
 const closed={...binding,validUntil:ts('2025-04-01'),observedAt:ts('2025-04-01')}
 const ar=archive([fact],[first],[binding,closed])
 const original=ar.select({...query,asOf:ts('2025-03-01')})
 assert.equal(original.status,'READY')
 if(original.status==='READY') assert.equal(original.mode,'SYNTHETIC')
 assert.equal(ar.select(query).status,'UNKNOWN')
})
