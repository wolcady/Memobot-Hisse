import assert from 'node:assert/strict'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import type { UsOptionContract,UsPriceHistory,UsOptionIvSeries } from '../../shared/us-market.ts'
import { parseOptionIv,atm30Sample,optionIvSchema,storeOptionIv,optionIvHistory,ivStatistics,realizedVolatility,volatilityContext,evaluateOptionVolatility } from './option-volatility.ts'
import { parseOptionGreeks } from './option-greeks.ts'
import { alpacaPaperClient } from './alpaca.ts'
const now=Date.parse('2025-11-24T15:32:00Z'),signalAt='2025-11-24T15:30:00Z'
const g=parseOptionGreeks({delta:0.5,gamma:0.04,theta:-0.03,vega:0.1,rho:0.02},now)
const make=(expiration:string,strike:number,iv:number):UsOptionContract=>({symbol:'ACME'+expiration.slice(2).replaceAll('-','')+'C'+String(strike*1000).padStart(8,'0'),side:'CALL',expiration,strike,bid:2,ask:2.1,quoteAt:'2025-11-24T15:31:59Z',delta:0.5,greeks:g,impliedVolatility:iv})
const contracts=[make('2025-12-19',99,0.2),make('2025-12-19',101,0.4),make('2025-12-29',99,0.3),make('2025-12-29',101,0.5)]
const input={symbol:'ACME',side:'CALL' as const,feed:'opra' as const,stockFeed:'iex' as const,spot:100,now,signalAt,contracts}
test('provider IV is fractional and invalid or missing values are not fabricated',async t=>{
 assert.equal(parseOptionIv(0.337),0.337)
 for(const invalid of [null,undefined,0,-1,Infinity,'0.3',33])assert.equal(parseOptionIv(invalid),null)
 t.mock.method(Date,'now',()=>now)
 const c=contracts[0]
 const client=alpacaPaperClient({key:'test',secret:'test'},(async()=>new Response(JSON.stringify({snapshots:{[c.symbol]:{impliedVolatility:0.337,latestQuote:{bp:2,ap:2.1,t:c.quoteAt},greeks:g}}}),{status:200})) as typeof fetch)
 assert.equal((await client.optionWindow('ACME','CALL','opra',83,117,'2025-12-08','2026-01-08')).contracts[0].impliedVolatility,0.337)
})
test('ATM strike and 30-day variance interpolation requires both sides of maturity and strike',()=>{
 const sample=atm30Sample(input)
 assert.ok(sample)
 assert.ok(Math.abs(sample.iv30-Math.sqrt((0.3**2*25+0.4**2*35)/60))<1e-10)
 assert.equal(atm30Sample({...input,contracts:contracts.slice(0,2)}),null)
 assert.equal(atm30Sample({...input,contracts:contracts.filter(c=>c.strike===99)}),null)
 assert.equal(atm30Sample({...input,now:now+91000}),null)
})
test('history is immutable per day, side and feed separated, future rows excluded',()=>{
 const db=new DatabaseSync(':memory:')
 try{
 db.exec(optionIvSchema)
 const sample=atm30Sample(input)!
 const day='2025-11-21',prior={...sample,day,observedAt:'2025-11-21T15:32:00Z',iv30:0.2}
 storeOptionIv(db,prior);storeOptionIv(db,{...prior,iv30:0.9})
 storeOptionIv(db,{...prior,feed:'indicative'});storeOptionIv(db,{...prior,side:'PUT'})
 storeOptionIv(db,sample)
 assert.deepEqual(optionIvHistory(db,sample),[prior])
 }finally{db.close()}
})
test('IV Rank and Percentile remain unavailable on sparse history; mature series uses strict less-than',()=>{
 const sample={...atm30Sample(input)!,iv30:0.3}
 const rows:UsOptionIvSeries[]=Array.from({length:240},(_,i)=>{
 const day=new Date(Date.parse(sample.day)-(i+110)*86400000).toISOString().slice(0,10)
 return {...sample,day,observedAt:day+'T16:00:00Z',iv30:i%2?0.4:0.2}
 })
 assert.equal(ivStatistics(sample,rows.slice(0,10)).ivRank,null)
 const stats=ivStatistics(sample,rows)
 assert.equal(stats.historyStatus,'READY')
 assert.ok(Math.abs(stats.ivRank!-50)<1e-10)
 assert.equal(stats.ivPercentile,50)
 const flat=ivStatistics(sample,rows.map(r=>({...r,iv30:0.3})))
 assert.equal(flat.historyStatus,'FLAT');assert.equal(flat.ivRank,null);assert.equal(flat.ivPercentile,0)
})
test('HV20 and HV60 use closed split-adjusted daily log returns and reject gaps or current bars',()=>{
 const bars=Array.from({length:61},(_,i)=>({at:new Date(Date.parse('2025-11-21T05:00:00Z')-(60-i)*86400000).toISOString(),open:100,high:102,low:98,close:i%2?101:100,volume:1000}))
 const price:UsPriceHistory={symbol:'ACME',feed:'iex',observedAt:new Date(now).toISOString(),bars,missingSessions:0,high52:null,low52:null}
 assert.ok(realizedVolatility(price,20,now)!>0);assert.ok(realizedVolatility(price,60,now)!>0)
 assert.equal(realizedVolatility({...price,missingSessions:1},20,now),null)
 assert.equal(realizedVolatility({...price,bars:bars.slice(0,10)},20,now),null)
 assert.equal(realizedVolatility({...price,bars:[...bars.slice(0,-1),{...bars.at(-1)!,at:new Date(now).toISOString()}]},20,now),null)
})
test('IV crush stress is explicitly a volatility shock, not estimated premium PnL',()=>{
 const sample=atm30Sample(input)!
 const context={...volatilityContext(sample,[],null,now),hv20:0.1}
 const result=evaluateOptionVolatility(contracts[0],context)!
 assert.equal(result.crushRisk,'ELEVATED')
 assert.equal(result.ivHv20,2)
 assert.ok(Math.abs(result.stress[1].shockedIv-0.16)<1e-10)
 assert.equal(result.stress[1].dropVolPoints,4)
 assert.equal(evaluateOptionVolatility({...contracts[0],impliedVolatility:null},context),null)
 assert.equal(evaluateOptionVolatility(contracts[0],volatilityContext(null,[],null,now))?.crushRisk,'UNKNOWN')
})
