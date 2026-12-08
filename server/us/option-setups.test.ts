import assert from 'node:assert/strict'
import test from 'node:test'
import type { UsOptionContract, UsScanReport } from '../../shared/us-market.ts'
import { marketFixture,directionFixture,fixtureNow,fixtureEnd } from './option-test-fixtures.ts'
import { optionDirection,selectOption } from './options-strategy.ts'
import { evaluateOptionSetups } from './option-setups.ts'
import { newOptionScan } from './option-scan.ts'

const now=fixtureNow
const at=new Date(now).toISOString()
const report:UsScanReport=marketFixture({id:'options',at,publishedAt:at,marketBarEnd:fixtureEnd,policyVersion:'p1',eligible:1,
 settings:{automatic:true,feed:'iex',strategies:[],maxSymbols:24},results:[]})
const row=(side:'CALL'|'PUT')=>({...directionFixture('ACME',side),signals:[]})
test('trend, momentum and breakout families produce symmetrical independent signals without stock strategies',()=>{
 for(const side of ['CALL','PUT'] as const){
  const base=row(side)
  const evaluation=evaluateOptionSetups(base.chart!,base.regime,base.support,base.resistance)
  for(const id of ['OPT_TREND','OPT_MOMENTUM','OPT_BREAKOUT'])assert.ok(evaluation.setups.some(s=>s.id===id&&s.side===side),id)
  const result=optionDirection(base,report,now)
  assert.ok(result.choice)
  assert.equal(result.choice.side,side)
  assert.equal(result.choice.evidence.primaryStrategy,'OPT_BREAKOUT')
  assert.equal(result.choice.evidence.version,'option-setups-v1')
  assert.equal(result.choice.evidence.targetSource,'OBSERVED_LEVEL')
  assert.ok(result.choice.evidence.underlyingRewardRisk>=1.5)
  const job=newOptionScan({...report,results:[base]},['ACME'],now)
  assert.deepEqual(job.pending,['ACME'])
  assert.equal(job.directions?.ACME.primaryStrategy,'OPT_BREAKOUT')
 }
})

function custom(side:'CALL'|'PUT',values:(i:number)=>{open:number;close:number;range:number;volume:number}){
 const base=row(side),sign=side==='CALL'?1:-1
 const chart:NonNullable<UsScanReport['results'][number]['chart']>=base.chart!.map((bar,i)=>{
  const v=values(i),open=100+sign*(v.open-100),close=100+sign*(v.close-100)
  return {...bar,open,close,high:Math.max(open,close)+v.range,low:Math.min(open,close)-v.range,volume:v.volume}
 })
 return {...base,chart}
}

test('volatility compression and expansion selects its own family for CALL and PUT',()=>{
 for(const side of ['CALL','PUT'] as const){
  const base=custom(side,i=>i===21?{open:99.2,close:100,range:0.1,volume:800}:
   i>=16?{open:99.15,close:99.2,range:0.05,volume:400}:{open:98.9,close:99.1,range:0.7,volume:400})
  const result=optionDirection(base,report,now)
  assert.ok(result.choice)
  assert.equal(result.choice.side,side)
  assert.equal(result.choice.evidence.primaryStrategy,'OPT_VOLATILITY')
  assert.ok(result.choice.evidence.strategies.includes('OPT_VOLATILITY'))
 }
})

test('mean reversion is distinct, uses observed mean and works both ways in neutral regime only',()=>{
 for(const side of ['CALL','PUT'] as const){
  const base=custom(side,i=>i===21?{open:96.2,close:96.8,range:0.05,volume:600}:
   i===20?{open:99.9,close:96,range:0.05,volume:400}:{open:100,close:100+(i%2===0?0.2:-0.2),range:0.05,volume:400})
  const result=optionDirection(base,report,now)
  assert.ok(result.choice)
  assert.equal(result.choice.side,side)
  assert.equal(result.choice.evidence.primaryStrategy,'OPT_MEAN_REVERSION')
  assert.equal(result.choice.evidence.targetSource,'MEAN')
  assert.equal(optionDirection({...base,regime:side==='CALL'?'ALIM_LEHİNE':'RİSKLİ'},report,now).choice,undefined)
 }
})

test('breakout without an observed barrier labels a projected target and gates invalid data',()=>{
 const base=row('CALL')
 const projected=optionDirection({...base,resistance:99},report,now)
 assert.equal(projected.choice?.evidence.targetSource,'RISK_PROJECTION')
 assert.ok(Math.abs((projected.choice?.evidence.underlyingRewardRisk??0)-2)<1e-8)
 assert.equal(optionDirection({...base,regime:'RİSKLİ'},report,now).choice,undefined)
 assert.equal(optionDirection({...row('PUT'),regime:'ALIM_LEHİNE'},report,now).choice,undefined)
 assert.equal(optionDirection({...base,chart:base.chart!.slice(-10)},report,now).choice,undefined)
 assert.equal(optionDirection({...base,chart:base.chart!.map((b,i)=>i===21?{...b,volume:1}:b)},report,now).choice,undefined)
 assert.equal(optionDirection({...base,resistance:100.01},report,now).choice,undefined)
 assert.equal(optionDirection(base,report,Date.parse(fixtureEnd)+18*60_000+1).choice,undefined)
})

test('new independent strategy provenance is written to a virtual option recommendation',()=>{
 const base=row('CALL')
 const result=optionDirection(base,report,now)
 assert.ok(result.choice)
 const contract:UsOptionContract={symbol:'ACME251219C00100000',expiration:'2025-12-19',side:'CALL',strike:100,bid:2,ask:2.1,delta:0.48,quoteAt:'2025-11-24T15:31:59Z'}
 const item=selectOption([contract],base,result.choice,report,{automatic:true,feed:'opra',minDays:14,maxDays:45,maxSpreadPercent:15,stopPercent:30,targetPercent:60},[],now)
 assert.equal(item?.strategy,'OPT_BREAKOUT')
 assert.equal(item?.strategyVersion,'option-setups-v1/OPT_BREAKOUT')
 assert.equal(item?.directionEvidence?.primaryStrategy,'OPT_BREAKOUT')
 assert.equal(item?.cohortSample,0)
})
