import assert from 'node:assert/strict'
import test from 'node:test'
import type { UsScanReport, UsVixClose } from '../../shared/us-market.ts'
import { marketFixture,directionFixture,fixtureNow,fixtureEnd } from './option-test-fixtures.ts'
import { buildOptionMarket,gateOptionMarket,validOptionVix } from './option-market.ts'
import { optionDirection } from './options-strategy.ts'
import { newOptionScan } from './option-scan.ts'
const now=fixtureNow,at=new Date(now).toISOString()
const report:UsScanReport={id:'context',at,publishedAt:at,marketBarEnd:fixtureEnd,policyVersion:'p1',eligible:1,
 settings:{automatic:true,feed:'iex',strategies:[],maxSymbols:24},results:[]}
const vix:UsVixClose={day:'2025-11-21',close:20,changePercent:0,observedAt:'2025-11-24T14:00:00Z'}
test('market context uses synchronized SPY QQQ IWM and sector participation',()=>{
 for(const trend of [-1,0,1]){
  const input=marketFixture(report,trend)
  const context=input.optionMarket!
  assert.equal(context.score,trend*100)
  assert.equal(context.state,trend===1?'RISK_ON':trend===-1?'RISK_OFF':'MIXED')
  assert.equal(context.sectorCoverage,1)
  assert.equal(context.volatility,'NORMAL')
  assert.equal(context.vix?.day,'2025-11-21')
 }
})
test('stale benchmarks, incomplete sector coverage and missing IWM fail closed',()=>{
 const input=marketFixture(report)
 const pulse=input.marketPulse!
 assert.equal(buildOptionMarket({...input,benchmarks:input.benchmarks!.map(row=>({...row,observedAt:'2025-11-24T15:15:00Z'}))},vix).state,'INSUFFICIENT')
 assert.equal(buildOptionMarket({...input,marketPulse:{...pulse,sectors:pulse.sectors.slice(0,7)}},vix).score,null)
 assert.equal(buildOptionMarket({...input,marketPulse:{...pulse,smallCapsPercent:null}},vix).state,'INSUFFICIENT')
 assert.equal(buildOptionMarket(input,null).volatility,'UNKNOWN')
 assert.equal(buildOptionMarket(input,null).score,null)
})
test('VIX is a prior daily close only and cannot be observed after publication',()=>{
 assert.ok(validOptionVix(vix,fixtureEnd,at))
 for(const invalid of [{...vix,day:'2025-11-24'},{...vix,day:'2025-11-19'},{...vix,observedAt:'2025-11-24T15:33:00Z'},{...vix,close:NaN},{...vix,day:'2025-02-30'}]){
  assert.equal(validOptionVix(invalid,fixtureEnd,at),null)
 }
})
test('CALL and PUT market vetoes are symmetric; high VIX requires alignment and extreme VIX blocks both',()=>{
 const call=directionFixture('ACME','CALL'),put=directionFixture('ACME','PUT')
 const bullish=marketFixture(report,1),bearish=marketFixture(report,-1)
 assert.equal(gateOptionMarket(bullish,call,'CALL',now).status,'PASS')
 assert.equal(gateOptionMarket(bullish,put,'PUT',now).status,'BLOCKED')
 assert.equal(gateOptionMarket(bearish,put,'PUT',now).status,'PASS')
 assert.equal(gateOptionMarket(bearish,call,'CALL',now).status,'BLOCKED')
 assert.equal(gateOptionMarket(marketFixture(report,0,32),call,'CALL',now).status,'BLOCKED')
 assert.equal(gateOptionMarket(marketFixture(report,1,32),call,'CALL',now).status,'PASS')
 assert.equal(gateOptionMarket(marketFixture(report,1,32),call,'CALL',now,true).status,'BLOCKED')
 for(const side of ['CALL','PUT'] as const)assert.equal(gateOptionMarket(marketFixture(report,0,41),call,side,now).status,'BLOCKED')
 assert.equal(gateOptionMarket(report,call,'CALL',now).status,'BLOCKED')
})
test('sector and relative weakness veto CALL and strength veto PUT; unknown mapping is explicitly neutral',()=>{
 const call=directionFixture('ACME','CALL'),put=directionFixture('ACME','PUT')
 const base=marketFixture(report)
 const sectorReport={...base,marketPulse:{...base.marketPulse!,sectors:base.marketPulse!.sectors.map(row=>row.symbol==='XLK'?{...row,changePercent:-1}:row)}}
 const row={...call,sectorContext:{proxy:'XLK',changePercent:-1,stockChangePercent:-2,relativePoints:-1}}
 assert.equal(gateOptionMarket(sectorReport,row,'CALL',now).status,'BLOCKED')
 const reverse={...base,marketPulse:{...base.marketPulse!,sectors:base.marketPulse!.sectors.map(row=>row.symbol==='XLK'?{...row,changePercent:1}:row)}}
 assert.equal(gateOptionMarket(reverse,{...put,sectorContext:{proxy:'XLK',changePercent:1,stockChangePercent:2,relativePoints:1}},'PUT',now).status,'BLOCKED')
 const unknown=gateOptionMarket(base,call,'CALL',now)
 assert.equal(unknown.status,'PASS')
 assert.equal(unknown.sectorProxy,null)
 assert.equal(unknown.sectorChange,null)
})
test('market gate is integrated into queue and blocks before option chain selection',()=>{
 const row=directionFixture('ACME','CALL'),base={...report,results:[row]}
 const blocked=marketFixture(base,-1)
 assert.equal(optionDirection(row,blocked,now).choice,undefined)
 const queue=newOptionScan(blocked,['ACME'],now)
 assert.deepEqual(queue.pending,[])
 assert.equal(queue.marketContext?.state,'RISK_OFF')
 const valid=marketFixture(base,1)
 const decision=optionDirection(row,valid,now)
 assert.equal(decision.choice?.evidence.marketGate?.status,'PASS')
 assert.deepEqual(newOptionScan(valid,['ACME'],now).pending,['ACME'])
 assert.equal(gateOptionMarket(valid,row,'CALL',Date.parse(fixtureEnd)+18*60_000+1).status,'BLOCKED')
})
