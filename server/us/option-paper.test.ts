import assert from 'node:assert/strict'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { alpacaPaperClient } from './alpaca.ts'
import { optionPaperClientId,optionPaperPayload,optionPaperSchema,startOptionPaperOrders,parseOptionPaperFill,reconcileOptionPaper,type OptionPaperPlan } from './option-paper.ts'
const account='a'.repeat(64),recommendation='rec-1',symbol='AAPL270115C00200000'
const plan:OptionPaperPlan={id:optionPaperClientId(account,recommendation,'buy'),symbol,side:'buy',qty:2,limit:1.25}
const brokerId='12345678-1234-1234-1234-123456789012'
const raw={id:brokerId,client_order_id:plan.id,asset_class:'us_option',symbol,side:'buy',qty:'2',filled_qty:'2',filled_avg_price:'1.20',status:'filled',order_class:'simple',type:'limit'}
test('PAPER option payload is single-leg day limit with explicit position intent',()=>{
 assert.equal(optionPaperPayload(plan).position_intent,'buy_to_open')
 assert.equal(optionPaperPayload({...plan,side:'sell'}).position_intent,'sell_to_close')
 assert.throws(()=>optionPaperPayload({...plan,qty:1.5}))
 assert.throws(()=>optionPaperPayload({...plan,symbol:'AAPL'}))
 assert.throws(()=>optionPaperPayload({...plan,limit:1.234}))
})
test('Alpaca option orders use only paper origin; strict asset and identity validation',async()=>{
 const urls:string[]=[]
 const client=alpacaPaperClient({key:'fake',secret:'fake'},async(input,init)=>{
  urls.push(String(input));assert.equal(init?.method,'POST')
  assert.equal(JSON.parse(String(init?.body)).order_class,'simple')
  return new Response(JSON.stringify(raw))
 })
 const fill=await client.submitOptionPaperLimit(plan)
 assert.equal(fill.filled,2);assert.deepEqual(urls,['https://paper-api.alpaca.markets/v2/orders'])
 assert.throws(()=>parseOptionPaperFill({...raw,asset_class:'us_equity'},plan.id))
 assert.throws(()=>parseOptionPaperFill({...raw,filled_avg_price:null},plan.id))
 assert.throws(()=>parseOptionPaperFill({...raw,filled_qty:'3'},plan.id))
})
test('disabled default, uncertain submission persisted, duplicate retry and unverified exit blocked',async()=>{
 const db=new DatabaseSync(':memory:');db.exec(optionPaperSchema)
 try{
  const ledger=startOptionPaperOrders(()=>db);let submissions=0
  const provider={submitOptionPaperLimit:async()=>{submissions++;throw Error('timeout')},optionPaperOrder:async()=>null,cancelOptionPaperOrder:async()=>{}}
  await assert.rejects(ledger.submit(provider,plan,account,recommendation),/kapalı/)
  assert.equal(submissions,0)
  const record=await ledger.submit(provider,plan,account,recommendation,true)
  assert.equal(record.state,'ATTENTION')
  await assert.rejects(ledger.submit(provider,plan,account,recommendation,true))
  const sell={...plan,id:optionPaperClientId(account,recommendation,'sell'),side:'sell' as const}
  await assert.rejects(ledger.submit(provider,sell,account,recommendation,true))
  assert.equal(submissions,1)
  assert.equal((await ledger.reconcile(provider,plan.id,account)).state,'ATTENTION')
 }finally{db.close()}
})
test('verified fills never decrease or exceed order; full entry required before separate exit',async()=>{
 const db=new DatabaseSync(':memory:');db.exec(optionPaperSchema)
 try{
  const ledger=startOptionPaperOrders(()=>db)
  const provider={submitOptionPaperLimit:async(p:OptionPaperPlan)=>parseOptionPaperFill({...raw,client_order_id:p.id,side:p.side},p.id),optionPaperOrder:async()=>null,cancelOptionPaperOrder:async()=>{}}
  const record=await ledger.submit(provider,plan,account,recommendation,true)
  assert.equal(record.state,'FILLED')
  const fill=parseOptionPaperFill(raw,plan.id)
  assert.equal(reconcileOptionPaper(record,{...fill,filled:1},Date.now()).filled,2)
  assert.equal(reconcileOptionPaper(record,{...fill,filled:3},Date.now()).state,'ATTENTION')
  const sell={...plan,id:optionPaperClientId(account,recommendation,'sell'),side:'sell' as const}
  assert.equal((await ledger.submit(provider,sell,account,recommendation,true)).state,'FILLED')
  assert.equal(ledger.list().length,2)
 }finally{db.close()}
})
