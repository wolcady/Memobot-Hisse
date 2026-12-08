import assert from 'node:assert/strict'
import test from 'node:test'
import type { UsOptionContract, UsScanReport } from '../../shared/us-market.ts'
import { parseOptionGreeks,evaluateOptionGreeks } from './option-greeks.ts'
import { alpacaPaperClient } from './alpaca.ts'
import { auditOptionChain,collectOptionChain } from './option-chain.ts'
import { directionFixture,marketFixture,fixtureNow,fixtureEnd } from './option-test-fixtures.ts'
import { optionDirection,selectOption } from './options-strategy.ts'
const now=fixtureNow,at=new Date(now).toISOString()
const raw={delta:0.48,gamma:0.04,theta:-0.05,vega:0.1,rho:0.03}
const call:UsOptionContract={symbol:'ACME251219C00100000',side:'CALL',expiration:'2025-12-19',strike:100,bid:2,ask:2.1,delta:0.48,impliedVolatility:0.3,quoteAt:'2025-11-24T15:31:59Z',greeks:parseOptionGreeks(raw,now)}
const put:UsOptionContract={...call,symbol:'ACME251219P00100000',side:'PUT',delta:-0.48,greeks:parseOptionGreeks({...raw,delta:-0.48,rho:-0.03},now)}
test('all five provider Greeks are retained, missing is null and calculation time is unknown',()=>{
 const result=parseOptionGreeks(raw,now)
 assert.equal(result.calculatedAt,null)
 assert.equal(result.receivedAt,at)
 assert.deepEqual([result.delta,result.gamma,result.theta,result.vega,result.rho],[0.48,0.04,-0.05,0.1,0.03])
 assert.equal(parseOptionGreeks({delta:'0.48',gamma:NaN},now).delta,null)
 assert.equal(parseOptionGreeks(undefined,now).theta,null)
})
test('CALL and PUT have symmetric local price sensitivity without contract multiplier',()=>{
 for(const contract of [call,put]){
  const result=evaluateOptionGreeks(contract,100,'opra',now)
  assert.ok(result.evidence)
  assert.equal(result.evidence.deltaChange,0.04)
  assert.ok(Math.abs(result.evidence.favorablePremiumChange-0.5)<1e-10)
  assert.ok(Math.abs(result.evidence.adversePremiumChange+0.46)<1e-10)
  assert.equal(result.evidence.thetaSign,'NEGATIVE')
 }
 const positiveTheta={...put,greeks:{...put.greeks!,theta:0.01}}
 assert.equal(evaluateOptionGreeks(positiveTheta,100,'opra',now).evidence?.thetaSign,'POSITIVE')
})
test('missing, contradictory, negative convexity and stale receipts are rejected',()=>{
 assert.equal(evaluateOptionGreeks({...call,greeks:undefined},100,'opra',now).reason,'GREEKS_MISSING')
 assert.equal(evaluateOptionGreeks({...call,greeks:{...call.greeks!,rho:null}},100,'opra',now).reason,'GREEKS_MISSING')
 for(const patch of [{gamma:-1},{vega:-1},{rho:-0.1},{delta:-0.48},{theta:Infinity}]){
  assert.equal(evaluateOptionGreeks({...call,greeks:{...call.greeks!,...patch}},100,'opra',now).reason,'GREEKS_INVALID')
 }
 assert.equal(evaluateOptionGreeks(call,100,'opra',now+91000).reason,'GREEKS_STALE')
 assert.equal(evaluateOptionGreeks({...call,greeks:{...call.greeks!,receivedAt:new Date(now+1).toISOString()}},100,'opra',now).reason,'GREEKS_STALE')
 assert.ok(evaluateOptionGreeks(call,100,'indicative',now+91000).evidence)
})
test('Alpaca adapter exposes all five Greeks from actual chain response schema',async t=>{
 t.mock.method(Date,'now',()=>now)
 const request=(async()=>new Response(JSON.stringify({snapshots:{[call.symbol]:{latestQuote:{bp:2,ap:2.1,t:call.quoteAt},greeks:raw}}}),{status:200})) as typeof fetch
 const client=alpacaPaperClient({key:'test',secret:'test'},request)
 const chain=await client.optionWindow('ACME','CALL','opra',83,117,'2025-12-08','2026-01-08')
 assert.equal(chain.truncated,false)
 assert.deepEqual(chain.contracts[0].greeks,call.greeks)
})
test('duplicate rows differing only in receipt timestamp remain identical',async()=>{
 let n=0
 const chain=await collectOptionChain('ACME',{from:'2025-12-19',through:'2025-12-19'},'opra',async()=>{
  n++
  return {snapshots:{[call.symbol]:{...call,greeks:{...call.greeks!,receivedAt:new Date(now+n).toISOString()}}},next_page_token:n===1?'next':null}
 },(_symbol,value)=>value as UsOptionContract,()=>now)
 assert.equal(chain.truncated,false)
 assert.equal(chain.fetchEvidence.duplicateCount,1)
})
test('chain audit gates all Greeks and selected option retains provenance with gamma penalty',()=>{
 const high:UsOptionContract={...call,symbol:'ACME251219C00101000',strike:101,greeks:{...call.greeks!,gamma:0.5}}
 const missing:UsOptionContract={...call,symbol:'ACME251219C00102000',strike:102,greeks:undefined}
 const contracts=[high,missing,call]
 const settings={automatic:true,feed:'opra' as const,minDays:14,maxDays:45,maxSpreadPercent:15,stopPercent:30,targetPercent:60}
 const result=auditOptionChain({underlying:'ACME',side:'CALL',feed:'opra',from:'2025-12-08',through:'2026-01-08',low:83,high:117,
 contracts,fetchEvidence:{pages:1,partitions:1,rawCount:3,uniqueCount:3,excludedRoot:0,invalidIdentity:0,outOfScope:0,duplicateCount:0,conflicts:0,complete:true},
 truncated:false,settings,signalAt:fixtureEnd,now,underlyingPrice:100})
 assert.equal(result.audit.eligible,2)
 assert.deepEqual(result.audit.greekCoverage,{evaluated:3,passed:2,missing:1,invalid:0,stale:0})
 assert.equal(result.audit.rejected.GREEKS_MISSING,1)
 assert.equal(result.greekProfiles.get(high.symbol)?.gammaRisk,'HIGH')
 const row=directionFixture('ACME','CALL')
 const report:UsScanReport=marketFixture({id:'greeks',at,publishedAt:at,marketBarEnd:fixtureEnd,policyVersion:'p1',eligible:1,
  settings:{automatic:true,feed:'iex',strategies:[],maxSymbols:24},results:[row]})
 const choice=optionDirection(row,report,now).choice
 assert.ok(choice)
 const selected=selectOption(result.contracts,row,choice,report,settings,[],now,result.greekProfiles)
 assert.equal(selected?.contract.symbol,call.symbol)
 assert.equal(selected?.greeksEvidence?.version,'option-greeks-v1')
 assert.equal(selectOption([missing],row,choice,report,settings,[],now,result.greekProfiles),null)
})
