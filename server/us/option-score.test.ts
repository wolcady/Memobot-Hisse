import assert from 'node:assert/strict'
import test from 'node:test'
import type { UsOptionContract,UsOptionEventGate,UsOptionLiquidityEvidence,UsOptionVolatilityEvidence,UsScanReport } from '../../shared/us-market.ts'
import { evaluateOptionScore,summarizeOptionScores,optionScoreWeights } from './option-score.ts'
import { parseOptionGreeks,evaluateOptionGreeks } from './option-greeks.ts'
import { optionDirection,selectOption } from './options-strategy.ts'
import { directionFixture,marketFixture,fixtureNow,fixtureEnd } from './option-test-fixtures.ts'
const now=fixtureNow,at=new Date(now).toISOString()
const settings={automatic:true,feed:'opra' as const,minDays:14,maxDays:45,maxSpreadPercent:15,stopPercent:30,targetPercent:90}
function setup(side:'CALL'|'PUT'='CALL'){
 const row=directionFixture('ACME',side)
 const report:UsScanReport=marketFixture({id:'score',at,publishedAt:at,marketBarEnd:fixtureEnd,policyVersion:'p1',eligible:1,
  settings:{automatic:true,feed:'iex',strategies:[],maxSymbols:24},results:[row]},side==='CALL'?1:-1)
 const choice=optionDirection(row,report,now).choice!
 assert.ok(choice)
 const delta=side==='CALL'?0.5:-0.5
 const contract:UsOptionContract={symbol:'ACME251219'+(side==='CALL'?'C':'P')+'00100000',side,expiration:'2025-12-19',strike:100,bid:2,ask:2.05,delta,impliedVolatility:0.2,quoteAt:'2025-11-24T15:31:59Z',greeks:parseOptionGreeks({delta,gamma:0.03,theta:-0.03,vega:0.1,rho:side==='CALL'?0.02:-0.02},now)}
 const greeks=evaluateOptionGreeks(contract,100,'opra',now).evidence!
 const event:UsOptionEventGate={version:'option-events-v1',symbol:'ACME',evaluatedAt:at,status:'PASS',sec:'CURRENT',news:'CURRENT',calendar:'CURRENT',reasons:[],events:[]}
 const volatility:UsOptionVolatilityEvidence={version:'option-volatility-v1',contractIv:0.2,context:{version:'option-volatility-v1',atm30:0.2,historyDays:220,historySpanDays:350,historyStatus:'READY',ivRank:20,ivPercentile:20,hv20:0.2,hv60:0.2},ivHv20:1,crushRisk:'NOT_ELEVATED',stress:[],selectionPenalty:0}
 const liquidity:UsOptionLiquidityEvidence={version:'option-liquidity-v1',observedAt:at,volumeDay:'2025-11-21',previousSessionVolume:1000,openInterest:2000,openInterestDate:'2025-11-21',bidSize:10,askSize:10,multiplier:100,deliverableShares:100,premiumCostUsd:205,spreadCostUsd:5,spreadPercent:2.47,dte:25,moneynessPercent:0,liquidityScore:90,selectionPenalty:0,indicative:false}
 const input={symbol:'ACME',contract,direction:choice.evidence,event,market:report.optionMarket,greeks,volatility,liquidity,chainComplete:true,settings,now}
 return {input,row,report,choice,contract,greeks,volatility,liquidity}
}
test('six bounded components sum to 100 maximum; strong CALL and PUT use symmetric rules',()=>{
 assert.equal(Object.values(optionScoreWeights).reduce((a,b)=>a+b,0),100)
 const a=evaluateOptionScore(setup().input),b=evaluateOptionScore(setup('PUT').input)
 assert.equal(a.status,'QUALIFIED');assert.equal(b.status,'QUALIFIED')
 // Mirrored prices have slightly different percentage-return denominators.
 assert.ok(Math.abs(a.total!-b.total!)<=0.1)
 assert.ok(a.total!>=70&&a.total!<=100)
 for(const key of Object.keys(optionScoreWeights) as (keyof typeof optionScoreWeights)[])assert.ok(a.components![key]>=0&&a.components![key]<=optionScoreWeights[key])
 assert.ok(Math.abs(a.total!-Object.values(a.components!).reduce((x,y)=>x+y,0))<0.0001)
})
test('event, market, direction and missing contract evidence veto independently of score',()=>{
 const {input}=setup()
 for(const change of [{event:undefined},{event:{...input.event,status:'BLOCKED' as const}},{chainComplete:false},{market:undefined},{greeks:undefined},{volatility:undefined},{liquidity:undefined},{direction:{...input.direction,underlyingRewardRisk:1}}]){
  const result=evaluateOptionScore({...input,...change})
  assert.equal(result.status,'VETO');assert.equal(result.total,null)
 }
})
test('cold start volatility fields receive zero points and elevated risk reduces score',()=>{
 const {input,volatility}=setup()
 const noHistory={...volatility,context:{...volatility.context,ivRank:null,ivPercentile:null,historyStatus:'INSUFFICIENT' as const}}
 const result=evaluateOptionScore({...input,volatility:noHistory})
 assert.equal(result.components?.volatility,12)
 assert.deepEqual(result.missing,['IV_RANK','IV_PERCENTILE'])
 const expensive={...volatility,ivHv20:3,context:{...volatility.context,ivRank:100,ivPercentile:100},crushRisk:'ELEVATED' as const}
 assert.equal(evaluateOptionScore({...input,volatility:expensive}).components?.volatility,0)
 const poor=evaluateOptionScore({...input,volatility:expensive,liquidity:{...input.liquidity,liquidityScore:1}})
 assert.equal(poor.status,'BELOW_THRESHOLD')
})
test('spread-adjusted planned premium reward/risk is conservative and can veto',()=>{
 const {input}=setup()
 const result=evaluateOptionScore(input)
 assert.ok(result.premiumRewardRisk!<3)
 const rejected=evaluateOptionScore({...input,settings:{...settings,targetPercent:30}})
 assert.equal(rejected.status,'VETO')
 assert.ok(rejected.reasons.includes('PREMIUM_REWARD_RISK'))
})
test('production selection requires qualified score and retains full provenance',()=>{
 const {input,row,report,choice,contract,greeks,volatility,liquidity}=setup()
 const score=evaluateOptionScore(input)
 const map=<T,>(value:T)=>new Map([[contract.symbol,value]])
 const selected=selectOption([contract],row,choice,report,settings,[],now,map(greeks),map(volatility),map(liquidity),map(score))
 assert.equal(selected?.scoreEvidence?.total,score.total)
 assert.equal(selectOption([contract],row,choice,report,settings,[],now,map(greeks),map(volatility),map(liquidity),map({...score,status:'BELOW_THRESHOLD',total:69})),null)
 assert.equal(selectOption([contract],row,choice,report,settings,[],now,map(greeks),map(volatility),map(liquidity),new Map()),null)
 const summary=summarizeOptionScores(new Map([['a',score],['b',{...score,status:'BELOW_THRESHOLD',total:60}],['c',{...score,status:'VETO',total:null}]]))
 assert.deepEqual([summary.evaluated,summary.qualified,summary.belowThreshold,summary.vetoed],[3,1,1,1])
 assert.equal(summary.best[0].symbol,'a')
})
