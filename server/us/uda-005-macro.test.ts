import test from 'node:test'
import assert from 'node:assert/strict'
import {MacroArchive,permitted,dataCredentialRef,parseBlsSnapshot,parseBeaRealGdpSnapshot,parseEvdsUsdSellSnapshot} from './uda-005-macro.ts'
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

test('BLS snapshot missing placeholder distinct from numeric zero and no PIT assertion',()=>{
 const fixture={status:'REQUEST_SUCCEEDED',Results:{series:[{seriesID:'CUUR0000SA0',data:[{year:'2024',period:'M01',value:'0'},{year:'2024',period:'M02',value:'-',footnotes:[{code:'X'}]},{year:'2024',period:'M13',value:'2'}]}]}}
 const rows=parseBlsSnapshot(fixture);assert.equal(rows.length,2);assert.equal(rows[0]!.value,0);assert.equal(rows[1]!.value,null);assert.equal(rows[1]!.quality,'MISSING');assert.equal(rows[1]!.nativeNote,'X');assert.equal(rows[1]!.periodEnd,'2024-02-29');assert.equal('publishedAt' in rows[1]!,false)
 assert.throws(()=>parseBlsSnapshot({...fixture,status:'REQUEST_FAILED'}),/BLS_REQUEST_FAILED/)
})
test('BEA exact real GDP identity excludes nominal series and keeps quarter labels',()=>{
 const row={TableName:'T10101',SeriesCode:'A191RL',LineNumber:'1',TimePeriod:'2024Q2',CL_UNIT:'Percent change, annual rate',UNIT_MULT:'0',METRIC_NAME:'Fisher Quantity Index',DataValue:'-1.25'}
 const resp=(data:unknown[])=>({BEAAPI:{Results:{Data:data}}})
 const rows=parseBeaRealGdpSnapshot(resp([row,{...row,SeriesCode:'A191RP',LineNumber:'27'}]));assert.equal(rows.length,1);assert.equal(rows[0]!.periodStart,'2024-04-01');assert.equal(rows[0]!.periodEnd,'2024-06-30');assert.equal(rows[0]!.value,-1.25);assert.equal('publishedAt' in rows[0]!,false)
 assert.throws(()=>parseBeaRealGdpSnapshot(resp([{...row,CL_UNIT:'Percent'}])),/SERIES_MISMATCH/)
})
test('EVDS3 local date and null preserved; inconsistent timestamp and HTML rejected',()=>{
 const row={Tarih:'06-01-2024',TP_DK_USD_S_YTL:null,UNIXTIME:{$numberLong:String(Date.parse('2024-01-05T21:00:00Z')/1000)}}
 const rows=parseEvdsUsdSellSnapshot({totalCount:1,items:[row]});assert.equal(rows[0]!.periodStart,'2024-01-06');assert.equal(rows[0]!.quality,'MISSING');assert.equal(rows[0]!.value,null)
 assert.throws(()=>parseEvdsUsdSellSnapshot({totalCount:2,items:[row]}),/INCOMPLETE_RESPONSE/)
 assert.throws(()=>parseEvdsUsdSellSnapshot({totalCount:1,items:[{...row,Tarih:'07-01-2024'}]}),/NATIVE_DATE_MISMATCH/)
 assert.throws(()=>parseEvdsUsdSellSnapshot('<html>'),/INVALID_RESPONSE/)
})
