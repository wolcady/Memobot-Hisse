import assert from 'node:assert/strict'
import test from 'node:test'
import type { UsOptionContract } from '../../shared/us-market.ts'
import { collectOptionChain,optionIdentity,auditOptionChain,maxChainPages } from './option-chain.ts'
import { parseOptionGreeks } from './option-greeks.ts'
const now=Date.parse('2025-11-24T15:32:00Z'),signalAt='2025-11-24T15:30:00Z'
const symbol='ACME251219C00100000'
const contract:UsOptionContract={symbol,side:'CALL',expiration:'2025-12-19',strike:100,bid:2,ask:2.1,delta:0.48,impliedVolatility:0.3,quoteAt:'2025-11-24T15:31:59Z',greeks:parseOptionGreeks({delta:0.48,gamma:0.04,theta:-0.05,vega:0.1,rho:0.03},now)}
const decode=(symbol:string,value:unknown)=>({...value as UsOptionContract,symbol})
const scope={from:'2025-12-08',through:'2026-01-08',side:'CALL' as const,low:83,high:117}
const page=(rows:UsOptionContract[],next_page_token?:string)=>({snapshots:Object.fromEntries(rows.map(row=>[row.symbol,row])),next_page_token})
const settings={automatic:true,feed:'opra' as const,minDays:14,maxDays:45,maxSpreadPercent:15,stopPercent:30,targetPercent:60}
test('OCC identity decodes exact date strike and root, rejects invalid dates',()=>{
 assert.deepEqual(optionIdentity(symbol),{root:'ACME',expiration:'2025-12-19',strike:100,side:'CALL'})
 assert.equal(optionIdentity('ACME251232C00100000'),null)
 assert.equal(optionIdentity('ACME251219C00000000'),null)
})
test('complete pagination uses exact root and filters adjusted/foreign roots',async()=>{
 const queries:URLSearchParams[]=[]
 const result=await collectOptionChain('ACME',scope,'opra',async query=>{
  queries.push(new URLSearchParams(query))
  return queries.length===1?page([contract,{...contract,symbol:'ACME1251219C00100000'}],'next'):page([contract])
 },decode,()=>now)
 assert.equal(result.truncated,false)
 assert.equal(result.contracts.length,1)
 assert.equal(result.fetchEvidence.excludedRoot,1)
 assert.equal(result.fetchEvidence.duplicateCount,1)
 assert.equal(queries[0].get('root_symbol'),'ACME')
 assert.equal(queries[1].get('page_token'),'next')
})
test('truncated broad window splits into disjoint date partitions and bounded requests',async()=>{
 const queries:URLSearchParams[]=[]
 const result=await collectOptionChain('ACME',scope,'opra',async query=>{
  queries.push(new URLSearchParams(query))
  return queries.length<=3?page([contract],'p'+queries.length):queries.length===4?page([contract]):page([])
 },decode,()=>now)
 assert.equal(result.truncated,false)
 assert.equal(result.contracts.length,1)
 assert.equal(result.fetchEvidence.partitions,3)
 assert.equal(result.fetchEvidence.pages,5)
 assert.equal(queries[3].get('expiration_date_lte'),'2025-12-23')
 assert.equal(queries[4].get('expiration_date_gte'),'2025-12-24')
 const incomplete=await collectOptionChain('ACME',scope,'opra',async query=>page([],String(Number(query.get('page_token')??0)+1)),decode,()=>now)
 assert.equal(incomplete.truncated,true)
 assert.ok(incomplete.fetchEvidence.pages<=maxChainPages)
})
test('duplicate conflicts, out of scope rows, token loops and invalid schema are not complete',async()=>{
 let i=0
 const conflict=await collectOptionChain('ACME',scope,'opra',async()=>++i===1?page([contract],'a'):page([{...contract,bid:1}]),decode,()=>now)
 assert.equal(conflict.truncated,true)
 assert.equal(conflict.fetchEvidence.conflicts,1)
 assert.equal(conflict.contracts.length,0)
 const outside=await collectOptionChain('ACME',scope,'opra',async()=>page([{...contract,symbol:'ACME251219C00150000',strike:150}]),decode,()=>now)
 assert.equal(outside.truncated,true)
 assert.equal(outside.fetchEvidence.outOfScope,1)
 const loop=await collectOptionChain('ACME',scope,'opra',async()=>page([contract],'same'),decode,()=>now)
 assert.equal(loop.truncated,true)
 assert.equal(loop.fetchEvidence.pages,2)
 await assert.rejects(collectOptionChain('ACME',scope,'opra',async()=>({}),decode,()=>now))
})
test('audit excludes stale, crossed, wrong direction, malformed and wide-spread contracts',async()=>{
 const variants:UsOptionContract[]=[contract,
  {...contract,symbol:'ACME251219C00101000',strike:101,quoteAt:'2025-11-24T15:29:00Z'},
  {...contract,symbol:'ACME251219C00102000',strike:102,bid:3},
  {...contract,symbol:'ACME251219C00103000',strike:103,delta:0},
  {...contract,symbol:'ACME251219C00104000',strike:104,bid:1},
  {...contract,symbol:'ACME251219P00100000',side:'PUT',delta:-0.48}]
 const result=await collectOptionChain('ACME',{...scope,side:undefined},'opra',async()=>page(variants),decode,()=>now)
 const input={underlying:'ACME',feed:'opra' as const,...scope,settings,signalAt,now,underlyingPrice:100,contracts:result.contracts,truncated:result.truncated,fetchEvidence:result.fetchEvidence}
 const audit=auditOptionChain(input)
 assert.deepEqual(audit.contracts,[contract])
 assert.equal(audit.audit.eligible,1)
 for(const key of ['QUOTE_TIME','QUOTE','DELTA','SPREAD','SIDE'])assert.equal(audit.audit.rejected[key],1)
 assert.equal(auditOptionChain({...input,truncated:true}).contracts.length,0)
 assert.equal(auditOptionChain({...input,fetchEvidence:undefined}).contracts.length,0)
 assert.equal(auditOptionChain({...input,now:now+91000}).contracts.length,0)
})
