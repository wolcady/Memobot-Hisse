import assert from 'node:assert/strict'
import test from 'node:test'
import { parseOptionUniverse, optionUniverseView, optionUnderlying, optionScanAsset, optionUniverseMaxAge } from './option-universe.ts'
const now=Date.parse('2026-12-08T15:00:00Z')
const raw=(symbol:string,exchange:string,attributes?:unknown)=>({symbol,exchange,name:symbol,status:'active',class:'us_equity',tradable:true,attributes})
const input=[raw('AAPL','NASDAQ',['has_options']),raw('MSFT','NASDAQ',['options_enabled']),raw('ACME','NYSE',[]),raw('UNKNOWN','NYSE'),
 raw('SPY','ARCA',['has_options']),raw('QQQ','NASDAQ',['has_options']),raw('IWM','NYSEARCA',['has_options']),raw('OTHER','ARCA',['has_options']),
 {...raw('INACTIVE','NYSE',['has_options']),status:'inactive'}, {...raw('BTC','NYSE',['has_options']),class:'crypto'}]
test('provider metadata verifies optionability and retains real ETF listing separately from session routing',()=>{
 const snapshot=parseOptionUniverse(input,now)
 assert.equal(optionUnderlying(snapshot,'AAPL',now)?.kind,'STOCK')
 assert.equal(optionUnderlying(snapshot,'MSFT',now)?.eligibility,'OPTIONABLE')
 assert.equal(optionUnderlying(snapshot,'ACME',now),undefined)
 assert.equal(optionUnderlying(snapshot,'UNKNOWN',now),undefined)
 assert.equal(optionUnderlying(snapshot,'OTHER',now),undefined)
 assert.equal(optionUnderlying(snapshot,'INACTIVE',now),undefined)
 assert.equal(optionUnderlying(snapshot,'BTC',now),undefined)
 const spy=optionUnderlying(snapshot,'SPY',now)!
 assert.equal(spy.kind,'ETF')
 assert.equal(spy.listingExchange,'ARCA')
 assert.deepEqual(optionScanAsset(spy),{symbol:'SPY',name:'SPY',exchange:'NYSE',paperTradable:false})
 const view=optionUniverseView(snapshot,['AAPL','ACME','UNKNOWN','SPY','OTHER'],now,null)
 assert.deepEqual(view.stocks.map(row=>row.symbol),['AAPL','ACME','UNKNOWN'])
 assert.deepEqual(view.stocks.map(row=>row.eligibility),['OPTIONABLE','NOT_OPTIONABLE','UNKNOWN'])
 assert.deepEqual(view.etfs.map(row=>row.symbol),['SPY','QQQ','IWM'])
 assert.ok(view.etfs.every(row=>row.asset?.eligibility==='OPTIONABLE'))
})
test('stale or future catalogue never permits new option candidates and missing ETFs are explicit',()=>{
 const snapshot=parseOptionUniverse([raw('AAPL','NASDAQ',['has_options'])],now)
 assert.equal(optionUnderlying(snapshot,'AAPL',now+optionUniverseMaxAge+1),undefined)
 assert.equal(optionUnderlying(snapshot,'AAPL',now-1),undefined)
 const stale=optionUniverseView(snapshot,['AAPL'],now+optionUniverseMaxAge+1,'offline')
 assert.equal(stale.state,'STALE')
 assert.equal(stale.error,'offline')
 assert.ok(stale.etfs.every(row=>row.asset===null))
 assert.equal(optionUniverseView(undefined,['AAPL'],now,null).state,'UNAVAILABLE')
})
test('rejects conflicting duplicate metadata and invalid or empty responses',()=>{
 assert.throws(()=>parseOptionUniverse([],now))
 assert.throws(()=>parseOptionUniverse({},now))
 assert.throws(()=>parseOptionUniverse([raw('AAPL','NASDAQ',['has_options']),raw('AAPL','NYSE',['has_options'])],now))
 assert.throws(()=>parseOptionUniverse([raw('AAPL','NASDAQ',['has_options']),raw('AAPL','NASDAQ',[])],now))
})
