import assert from 'node:assert/strict'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import type { UsAsset, UsOptionContract, UsScanReport } from '../../shared/us-market.ts'
import { newOptionScan, recordOptionScan, endOptionScan, optionScanFresh, optionScanBatchSize, shouldEnqueueOptionScan } from './option-scan.ts'
import { startUsOptions, usOptionSchema } from './options-ledger.ts'

const now=Date.parse('2025-11-24T15:32:00Z')
const at=new Date(now).toISOString(), barEnd='2025-11-24T15:30:00Z'
const symbols=Array.from({length:100},(_,i)=>'STOCK'+i)
type Row=UsScanReport['results'][number]
const row=(symbol:string):Row=>({symbol,exchange:'NYSE',barEnd,support:95,resistance:110,regime:'NÖTR',
  chart:[{at:'2025-11-24T15:15:00Z',end:barEnd,open:98,high:102,low:98,close:100,volume:500}],
  signals:[{strategy:'EMA_V2',version:'v2',direction:'AL',score:80,reason:'Teyit',entry:100,stop:95,target:110}]})
const report:UsScanReport={id:'scan',at,publishedAt:at,marketBarEnd:barEnd,policyVersion:'p1',eligible:100,
  settings:{automatic:true,feed:'iex',strategies:['EMA_V2'],maxSymbols:24},results:symbols.map(row)}

test('autonomous options enqueue all 100 eligible directions, not just the first three',()=>{
  const job=newOptionScan(report,symbols,now)
  assert.equal(job.total,100)
  assert.equal(job.pending.length,100)
  assert.equal(optionScanBatchSize,4)
  assert.equal(job.outcomes.length,0)
  assert.equal(job.state,'RUNNING')
  let saved=job
  while(saved.pending.length){
    for(const symbol of saved.pending.slice(0,optionScanBatchSize)) saved=recordOptionScan(saved,symbol,'WAIT','No contract',now)
    saved=JSON.parse(JSON.stringify(saved))
  }
  assert.equal(saved.state,'COMPLETE')
  assert.equal(saved.outcomes.length,100)
  assert.equal(new Set(saved.outcomes.map(item=>item.symbol)).size,100)
})

test('wait, missing and protected outside-list rows do not issue chain requests',()=>{
  const incomplete={...report,results:[row(symbols[0]),{...row(symbols[1]),reason:'missing'},row('PROTECTED')]}
  const job=newOptionScan(incomplete,[...symbols,symbols[0]],now)
  assert.equal(job.total,100)
  assert.deepEqual(job.pending,[symbols[0]])
  assert.equal(job.outcomes.filter(item=>item.status==='WAIT').length,1)
  assert.equal(job.outcomes.filter(item=>item.status==='SKIPPED').length,98)
  assert.ok(!job.pending.includes('PROTECTED'))
})

test('terminal stale, superseded and cancelled queues account for every pending symbol',()=>{
  const job=newOptionScan(report,symbols,now)
  const processed=recordOptionScan(job,symbols[0],'TRACKING','open',now)
  const duplicate=recordOptionScan(processed,symbols[0],'ERROR','duplicate',now)
  assert.equal(duplicate,processed)
  assert.equal(optionScanFresh(job,Date.parse(barEnd)+18*60_000+1),false)
  for(const state of ['EXPIRED','SUPERSEDED','CANCELLED'] as const){
    const ended=endOptionScan(processed,state,now)
    assert.equal(ended.state,state)
    assert.equal(ended.pending.length,0)
    assert.equal(ended.outcomes.length,100)
    assert.equal(ended.outcomes.filter(item=>item.status==='SKIPPED').length,99)
    assert.equal(recordOptionScan(ended,symbols[1],'TRACKING','late',now),ended)
  }
  assert.equal(newOptionScan(report,symbols,now-1).state,'EXPIRED')
})

test('superseded in-flight chain cannot create a new virtual position',async t=>{
  t.mock.method(Date,'now',()=>now)
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec(usOptionSchema)
  const ledger=startUsOptions(()=>db)
  const asset={symbol:symbols[0],exchange:'NYSE'} as UsAsset
  let allowed=true
  const contract:UsOptionContract={symbol:'STOCK0251219C00100000',expiration:'2025-12-19',side:'CALL',strike:100,bid:2,ask:2.1,delta:0.48,quoteAt:'2025-11-24T15:31:59Z'}
  const provider={
    calendar:async()=>[{date:'2025-11-24',core_start:'2025-11-24T14:30:00Z',core_end:'2025-11-24T21:00:00Z'}],
    optionWindow:async()=>{allowed=false;return {contracts:[contract],truncated:false}},
    history:async()=>null,
  } as unknown as Parameters<typeof ledger.recommend>[0]
  const result=await ledger.recommend(provider,asset,report.results[0],report,undefined,undefined,()=>allowed)
  assert.equal(result.action,'BEKLE')
  assert.equal(ledger.hasOpen(),false)
  assert.equal(ledger.view(null).records.length,0)
})

test('restart or duplicate scan of the same candle preserves previous progress',()=>{
  const job=recordOptionScan(newOptionScan(report,symbols,now),symbols[0],'WAIT','no chain',now)
  const persisted=JSON.parse(JSON.stringify(job))
  assert.equal(shouldEnqueueOptionScan(persisted,{...report,id:'repeat'},symbols),false)
  assert.equal(shouldEnqueueOptionScan(persisted,{...report,id:'older',marketBarEnd:'2025-11-24T15:15:00Z'},symbols),false)
  assert.equal(shouldEnqueueOptionScan(persisted,{...report,id:'missing',marketBarEnd:null},symbols),false)
  assert.equal(shouldEnqueueOptionScan(persisted,{...report,id:'next',marketBarEnd:'2025-11-24T15:45:00Z'},symbols),true)
  assert.equal(shouldEnqueueOptionScan(persisted,{...report,id:'new-scope'},symbols.slice(1)),true)
  assert.equal(shouldEnqueueOptionScan(persisted,{...report,id:'new-policy',policyVersion:'p2'},symbols),true)
})

test('option eligibility exclusions are counted without scheduling chain requests',()=>{
 const excluded=new Map([[symbols[0],'not optionable'],[symbols[1],'unknown catalogue']])
 const job=newOptionScan(report,symbols,now,excluded)
 assert.equal(job.total,100)
 assert.equal(job.pending.length,98)
 assert.deepEqual(job.outcomes.map(item=>item.status),['SKIPPED','SKIPPED'])
 assert.ok(!job.pending.includes(symbols[0])&&!job.pending.includes(symbols[1]))
})
