import test from 'node:test'
import assert from 'node:assert/strict'
import {buildBistFactors} from './v6-bqt002-bist-factors.ts'
import type {Filing} from '../fundamental/financial-pit.ts'

import {fixture,h,day,at,iso,asOf} from './v6-bqt002-fixture.ts'
test('BDA universe and filing, FAC factor golden values and unchanged legacy scores',()=>{
 const r=buildBistFactors(fixture());assert.equal(r.rows.length,6);assert.equal(r.universe.coverage,'COMPLETE')
 const a=r.rows[0];assert.equal(a.raw.value,1000/10/120);assert.equal(a.raw.quality,.5);assert.ok(Math.abs(a.raw.momentum!-.2)<1e-12);assert.equal(a.raw.liquidity,110500);assert.deepEqual(a.legacy,{fundamental:60,technical:70,combined:65});assert.equal(r.rows[2].raw.earningsRevision,1);assert.equal(a.raw.regimeExposure,null)
 for(const sector of ['A','B'])assert.ok(Math.abs(r.rows.filter(x=>x.sector===sector).reduce((sum,x)=>sum+x.standardized.momentum!,0))<1e-12)
 assert.equal(r.coverage.momentum.standardized,6);assert.ok(Math.abs(r.rows[1].marketAdjustedMomentum!)<1e-12)
})
test('future forecasts and bars leave the cutoff factor values unchanged; future score withheld',()=>{
 const f=fixture(),before=buildBistFactors(f)
 const m=f.members[0]
 const futureBar={...m.adjusted!.bars.at(-1)!,seq:21,at:asOf+day,knownAt:asOf+day,close:999,high:999}
 const revised={...m,adjusted:{...m.adjusted!,bars:[...m.adjusted!.bars,futureBar]},forecasts:[...m.forecasts!,{...m.forecasts![1],knownAt:asOf+day,value:{...m.forecasts![1].value,eps:999}}],baseline:{...m.baseline!,knownAt:asOf+day}}
 const after=buildBistFactors({...f,members:[revised,...f.members.slice(1)]})
 assert.deepEqual(after.rows[0].raw,before.rows[0].raw);assert.equal(after.rows[0].legacy,null)
})
test('missing member stays visible, sector unknown and adjusted series missing do not impute',()=>{
 const f=fixture(),r=buildBistFactors({...f,members:f.members.slice(0,5).map((m,i)=>i===0?{...m,adjusted:undefined,sector:undefined}:m)})
 assert.equal(r.rows.length,6);assert.equal(r.rows[5].raw.value,null);assert.equal(r.rows[0].raw.momentum,null);assert.equal(r.rows[0].standardized.value,null);assert.equal(buildBistFactors({...f,benchmark:undefined}).coverage.momentum.standardized,0)
})
test('mixed engines, duplicate instruments and non-PIT members fail closed',()=>{
 const f=fixture(),m=f.members[0]
 assert.throws(()=>buildBistFactors({...f,members:[{...m,raw:{...m.raw,engine:'US'}},...f.members.slice(1)]}),/series cohort/)
 assert.throws(()=>buildBistFactors({...f,members:[m,m]}),/duplicate/)
 assert.throws(()=>buildBistFactors({...f,members:[{...m,instrumentId:'NOT_LISTED'}]}),/non-PIT/)
})
test('latest known withdrawal vetoes old financial; future financial is not selected',()=>{
 const f=fixture(),m=f.members[0],old=m.financial!.filings[0]
 const withdrawn:Filing={...old,revision:2,disclosureId:'withdraw',disclosureUrl:'https://example.invalid/withdraw',previousDisclosureId:old.disclosureId,publishedAt:iso(22),availableAt:iso(22),observedAt:iso(22),status:'WITHDRAWN',rows:[]}
 const changed={...m,financial:{...m.financial!,filings:[old,withdrawn]}}
 assert.equal(buildBistFactors({...f,members:[changed,...f.members.slice(1)]}).rows[0].raw.value,null)
 const future={...withdrawn,publishedAt:iso(26),availableAt:iso(26),observedAt:iso(26)}
 assert.equal(buildBistFactors({...f,members:[{...changed,financial:{...changed.financial,filings:[old,future]}},...f.members.slice(1)]}).rows[0].raw.value,1000/10/120)
})
test('duplicate forecast vintages and future regime snapshot rejected',()=>{
 const f=fixture(),m=f.members[0]
 assert.throws(()=>buildBistFactors({...f,members:[{...m,forecasts:[...m.forecasts!,m.forecasts![1]]},...f.members.slice(1)]}),/duplicate forecast/)
 assert.throws(()=>buildBistFactors({...f,market:{asOf:asOf+1,horizon:20,sourceHash:h,indexBars:{bist100:[],bist30:[]},usdtry:[],cpi:[],members:[]}}),/market snapshot/)
})
test('causal FAC regime contributes directional beta only for the expected session',()=>{
 const f=fixture(),g=(id:string)=>({id,weight:.5,meanReturn:.01,meanVol:.02,varReturn:.001,cov:0,varVol:.001}),m=(id:string)=>({id,mean:.01,variance:.001})
 const market={asOf,horizon:20,sourceHash:h,indexBars:{bist100:f.benchmark!.bars,bist30:f.benchmark!.bars},usdtry:[],cpi:[],members:[],fac:{trainingCutoff:at(0),trainingHash:h,params:{gmm:[g('a'),g('b')],hmm:{states:[g('a'),g('b')],initial:[.5,.5],transition:[[.9,.1],[.1,.9]]},markov:{states:[m('a'),m('b')],initial:[.5,.5],transition:[[.9,.1],[.1,.9]]},confidence:.5,adxPeriod:5,volatilityWindow:5}}}
 const r=buildBistFactors({...f,market});assert.equal(r.regimeDirection,1);assert.equal(r.rows[0].raw.regimeExposure,r.rows[0].marketBeta)
 assert.equal(buildBistFactors({...f,market:{...market,indexBars:{...market.indexBars,bist100:market.indexBars.bist100.slice(0,-1)}}}).regimeDirection,null)
})
