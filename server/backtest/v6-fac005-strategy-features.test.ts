import test from 'node:test'
import assert from 'node:assert/strict'
import {conditionalPerformanceMatrix,projectStrategySignal} from './v6-fac005-strategy-features.ts'
import type {ConditionalOutcome,StrategySignal} from './v6-fac005-strategy-features.ts'
const signal=(engine:StrategySignal['engine'],strategyId:string,side:StrategySignal['side']='LONG',feed='synthetic'):StrategySignal=>({engine,market:engine,symbol:'ABC',feed,currency:engine==='BIST'?'TRY':'USD',interval:'1d',priceBasis:'RAW',strategyId,strategyVersion:'V1',signalAt:10,knownAt:10,side,strength:80,status:'OK'})
test('FAC-005 projects protected strategy IDs without rewriting them and keeps engines isolated',()=>{
 const b=projectStrategySignal(signal('BIST','S01'),10),u=projectStrategySignal(signal('US','ALPHA_V2'),10),o=projectStrategySignal(signal('OPT','OPT_TREND'),10)
 assert.equal(b.strategyId,'S01');assert.equal(u.strategyId,'ALPHA_V2');assert.equal(o.strategyId,'OPT_TREND')
 assert.notEqual(b.featureId,u.featureId);assert.notEqual(u.featureId,o.featureId);assert.equal(b.sideValue,1)
})
test('FAC-005 rejects unknown, changed, or cross-engine strategy identifiers',()=>{
 assert.throws(()=>projectStrategySignal(signal('BIST','ALPHA_V2'),10),/protected strategy ID/)
 assert.throws(()=>projectStrategySignal(signal('OPT','S01'),10),/protected strategy ID/)
})
test('FAC-005 withholds future and upstream-unknown signals as UNKNOWN',()=>{
 const future={...signal('BIST','S01'),knownAt:11}
 const unknown={...signal('US','EMA_V2'),status:'UNKNOWN' as const}
 assert.equal(projectStrategySignal(future,10).sideValue,null)
 assert.equal(projectStrategySignal(future,10).reason,'NOT_KNOWN_AT_SNAPSHOT')
 assert.equal(projectStrategySignal(unknown,10).status,'UNKNOWN')
})
test('FAC-005 conditional matrix uses only matured PIT outcomes and groups by engine/feed/strategy/horizon/regime',()=>{
 const mk=(id:string,s:StrategySignal,ret:number,feed=s.feed):ConditionalOutcome=>({id,signal:{...s,feed},horizonBars:5,regime:'HIGH_VOL',labelEnd:20,labelKnownAt:21,forwardReturnPct:ret,costPct:0.2})
 const rows=[mk('1',signal('BIST','S01'),2),mk('2',signal('BIST','S01','SHORT'),1),mk('3',signal('US','ALPHA_V2'),2),mk('4',signal('OPT','OPT_TREND'),2),mk('5',signal('BIST','S01','LONG','other-feed'),2)]
 const matrix=conditionalPerformanceMatrix(rows,21)
 assert.equal(matrix.groups.length,4)
 const bist=matrix.groups.find(x=>x.engine==='BIST'&&x.feed==='synthetic')!
 assert.equal(bist.observations,2);assert.equal(bist.wins,1);assert.equal(bist.meanGrossReturnPct,0.5);assert.ok(Math.abs(bist.meanNetReturnPct-0.3)<1e-12)
 assert.ok(matrix.groups.some(x=>x.engine==='US'));assert.ok(matrix.groups.some(x=>x.engine==='OPT'))
})
test('FAC-005 excludes unknown, immature, and flat signals and rejects lookahead chronology',()=>{
 const base=signal('US','ALPHA_V2')
 const rows:ConditionalOutcome[]=[
  {id:'unknown',signal:{...base,status:'UNKNOWN'},horizonBars:5,regime:'LOW',labelEnd:20,labelKnownAt:21,forwardReturnPct:1,costPct:0},
  {id:'future',signal:base,horizonBars:5,regime:'LOW',labelEnd:20,labelKnownAt:22,forwardReturnPct:1,costPct:0},
  {id:'flat',signal:{...base,side:'FLAT'},horizonBars:5,regime:'LOW',labelEnd:20,labelKnownAt:21,forwardReturnPct:1,costPct:0},
 ]
 const matrix=conditionalPerformanceMatrix(rows,21)
 assert.deepEqual(matrix.excluded,{unknownSignal:1,unmaturedLabel:1,flatSignal:1});assert.equal(matrix.groups.length,0)
 assert.throws(()=>conditionalPerformanceMatrix([{...rows[0]!,id:'bad',labelEnd:9}],21),/label chronology/)
})
