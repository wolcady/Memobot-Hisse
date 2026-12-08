import assert from 'node:assert/strict'
import test from 'node:test'
import type { UsOptionContract } from '../../shared/us-market.ts'
import { parseContractMetadata,parsePreviousOptionVolume,evaluateOptionLiquidity,liquidityShortlist } from './option-liquidity.ts'
import { alpacaPaperClient } from './alpaca.ts'
const now=Date.parse('2025-11-24T15:32:00Z'),day='2025-11-21'
const symbol='ACME251219C00100000'
const raw={symbol,underlying_symbol:'ACME',root_symbol:'ACME',expiration_date:'2025-12-19',type:'call',strike_price:'100',status:'active',tradable:true,style:'american',size:'100',multiplier:'100',underlying_asset_id:'asset',open_interest:'400',open_interest_date:day,deliverables:[{type:'equity',symbol:'ACME',asset_id:'asset',amount:'100',allocation_percentage:'100',delayed_settlement:false}]}
const contract:UsOptionContract={symbol,side:'CALL',expiration:'2025-12-19',strike:100,bid:2,ask:2.1,bidSize:10,askSize:5,delta:0.5,quoteAt:'2025-11-24T15:31:59Z'}
const settings={automatic:true,feed:'opra' as const,minDays:14,maxDays:45,maxSpreadPercent:15,stopPercent:30,targetPercent:60}
const metadata=parseContractMetadata(raw,now)!
const volume=parsePreviousOptionVolume([{t:day+'T05:00:00Z',v:150}],day,now)!
const input={contract,metadata,volume,previousDay:day,underlying:'ACME',spot:100,feed:'opra' as const,settings,now}
test('standard contract requires explicit multiplier and single matching deliverable',()=>{
 assert.equal(metadata.standard,true)
 for(const change of [{multiplier:undefined},{size:'150'},{style:'european'},{deliverables:[]},{deliverables:[{...raw.deliverables[0],amount:'50'}]}])assert.equal(parseContractMetadata({...raw,...change},now)?.standard,false)
 assert.equal(evaluateOptionLiquidity({...input,metadata:{...metadata,standard:false}}).reason,'NONSTANDARD_OR_INACTIVE')
 assert.equal(evaluateOptionLiquidity({...input,metadata:{...metadata,active:false}}).reason,'NONSTANDARD_OR_INACTIVE')
})
test('OI freshness and previous completed session volume are distinct',()=>{
 assert.equal(evaluateOptionLiquidity({...input,metadata:{...metadata,openInterestDate:'2025-11-20'}}).reason,'OI_MISSING_OR_STALE')
 assert.equal(evaluateOptionLiquidity({...input,metadata:{...metadata,openInterest:99}}).reason,'OI_LOW')
 assert.equal(evaluateOptionLiquidity({...input,volume:undefined}).reason,'VOLUME_MISSING')
 assert.equal(evaluateOptionLiquidity({...input,volume:{...volume,volume:19}}).reason,'VOLUME_LOW')
 assert.equal(parsePreviousOptionVolume([],day,now),null)
 assert.equal(parsePreviousOptionVolume([{t:day+'T05:00:00Z',v:0}],day,now)?.volume,0)
 assert.equal(parsePreviousOptionVolume([{t:day+'T05:00:00Z',v:1},{t:day+'T05:00:00Z',v:2}],day,now),null)
})
test('quote size, freshness and spread veto both directions',()=>{
 assert.equal(evaluateOptionLiquidity({...input,contract:{...contract,askSize:0}}).reason,'QUOTE_SIZE')
 assert.equal(evaluateOptionLiquidity({...input,now:now+91000}).reason,'QUOTE_STALE')
 assert.equal(evaluateOptionLiquidity({...input,contract:{...contract,ask:3}}).reason,'SPREAD')
 const put={...contract,side:'PUT' as const,symbol:'ACME251219P00100000',delta:-0.5}
 assert.ok(evaluateOptionLiquidity({...input,contract:put,metadata:{...metadata,side:'PUT',symbol:put.symbol}}).evidence)
})
test('validated cost and liquidity score use actual multiplier, score bounded',()=>{
 const result=evaluateOptionLiquidity(input).evidence!
 assert.equal(result.premiumCostUsd,210)
 assert.ok(Math.abs(result.spreadCostUsd-10)<1e-9)
 assert.ok(result.liquidityScore>0&&result.liquidityScore<=100)
 assert.equal(result.indicative,false)
 assert.equal(evaluateOptionLiquidity({...input,feed:'indicative'}).evidence?.indicative,true)
 assert.equal(liquidityShortlist(Array.from({length:150},(_,i)=>({...contract,symbol:String(i)})),100,now).length,100)
})
test('Alpaca metadata and volume adapters use documented schema and bounded pagination',async t=>{
 t.mock.method(Date,'now',()=>now)
 const seen:URL[]=[]
 const request=(async (url:URL)=>{seen.push(url);return new Response(JSON.stringify(url.pathname.endsWith('/contracts')?{option_contracts:[raw],next_page_token:null}:{bars:{[symbol]:[{t:day+'T05:00:00Z',v:150}]},next_page_token:null}),{status:200})}) as typeof fetch
 const api=alpacaPaperClient({key:'test',secret:'test'},request)
 assert.equal((await api.optionMetadata('ACME','CALL','2025-12-08','2026-01-08',83,117)).get(symbol)?.standard,true)
 assert.equal((await api.optionPreviousVolume([symbol],day)).get(symbol)?.volume,150)
 assert.equal(seen[0].searchParams.get('show_deliverables'),'true')
 assert.equal(seen[1].searchParams.get('timeframe'),'1Day')
 const bad=alpacaPaperClient({key:'test',secret:'test'},(async()=>new Response(JSON.stringify({option_contracts:[],next_page_token:'same'}),{status:200})) as typeof fetch)
 await assert.rejects(bad.optionMetadata('ACME','CALL','2025-12-08','2026-01-08',83,117))
})
