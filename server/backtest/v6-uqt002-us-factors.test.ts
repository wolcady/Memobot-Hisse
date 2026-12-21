import test from 'node:test'
import assert from 'node:assert/strict'
import {scoreUsFactors} from './v6-uqt002-us-factors.ts'
import {SecPitArchive} from '../us/uda-004-sec-pit.ts'
import type {Series} from './v6-fac001-factors.ts'
import type {Fact,FactQuery,Filing,IssuerBinding} from '../us/uda-004-sec-pit.ts'
const day=(n:number)=>new Date(Date.UTC(2026,0,1+n)).getTime()
const bars=(mult:number)=>Array.from({length:21},(_,i)=>({seq:i,at:day(i),knownAt:day(i),open:100+i*mult,high:101+i*mult,low:99+i*mult,close:100+i*mult,volume:1000}))
const series=(symbol:string,mult:number):Series=>({engine:'US',symbol,feed:'fixture',currency:'USD',interval:'1d',priceBasis:'RAW',bars:bars(mult)})
const t=(date:string,time='12:00:00')=>date+'T'+time+'Z'
const periodEnd='2025-12-31'
function issuer(cik:string,accession:string,values:{equity:number;assets:number;income:number;shares:number},amendment?:{accession:string;equity:number;assets:number;income:number;shares:number}){
 const filed='2026-02-01',acceptedAt=t(filed),availableAt=t(filed,'12:01:00'),observedAt=t(filed,'12:02:00')
 const binding:IssuerBinding={instrumentId:'id-'+cik,cik,validFrom:t('2020-01-01'),validUntil:null,observedAt:t('2020-01-01')}
 const filing:Filing={cik,accession,form:'10-K',filed,reportDate:periodEnd,acceptedAt,availableAt,observedAt,publicationEvidence:'fixture-original'}
 const fact=(concept:string,unit:string,start:string|null,value:number,acc=accession,obs=observedAt,form='10-K',factFiled=filed):Fact=>({cik,accession:acc,form,filed:factFiled,taxonomy:'us-gaap',concept,unit,start,end:periodEnd,value,observedAt:obs})
 const facts=[fact('StockholdersEquity','USD',null,values.equity),fact('Assets','USD',null,values.assets),fact('NetIncomeLoss','USD','2025-01-01',values.income),fact('EntityCommonStockSharesOutstanding','shares',null,values.shares)]
 const filings=[filing]
 if(amendment){
  const fAt=t('2027-02-01'),fObs=t('2027-02-01','12:02:00')
  filings.push({...filing,accession:amendment.accession,form:'10-K/A',filed:'2027-02-01',acceptedAt:fAt,availableAt:t('2027-02-01','12:01:00'),observedAt:fObs,publicationEvidence:'fixture-amendment'})
  facts.push(fact('StockholdersEquity','USD',null,amendment.equity,amendment.accession,fObs,'10-K/A','2027-02-01'),fact('Assets','USD',null,amendment.assets,amendment.accession,fObs,'10-K/A','2027-02-01'),fact('NetIncomeLoss','USD','2025-01-01',amendment.income,amendment.accession,fObs,'10-K/A','2027-02-01'),fact('EntityCommonStockSharesOutstanding','shares',null,amendment.shares,amendment.accession,fObs,'10-K/A','2027-02-01'))
 }
 return {binding,filings,facts}
}
function member(symbol:string,cik:string,seriesMult:number):any{
 const q=(concept:string,unit:string,start:string|null):FactQuery=>({instrumentId:'id-'+cik,taxonomy:'us-gaap',concept,unit,start,end:periodEnd,asOf:t('2027-03-01')})
 return {instrumentId:'id-'+cik,symbol,sector:'Technology',series:series(symbol,seriesMult),benchmark:series('SPY',1),legacyV5Score:70,facts:{equity:q('StockholdersEquity','USD',null),assets:q('Assets','USD',null),netIncome:q('NetIncomeLoss','USD','2025-01-01'),shares:q('EntityCommonStockSharesOutstanding','shares',null)}}
}
function run(archives:ReturnType<typeof issuer>[],date:string){
 const a=new SecPitArchive(archives.map(x=>x.binding),archives.flatMap(x=>x.filings),archives.flatMap(x=>x.facts),'SYNTHETIC')
 const ms=[member('AAA','0000000001',1),member('BBB','0000000002',2)]
 const cutoffIso=t(date,'23:00:00'),time=Date.parse(cutoffIso)
 const result=scoreUsFactors({archive:a,members:ms,asOf:time,asOfIso:cutoffIso,feed:'fixture',sourceHash:'a'.repeat(64)})
 return result.analyses.qualityEquityAssets.snapshots[0]!.rows
}
test('US factor research preserves V5 baseline and blocks activation',()=>{
 const archive=new SecPitArchive([],[],[],'SYNTHETIC')
 const members=['AAA','BBB','CCC'].map((symbol,i)=>({instrumentId:'id-'+symbol,symbol,sector:'Technology',series:series(symbol,i+1),benchmark:series('SPY',1),legacyV5Score:70+i,facts:{}}))
 const result=scoreUsFactors({archive,members,asOf:Date.parse(t('2026-03-01')),asOfIso:t('2026-03-01'),feed:'fixture',sourceHash:'a'.repeat(64)})
 assert.deepEqual(result.legacyV5Baseline,{AAA:70,BBB:71,CCC:72})
 assert.equal(result.v5BaselineRankAgreement.momentum20.status,'OK')
 assert.equal(result.v5BaselineRankAgreement.momentum20.n,3)
 assert.ok(Math.abs(result.v5BaselineRankAgreement.momentum20.spearman!-1)<1e-12)
 assert.equal(result.activation,'DISABLED')
 assert.equal(result.orders,'DISABLED')
 assert.ok(result.analyses.momentum20)
})
test('incomplete/mixed US factor cohort fails closed',()=>{
 const archive=new SecPitArchive([],[],[],'SYNTHETIC')
 const member={instrumentId:'x',symbol:'X',sector:null,series:series('X',1),benchmark:series('SPY',1),legacyV5Score:null,facts:{}}
 assert.throws(()=>scoreUsFactors({archive,members:[member],asOf:Date.parse(t('2026-03-01')),asOfIso:t('2026-03-01'),feed:'fixture',sourceHash:'b'.repeat(64)}),/INVALID_UNIVERSE/)
 assert.throws(()=>scoreUsFactors({archive,members:[member,{...member,instrumentId:'y',symbol:'Y',series:{...series('Y',1),feed:'other'}}],asOf:Date.parse(t('2026-03-01')),asOfIso:t('2026-03-01'),feed:'fixture',sourceHash:'b'.repeat(64)}),/COHORT_MISMATCH/)
 const pair=[member,{...member,instrumentId:'y',symbol:'Y'}]
 assert.throws(()=>scoreUsFactors({archive,members:pair,asOf:day(20),asOfIso:t('2026-03-01'),feed:'fixture',sourceHash:'b'.repeat(64)}),/CUTOFF_MISMATCH/)
 assert.throws(()=>scoreUsFactors({archive,members:[pair[0]!,{...pair[1]!,benchmark:series('QQQ',1)}],asOf:Date.parse(t('2026-03-01')),asOfIso:t('2026-03-01'),feed:'fixture',sourceHash:'b'.repeat(64)}),/BENCHMARK_COHORT/)
})
test('SEC ratios select a visible amendment only at its observed cutoff',()=>{
 const a=issuer('0000000001','0000000001-26-000001',{equity:100,assets:200,income:20,shares:10},{accession:'0000000001-27-000001',equity:150,assets:200,income:30,shares:10})
 const b=issuer('0000000002','0000000002-26-000001',{equity:80,assets:100,income:10,shares:8})
 const before=run([a,b],'2026-03-01')
 const after=run([a,b],'2027-03-01')
 const raw=(rows:typeof before,symbol:string)=>rows.find((r:any)=>r.symbol===symbol)?.raw
 assert.equal(raw(before,'AAA'),0.5)
 assert.equal(raw(after,'AAA'),0.75)
 assert.equal(raw(after,'BBB'),0.8)
})
test('different filing vintages cannot be combined into one fundamental ratio',()=>{
 const a=issuer('0000000001','0000000001-26-000001',{equity:100,assets:200,income:20,shares:10},{accession:'0000000001-27-000001',equity:150,assets:250,income:30,shares:10})
 const b=issuer('0000000002','0000000002-26-000001',{equity:80,assets:100,income:10,shares:8})
 const amendmentAcc='0000000001-27-000001'
 const facts=[...a.facts.filter(f=>f.accession!=='0000000001-27-000001'||f.concept==='Assets'),...b.facts]
 const filings=[...a.filings,...b.filings]
 const archive=new SecPitArchive([a.binding,b.binding],filings,facts,'SYNTHETIC')
 const members=[member('AAA','0000000001',1),member('BBB','0000000002',2)]
 const result=scoreUsFactors({archive,members,asOf:Date.parse(t('2027-03-01','23:00:00')),asOfIso:t('2027-03-01','23:00:00'),feed:'fixture',sourceHash:'c'.repeat(64)})
 const rows=result.analyses.qualityEquityAssets.snapshots[0]!.rows
 const raw=(symbol:string)=>rows.find((r:any)=>r.symbol===symbol)?.raw
 assert.equal(facts.some(f=>f.accession===amendmentAcc&&f.concept==='Assets'),true)
 assert.equal(raw('AAA'),null)
 assert.equal(raw('BBB'),0.8)
})
test('earnings drift uses only known pre-announcement surprise and aligned post-event returns',()=>{
 const archive=new SecPitArchive([],[],[],'SYNTHETIC')
 const eventBars=Array.from({length:21},(_,i)=>({at:day(i),knownAt:day(i),close:100+i}))
 const benchmarkBars=Array.from({length:21},(_,i)=>({at:day(i),knownAt:day(i),close:100+i/2}))
 const members=['AAA','BBB'].map((symbol,i)=>({instrumentId:'id-'+symbol,symbol,sector:'Technology',series:series(symbol,i+1),benchmark:series('SPY',1),legacyV5Score:null,facts:{},earnings:i===0?{announcedAt:day(0),knownAt:day(0),consensusKnownAt:day(0)-1,consensusSurprise:2,bars:eventBars,benchmarkBars}:undefined}))
 const eventCutoff=new Date(day(20)).toISOString()
 const score=(xs:typeof members)=>scoreUsFactors({archive,members:xs,asOf:day(20),asOfIso:eventCutoff,feed:'fixture',sourceHash:'d'.repeat(64)})
 const result=score(members),rows=result.analyses.earningsDrift20.snapshots[0]!.rows
 assert.ok(Math.abs(rows.find((r:any)=>r.symbol==='AAA')!.raw!-0.2)<1e-12)
 assert.equal(rows.find((r:any)=>r.symbol==='BBB')!.raw,null)
 const future=score([{...members[0]!,earnings:{...members[0]!.earnings!,announcedAt:day(21)}},members[1]!])
 assert.ok(future.analyses.earningsDrift20.snapshots[0]!.rows.every((r:any)=>r.raw===null))
})
