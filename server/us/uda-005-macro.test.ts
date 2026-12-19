import test from 'node:test'
import assert from 'node:assert/strict'
import {MacroArchive,permitted,dataCredentialRef} from './uda-005-macro.ts'
import type {Series,Vintage,Grant} from './uda-005-macro.ts'
const ts=(d:string,t='12:00:00')=>d+'T'+t+'Z'
const series:Series={source:'BLS',seriesId:'CUUR0000SA0',frequency:'MONTHLY',unit:'INDEX',basis:'NSA',maxAgeMs:90*86400000}
const a:Vintage={source:series.source,seriesId:series.seriesId,periodStart:'2026-01-01',periodEnd:'2026-01-31',unit:series.unit,basis:series.basis,
 revision:1,vintageId:'a',previousId:null,value:100,publishedAt:ts('2026-02-12'),availableAt:ts('2026-02-12','12:01:00'),observedAt:ts('2026-02-12','12:02:00'),publicationEvidence:'synthetic-a'}
const b:Vintage={...a,revision:2,vintageId:'b',previousId:'a',value:101,publishedAt:ts('2026-03-12'),availableAt:ts('2026-03-12','12:01:00'),observedAt:ts('2026-03-12','12:02:00'),publicationEvidence:'synthetic-b'}
const cutoff=ts('2026-03-20')
const archive=(rows:Vintage[]=[a,b],mode:'SYNTHETIC'|'OBSERVED'='SYNTHETIC')=>new MacroArchive(series,rows,mode)
const select=(x:MacroArchive,t=cutoff,g:Grant[]=[],purpose:'RETAIN'|'TRAIN'='RETAIN')=>x.select(a.periodStart,a.periodEnd,t,g,purpose)
const value=(x:ReturnType<MacroArchive['select']>)=>x.status==='READY'?x.vintage.value:null
const grant:Grant={source:'BLS',seriesId:series.seriesId,operation:'RETAIN',verdict:'ALLOW',evidence:'synthetic-rights',checkedAt:ts('2026-01-01'),expiresAt:ts('2027-01-01')}
test('as-of selects prior vintage until later observed',()=>{
 assert.equal(value(select(archive(),ts('2026-03-12','12:01:59'))),100)
 assert.equal(value(select(archive())),101)
 assert.equal(archive().snapshot().rows.length,2)
})
test('publication and availability do not substitute for observation',()=>{
 assert.equal(select(archive(),a.availableAt).status,'UNKNOWN')
 const r=select(archive(),a.observedAt);assert.equal(r.status,'READY')
 if(r.status==='READY'){assert.equal(r.observationLagMs,60000);assert.equal(r.mode,'SYNTHETIC')}
})
test('late downloaded history cannot be used before first observation',()=>{
 assert.equal(select(archive([{...a,observedAt:cutoff}]),ts('2026-02-20')).status,'UNKNOWN')
})
test('gaps, missing predecessor and duplicated ids veto',()=>{
 assert.deepEqual(select(archive([b])),{status:'UNKNOWN',reason:'REVISION_GAP'})
 assert.equal(select(archive([a,{...b,previousId:'wrong'}])).status,'UNKNOWN')
 assert.equal(select(archive([a,{...b,vintageId:'a'}])).status,'UNKNOWN')
})
test('conflicting duplicates veto, identical duplicates harmless',()=>{
 assert.equal(select(archive([a,{...a,value:99}])).status,'UNKNOWN')
 assert.equal(value(select(archive([a,a]))),100)
})
test('withdrawal distinct from zero',()=>{
 assert.deepEqual(select(archive([a,{...b,value:null}])),{status:'UNKNOWN',reason:'WITHDRAWN'})
 assert.equal(value(select(archive([a,{...b,value:0}]))),0)
})
test('unknown periods and stale data do not silently fill',()=>{
 assert.equal(archive().select('2026-02-01','2026-02-28',cutoff,[]).status,'UNKNOWN')
 assert.deepEqual(select(archive(),ts('2026-07-01')),{status:'UNKNOWN',reason:'STALE'})
})
test('exact series, units, adjustment and period are enforced',()=>{
 for(const x of [{...a,unit:'USD'},{...a,basis:'SA'},{...a,seriesId:'OTHER'}])assert.throws(()=>archive([x]),/SERIES_MISMATCH/)
 assert.throws(()=>archive([{...a,periodEnd:'2026-01-30'}]),/INVALID_PERIOD/)
})
test('invalid clock, missing evidence or chronology fail closed',()=>{
 assert.throws(()=>archive([{...a,publishedAt:'2026-02-12T12:00:00'}]),/UTC_REQUIRED/)
 assert.throws(()=>archive([{...a,publicationEvidence:''}]),/INVALID_PUBLICATION/)
 assert.throws(()=>archive([{...a,observedAt:ts('2026-02-01')}]),/INVALID_PUBLICATION/)
})
test('operation-specific grants, expiry, later deny and blocked FRED',()=>{
 assert.equal(permitted('BLS',series.seriesId,'ACQUIRE',[grant],cutoff),false)
 assert.equal(permitted('BLS',series.seriesId,'RETAIN',[grant],cutoff),true)
 assert.equal(permitted('BLS',series.seriesId,'RETAIN',[grant],ts('2027-01-01')),false)
 assert.equal(permitted('BLS',series.seriesId,'RETAIN',[grant,{...grant,verdict:'DENY',checkedAt:ts('2026-03-01')}],cutoff),false)
 assert.equal(permitted('FRED','CPI','ACQUIRE',[],cutoff),false)
})
test('observed retention and training separate from synthetic fixtures',()=>{
 assert.deepEqual(select(archive([a,b],'OBSERVED')),{status:'UNKNOWN',reason:'RIGHTS'})
 assert.equal(value(select(archive([a,b],'OBSERVED'),cutoff,[grant])),101)
 assert.equal(select(archive([a,b],'OBSERVED'),cutoff,[grant],'TRAIN').status,'UNKNOWN')
 assert.equal(value(select(archive([a,b],'OBSERVED'),cutoff,[grant,{...grant,operation:'TRAIN'}],'TRAIN')),101)
})
test('data and paper/broker key references never mix',()=>{
 assert.equal(dataCredentialRef('BLS',null),true)
 assert.equal(dataCredentialRef('TREASURY',null),true)
 assert.equal(dataCredentialRef('EVDS','macro:EVDS:api-key'),true)
 assert.equal(dataCredentialRef('BEA','broker:alpaca:api-key'),false)
 assert.equal(dataCredentialRef('BEA',null),false)
})
test('daily and quarterly exact dates and FX basis remain separate',()=>{
 const daily:Series={...series,source:'EVDS',seriesId:'TP.DK.USD.S.YTL',frequency:'DAILY',unit:'TRY_PER_USD',basis:'SELL'}
 const fx:Vintage={...a,source:daily.source,seriesId:daily.seriesId,periodStart:'2026-01-31',unit:daily.unit,basis:daily.basis}
 assert.equal(new MacroArchive(daily,[fx],'SYNTHETIC').select(fx.periodStart,fx.periodEnd,cutoff,[]).status,'READY')
 assert.throws(()=>new MacroArchive(daily,[a],'SYNTHETIC'),/SERIES_MISMATCH/)
 const quarter:Series={...series,source:'BEA',seriesId:'GDP',frequency:'QUARTERLY',basis:'SAAR'}
 const gdp:Vintage={...a,source:'BEA',seriesId:'GDP',basis:'SAAR',periodStart:'2025-10-01',periodEnd:'2025-12-31'}
 assert.equal(new MacroArchive(quarter,[gdp],'SYNTHETIC').select(gdp.periodStart,gdp.periodEnd,cutoff,[]).status,'READY')
})
test('snapshot copy and roundtrip preserve immutable originals',()=>{
 const mutable={...a},ar=archive([mutable,b]);mutable.value=777
 const snap=ar.snapshot();snap.rows[0]!.value=999
 assert.equal(value(select(ar,ts('2026-02-20'))),100)
 const j=JSON.parse(JSON.stringify(ar.snapshot()))
 assert.equal(value(select(new MacroArchive(j.series,j.rows,j.mode))),101)
})
