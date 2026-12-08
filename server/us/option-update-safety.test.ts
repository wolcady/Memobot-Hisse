import assert from 'node:assert/strict'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { usOptionSchema } from './options-ledger.ts'
import { optionPaperClientId,optionPaperSchema,type OptionPaperRecord } from './option-paper.ts'
import { brokerFlatForUpdate,optionPaperFlatForUpdate,optionStorageReady } from './option-update-safety.ts'
import type { UsPaperPortfolio } from '../../shared/us-market.ts'
import { serveWatchdog } from '../watchdog.ts'
import type { IncomingMessage,ServerResponse } from 'node:http'
const account='a'.repeat(64)
function record(rec:string,side:'buy'|'sell'='buy',overrides:Partial<OptionPaperRecord>={}):OptionPaperRecord{
 return {id:optionPaperClientId(account,rec,side),accountRef:account,recommendationId:rec,symbol:'AAPL270115C00200000',
 side,qty:2,limit:1.25,state:'FILLED',brokerId:'12345678-1234-1234-1234-123456789012',filled:2,average:1.2,status:'filled',
 updatedAt:'2026-12-08T16:00:00Z',...overrides}
}
function add(db:DatabaseSync,r:OptionPaperRecord){
 db.prepare('INSERT INTO us_option_paper_orders(id,account_ref,recommendation_id,side,value) VALUES (?,?,?,?,?)').run(r.id,r.accountRef,r.recommendationId,r.side,JSON.stringify(r))
}
test('watchdog refuses broker accounts with hidden non-equity assets or incomplete order lists',()=>{
 const p={positions:[],orders:[],orderLimitReached:false,hasOtherAssets:false} as unknown as UsPaperPortfolio
 assert.equal(brokerFlatForUpdate(p),true)
 assert.equal(brokerFlatForUpdate({...p,hasOtherAssets:true}),false)
 assert.equal(brokerFlatForUpdate({...p,orderLimitReached:true}),false)
 assert.equal(brokerFlatForUpdate({...p,hasOtherAssets:undefined} as unknown as UsPaperPortfolio),false)
})
test('option database migration is repeatable and readiness fails closed before schema exists',()=>{
 const db=new DatabaseSync(':memory:')
 try{
  assert.equal(optionStorageReady(db),false)
  db.exec(usOptionSchema);db.exec(optionPaperSchema)
  add(db,record('preserved','buy',{state:'VOID',filled:0,average:null,status:'canceled'}))
  db.exec(usOptionSchema);db.exec(optionPaperSchema)
  assert.equal(optionStorageReady(db),true)
  assert.equal(optionPaperFlatForUpdate(db),true)
  assert.equal(db.prepare('SELECT count(*) AS n FROM us_option_paper_orders').get()?.n,1)
 }finally{db.close()}
})
test('watchdog requires matching fully filled exit and blocks uncertain or malformed ledger',()=>{
 const db=new DatabaseSync(':memory:');db.exec(optionPaperSchema)
 try{
  assert.equal(optionPaperFlatForUpdate(db),true)
  add(db,record('entry'))
  assert.equal(optionPaperFlatForUpdate(db),false)
  add(db,record('entry','sell'))
  assert.equal(optionPaperFlatForUpdate(db),true)
  add(db,record('unknown','buy',{state:'ATTENTION',filled:0,average:null,status:null,brokerId:null}))
  assert.equal(optionPaperFlatForUpdate(db),false)
  db.prepare('DELETE FROM us_option_paper_orders WHERE recommendation_id=?').run('unknown')
  assert.equal(optionPaperFlatForUpdate(db),true)
  db.prepare('UPDATE us_option_paper_orders SET value=? WHERE side=?').run('{','sell')
  assert.equal(optionPaperFlatForUpdate(db),false)
 }finally{db.close()}
})
test('watchdog detects older unresolved orders outside the dashboard limit',()=>{
 const db=new DatabaseSync(':memory:');db.exec(optionPaperSchema)
 try{
  add(db,record('old'))
  for(let i=0;i<55;i++)add(db,record('void-'+i,'buy',{state:'VOID',filled:0,average:null,status:'canceled'}))
  assert.equal(optionPaperFlatForUpdate(db),false)
 }finally{db.close()}
})
test('authenticated watchdog health never approves update if local readiness fails',async()=>{
 const old=process.env.MEMOBOT_WATCHDOG_SECRET
 process.env.MEMOBOT_WATCHDOG_SECRET='test-supervisor'
 try{
  let code=0,body:unknown,checks=0
  const response={writeHead(status:number){code=status;return this},end(value:string){body=JSON.parse(value)}} as unknown as ServerResponse
  const request={url:'/api/watchdog/health',method:'GET',headers:{'x-memobot-supervisor':'test-supervisor','x-memobot-check-update':'1'}} as unknown as IncomingMessage
  const safe=async()=>{checks++;return true}
  await serveWatchdog(request,response,safe,()=>false)
  assert.equal(code,200);assert.deepEqual(body,{ready:false,updateSafe:false});assert.equal(checks,0)
  await serveWatchdog(request,response,safe,()=>true)
  assert.deepEqual(body,{ready:true,updateSafe:true});assert.equal(checks,1)
  await serveWatchdog({...request,headers:{}} as IncomingMessage,response,safe,()=>true)
  assert.equal(code,403);assert.equal(checks,1)
 }finally{if(old===undefined)delete process.env.MEMOBOT_WATCHDOG_SECRET;else process.env.MEMOBOT_WATCHDOG_SECRET=old}
})
