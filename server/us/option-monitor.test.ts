import assert from 'node:assert/strict'
import test from 'node:test'
import type { UsOptionContract,UsOptionRecommendation } from '../../shared/us-market.ts'
import { monitorOption,fetchMonitorSource,sessionQuote } from './option-monitor.ts'
import { parseOptionGreeks } from './option-greeks.ts'
import { alpacaPaperClient } from './alpaca.ts'
const now=Date.parse('2025-11-24T15:32:00Z'),at=new Date(now).toISOString()
const session={core_start:'2025-11-24T14:30:00Z',core_end:'2025-11-24T21:00:00Z'}
const symbol='ACME251219C00100000'
const contract:UsOptionContract={symbol,side:'CALL',expiration:'2025-12-19',strike:100,bid:1.5,ask:1.6,quoteAt:at,delta:0.9,impliedVolatility:0.2,greeks:parseOptionGreeks({delta:0.9,gamma:0.03,theta:-0.02,vega:0.1,rho:0.02},now)}
const record={id:'a',symbol:'ACME',contract:{...contract,impliedVolatility:0.3},status:'OPEN',entry:1,stop:0.7,target:1.6,underlyingPrice:100,optionFeed:'opra',settings:{maxSpreadPercent:15},portfolioEntry:{version:'option-portfolio-v1',quantity:2,multiplier:100,costUsd:200,openedAt:'2025-11-24T15:30:00Z'}} as unknown as UsOptionRecommendation
const stock={at,bid:101,ask:101.2}
const input={now,session,snapshot:contract,stock}
test('monitor values fresh bid, full position and raw Greeks without entry delta band',()=>{
 const m=monitorOption(record,input)
 assert.equal(m.state,'CURRENT');assert.equal(m.positionValueUsd,300);assert.equal(m.unrealizedPnlUsd,100)
 assert.equal(m.remainingPremiumRiskUsd,300);assert.equal(m.premiumReturnPercent,50)
 assert.equal(m.greeks?.delta,0.9);assert.equal(m.ivChangePoints,-10)
 assert.ok(m.alerts.includes('IV_DROP_20_PERCENT'))
 assert.equal(record.stop,0.7);assert.equal(record.target,1.6)
})
test('missing model is partial, stale/out-of-session quotes do not fabricate current valuation',()=>{
 const partial=monitorOption(record,{...input,snapshot:undefined,fallback:{at,bid:1.5,ask:1.6}})
 assert.equal(partial.state,'PARTIAL');assert.equal(partial.greeks,null);assert.equal(partial.iv,null)
 assert.equal(partial.positionValueUsd,300)
 const stale=monitorOption(record,{...input,now:now+91000})
 assert.equal(stale.state,'UNAVAILABLE');assert.equal(stale.positionValueUsd,null)
 assert.equal(monitorOption(record,{...input,session:undefined}).state,'SESSION_CLOSED')
 assert.equal(sessionQuote({at:'2025-11-24T14:00:00Z',bid:1,ask:2},session,now,86400000),undefined)
})
test('legacy sizing is unknown; duplicate observations do not extend history; extrema persist',()=>{
 const legacy=monitorOption({...record,portfolioEntry:undefined},input)
 assert.equal(legacy.positionValueUsd,null);assert.ok(legacy.alerts.includes('LEGACY_QUANTITY_UNKNOWN'))
 const m=monitorOption(record,input)
 const next=monitorOption({...record,monitoring:m},{...input,now:now+1000})
 assert.equal(next.points.length,1)
 assert.equal(next.maxObservedReturnPercent,50)
 assert.equal(monitorOption({...record,monitoring:m},{...input,closed:true}).state,'CLOSED')
})
test('source fallback is same feed, only requested missing symbols, failure does not erase valid quotes',async()=>{
 const calls:string[][]=[]
 const provider={optionSnapshots:async()=>new Map([[symbol,contract]]),optionQuotes:async(symbols:readonly string[],feed:string)=>{assert.equal(feed,'opra');calls.push([...symbols]);return new Map()}}
 const result=await fetchMonitorSource(provider,[symbol,'MISSING'],'opra',()=>now)
 assert.deepEqual(calls,[['MISSING']]);assert.equal(result.snapshots.size,1);assert.equal(result.degraded,true)
 const failed=await fetchMonitorSource({optionSnapshots:async()=>{throw Error('snapshot')},optionQuotes:async()=>new Map([[symbol,{at,bid:1,ask:2}]])},[symbol],'opra',()=>now)
 assert.equal(failed.fallback.size,1);assert.equal(failed.degraded,true)
})
test('Alpaca exact-symbol snapshot adapter preserves IV and full Greeks',async t=>{
 t.mock.method(Date,'now',()=>now)
 const seen:URL[]=[]
 const provider=alpacaPaperClient({key:'test',secret:'test'},(async(url:URL)=>{
 seen.push(url);return new Response(JSON.stringify({snapshots:{[symbol]:{latestQuote:{bp:1.5,ap:1.6,t:at},impliedVolatility:0.2,greeks:contract.greeks}}}),{status:200})
 }) as typeof fetch)
 const result=await provider.optionSnapshots([symbol],'opra')
 assert.equal(result.get(symbol)?.impliedVolatility,0.2)
 assert.equal(result.get(symbol)?.greeks?.delta,0.9)
 assert.equal(seen[0].pathname,'/v1beta1/options/snapshots')
 assert.equal(seen[0].searchParams.get('feed'),'opra')
 assert.equal(seen[0].searchParams.get('symbols'),symbol)
})
