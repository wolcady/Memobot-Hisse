import test from 'node:test'
import assert from 'node:assert/strict'
import {simulateFill,thetaScenario,type Policy,type Order,type Quote} from './v6-val003-fill.ts'
const policy=(over:Partial<Policy>={}):Policy=>({market:'BIST',quoteCurrency:'TRY',baseCurrency:'TRY',lot:5,tickMinor:5,multiplier:1,minFeedDelayMs:100,maxQuoteAgeMs:200,maxFxAgeMs:300,latencyMs:50,participationBps:5000,slippageBps:25,commissionBps:10,minCommissionMinor:5,exchangeFeeBps:5,commissionTaxBps:500,notionalTaxBps:2,sessions:[{open:1000,close:5000}],...over})
const order=(over:Partial<Order>={}):Order=>({side:'BUY',quantity:20,signalKnownAt:1000,expiresAt:4000,limitMinor:null,cashBaseMinor:100000,position:0,...over})
const quote=(over:Partial<Quote>={}):Quote=>({id:'q1',observedAt:1100,availableAt:1200,bidMinor:990,askMinor:1000,bidSize:100,askSize:100,fx:{observedAt:1100,knownAt:1100,basePerQuotePpm:1000000},...over})
const zero={commissionBps:0,minCommissionMinor:0,exchangeFeeBps:0,commissionTaxBps:0,notionalTaxBps:0}
test('BIST spread, adverse tick slippage, explicit commission and fee/tax golden calculation',()=>{
  const r=simulateFill(policy(),order(),[quote()],1500),f=r.fills[0]!
  assert.equal(r.status,'FILLED');assert.equal(f.fillMinor,1005)
  assert.equal(f.notionalQuoteMinor,20100);assert.equal(f.commissionQuoteMinor,21)
  assert.equal(f.exchangeFeeQuoteMinor,11);assert.equal(f.commissionTaxQuoteMinor,2);assert.equal(f.notionalTaxQuoteMinor,5)
  assert.equal(f.totalFeesQuoteMinor,39);assert.equal(f.slippageQuoteMinor,100);assert.equal(f.halfSpreadTwiceQuoteMinor,200)
  assert.equal(r.cashBaseMinor,79861);assert.equal(r.position,20)
})
test('BIST delay, latency, stale quote and expiry only use executable PIT opportunities',()=>{
  const p=policy(),o=order()
  assert.throws(()=>simulateFill(p,o,[quote({availableAt:1150})],2000),/PIT/)
  const a=quote({id:'early',observedAt:1020,availableAt:1120,fx:{observedAt:1020,knownAt:1020,basePerQuotePpm:1000000}})
  const z=quote({id:'stale',observedAt:1200,availableAt:1450})
  const valid=quote({id:'later',observedAt:1500,availableAt:1600,fx:{observedAt:1500,knownAt:1500,basePerQuotePpm:1000000}})
  const r=simulateFill(p,o,[a,z,valid],1599)
  assert.equal(r.filled,0);assert.deepEqual(r.excluded.map(x=>x.reason),['LATENCY_OR_EXPIRY','STALE_QUOTE'])
  assert.equal(simulateFill(p,o,[a,z,valid],1600).filled,20)
  assert.equal(simulateFill(p,order({expiresAt:1600}),[valid],1600).status,'EXPIRED')
})
test('participation, lot, remaining quantity and cash carry across partial fills',()=>{
  const p=policy({...zero,slippageBps:0}),o=order({quantity:25})
  const a=quote({askSize:23}),z=quote({id:'q2',observedAt:1300,availableAt:1400,askSize:30,fx:{observedAt:1300,knownAt:1300,basePerQuotePpm:1000000}})
  const partial=simulateFill(p,o,[a,z],1300)
  assert.equal(partial.status,'PARTIAL');assert.equal(partial.filled,10);assert.equal(partial.remaining,15)
  const full=simulateFill(p,o,[a,z],1500)
  assert.deepEqual(full.fills.map(f=>f.quantity),[10,15]);assert.equal(full.cashBaseMinor,75000);assert.equal(full.position,25)
})
test('buy budget reduced by full costs, insufficient lot remains unfilled',()=>{
  const p=policy(),o=order({cashBaseMinor:10060})
  const r=simulateFill(p,o,[quote()],1500)
  assert.equal(r.filled,5);assert.ok(r.cashBaseMinor>=0);assert.equal(r.remaining,15)
  assert.equal(simulateFill(p,order({cashBaseMinor:1}),[quote()],1500).filled,0)
})
test('limit, crossed or off-tick quote, invalid lot and duplicate manifest veto',()=>{
  assert.equal(simulateFill(policy(),order({limitMinor:1000}),[quote()],1500).filled,0)
  assert.throws(()=>simulateFill(policy(),order({quantity:7}),[quote()],1500),/bounds/)
  assert.throws(()=>simulateFill(policy(),order(),[quote({bidMinor:1005})],1500),/PIT/)
  assert.throws(()=>simulateFill(policy(),order(),[quote({askMinor:1001})],1500),/PIT/)
  assert.throws(()=>simulateFill(policy(),order(),[quote(),quote()],1500),/duplicate/)
})
const us=(over:Partial<Policy>={}):Policy=>policy({market:'US',quoteCurrency:'USD',baseCurrency:'TRY',lot:1,tickMinor:1,minFeedDelayMs:0,maxQuoteAgeMs:100,maxFxAgeMs:200,latencyMs:0,participationBps:10000,slippageBps:10,sessions:[{open:1000,close:1500},{open:2000,close:3000}],...over})
const usdQuote=(over:Partial<Quote>={}):Quote=>quote({observedAt:1100,availableAt:1100,bidMinor:995,askMinor:1005,fx:{observedAt:1100,knownAt:1100,basePerQuotePpm:32500000},...over})
test('US sell uses bid adverse slippage and FX credit rounding, explicit fee components',()=>{
  const r=simulateFill(us(),order({side:'SELL',quantity:3,position:3,cashBaseMinor:0}),[usdQuote()],1200),f=r.fills[0]!
  assert.equal(f.fillMinor,994);assert.equal(f.notionalQuoteMinor,2982)
  // min commission 5; exchange 2, commission tax 1 and notional tax 1 => 9
  assert.equal(f.totalFeesQuoteMinor,9);assert.equal(f.cashDeltaBaseMinor,96622)
  assert.equal(r.position,0);assert.equal(r.cashBaseMinor,96622)
})
test('session gaps/close equality and quote spanning close never fill',()=>{
  const q=usdQuote({observedAt:1490,availableAt:1500,fx:{observedAt:1490,knownAt:1490,basePerQuotePpm:32500000}})
  assert.equal(simulateFill(us(),order({quantity:1}),[q],1500).excluded[0]!.reason,'SESSION_CLOSED')
  const gap=usdQuote({observedAt:1700,availableAt:1700,fx:{observedAt:1700,knownAt:1700,basePerQuotePpm:32500000}})
  assert.equal(simulateFill(us(),order({quantity:1}),[gap],1800).filled,0)
})
test('FX future knowledge, stale FX, same-currency mismatch and no naked sells',()=>{
  const q=usdQuote({fx:{observedAt:1000,knownAt:1200,basePerQuotePpm:32500000}})
  assert.equal(simulateFill(us(),order({quantity:1}),[q],1300).excluded[0]!.reason,'FX_UNAVAILABLE')
  const stale=usdQuote({fx:{observedAt:800,knownAt:900,basePerQuotePpm:32500000}})
  assert.equal(simulateFill(us(),order({quantity:1}),[stale],1300).filled,0)
  assert.throws(()=>simulateFill(policy(),order(),[quote({fx:usdQuote().fx})],1500),/same currency/)
  assert.throws(()=>simulateFill(us(),order({side:'SELL',quantity:2,position:1}),[usdQuote()],1300),/position/)
})
test('option contract multiplier applied once; theta stress kept separate from execution fees',()=>{
  const p=us({market:'OPT',baseCurrency:'USD',multiplier:100,slippageBps:0,...zero})
  const q=usdQuote({bidMinor:195,askMinor:200,fx:{observedAt:1100,knownAt:1100,basePerQuotePpm:1000000}})
  const r=simulateFill(p,order({quantity:2,cashBaseMinor:50000}),[q],1200)
  assert.equal(r.fills[0]!.notionalQuoteMinor,40000);assert.equal(r.cashBaseMinor,10000);assert.equal(r.fills[0]!.totalFeesQuoteMinor,0)
  assert.deepEqual(thetaScenario(p,200,-7,3,2),{scenarioMarkMinor:179,scenarioPnlQuoteMinor:-4200,transactionFee:false})
  assert.equal(thetaScenario(p,5,-7,3,2).scenarioMarkMinor,0)
  assert.throws(()=>thetaScenario(us(),200,-7,3,2),/theta/)
})
test('overflow and explicitly inconsistent policy fail closed',()=>{
  assert.throws(()=>simulateFill(policy({multiplier:100}),order(),[quote()],1500),/multiplier/)
  assert.throws(()=>simulateFill(policy({maxQuoteAgeMs:0}),order(),[quote()],1500),/latency/)
  assert.throws(()=>simulateFill(us({market:'OPT',multiplier:Number.MAX_SAFE_INTEGER}),order({quantity:1}),[usdQuote()],1200),/overflow/)
})
test('no future quote use and deterministic repeat without hidden cash reset',()=>{
  const a=usdQuote(),b=usdQuote({id:'future',availableAt:2300,observedAt:2300,askMinor:999999})
  const p=us(),o=order({quantity:1,cashBaseMinor:1000000})
  assert.deepEqual(simulateFill(p,o,[a],1150),simulateFill(p,o,[a,b],1150))
})
