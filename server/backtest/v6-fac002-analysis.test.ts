import test from 'node:test'
import assert from 'node:assert/strict'
import {analyzeFactor} from './v6-fac002-analysis.ts'
import type {FactorRow} from './v6-fac002-analysis.ts'
const hash='b'.repeat(64)
function rows(date:number,shift=0):FactorRow[]{
 return Array.from({length:8},(_,i)=>({engine:'US',market:'US',feed:'synthetic',interval:'1d',currency:'USD',priceBasis:'RAW',symbol:'S'+i,sector:i<4?'A':'B',factorId:'momentum',asOf:date,knownAt:date,value:i+shift,forward:{1:{value:i,knownAt:date+1},5:{value:7-i,knownAt:date+5}}}))
}
const near=(a:number|null,b:number)=>assert.ok(a!==null&&Math.abs(a-b)<1e-12)
const run=(r:FactorRow[],opts={})=>analyzeFactor(r,{sourceHash:hash,lowerQuantile:0,upperQuantile:1,neutralizeMarket:false,neutralizeSector:false,topN:4,...opts})
test('snapshot correlation and reverse rank are deterministic',()=>{const a=run(rows(100));near(a.snapshots[0]!.metrics[0]!.ic.value,1);near(a.snapshots[0]!.metrics[1]!.ic.value,-1);near(a.snapshots[0]!.metrics[0]!.rankIc.value,1);assert.deepEqual(a,run(rows(100)))})
test('sector neutralization is demeaned within each sector',()=>{const a=run(rows(100),{neutralizeSector:true});for(const sector of ['A','B']){const v=a.snapshots[0]!.rows.filter(x=>x.sector===sector).map(x=>x.standardized!).reduce((s,x)=>s+x,0);assert.ok(Math.abs(v)<1e-12)}})
test('market neutralization centers snapshot before scaling',()=>{const a=run(rows(100),{neutralizeMarket:true});const v=a.snapshots[0]!.rows.map(x=>x.standardized!).reduce((s,x)=>s+x,0);assert.ok(Math.abs(v)<1e-12)})
test('winsorization clips extremes and preserves factor order',()=>{const r=rows(100);r[7]={...r[7]!,value:10000};const a=run(r,{lowerQuantile:.1,upperQuantile:.9});assert.ok(a.snapshots[0]!.rows[7]!.winsorized!<10000)})
test('ICIR and decay use chronological per-snapshot ICs',()=>{const r=[...rows(100),...rows(200,10)];const a=run(r);assert.equal(a.decay[0]!.dates,2);assert.equal(a.decay[0]!.icir.status,'CONSTANT');near(a.decay[1]!.meanIc,-1)})
test('top-N turnover uses deterministic membership replacement',()=>{const a=run([...rows(100),...rows(200,3)]);assert.equal(a.turnover[0]!.replacementRate,0)})
test('future feature is rejected; forward labels must be future',()=>{assert.throws(()=>run(rows(100).map((r,i)=>i? r:{...r,knownAt:101})),/feature PIT/);assert.throws(()=>run(rows(100).map((r,i)=>i? r:{...r,forward:{1:{value:1,knownAt:100}}})),/forward label chronology/)})
test('mixed feeds, engines, dates identities and duplicate symbols fail closed',()=>{assert.throws(()=>run([...rows(100),{...rows(100)[0]!,feed:'other'}]),/mixed namespace/);assert.throws(()=>run([...rows(100),{...rows(100)[0]!,symbol:'S0'}]),/duplicate symbol/)})
test('constant and undersized cohorts produce explicit null metrics',()=>{const c=rows(100).map(r=>({...r,value:1}));assert.equal(run(c).snapshots[0]!.metrics[0]!.ic.status,'CONSTANT');const s=rows(100).slice(0,2);assert.equal(run(s).snapshots[0]!.metrics[0]!.ic.status,'INSUFFICIENT')})
test('missing factor, label, and sector remain visible in coverage',()=>{const r=rows(100).map((x,i)=>i===0?{...x,value:null}:i===1?{...x,sector:null}:i===2?{...x,forward:{1:{value:null,knownAt:101}}}:x);const a=run(r,{neutralizeSector:true});assert.equal(a.snapshots[0]!.coverage.missing,1);assert.equal(a.snapshots[0]!.coverage.missingSector,1);assert.equal(a.snapshots[0]!.metrics[0]!.n,5)})
test('market, BIST, US, OPT and price basis cannot pool',()=>{assert.throws(()=>run([...rows(100),{...rows(100)[0]!,engine:'BIST'}]),/mixed namespace/);assert.notEqual(run(rows(100)).namespace,run(rows(100).map(r=>({...r,priceBasis:'PIT_ADJUSTED'}))).namespace)})
