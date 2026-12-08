import assert from 'node:assert/strict'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { usOptionSchema } from './options-ledger.ts'
import { buildOptionClosingReport,optionClosingMarkdown } from './option-closing-report.ts'
import type { UsOptionRecommendation,UsOptionScanProgress } from '../../shared/us-market.ts'
const day='2026-12-08',now=Date.parse(day+'T22:00:00Z')
function db(){const d=new DatabaseSync(':memory:');d.exec(usOptionSchema);return d}
function record(id:string,at:string,closedAt:string|null,feed:'opra'|'indicative'='opra',status:UsOptionRecommendation['status']='OPEN'){
 return {id,symbol:id,at,closedAt,status,optionFeed:feed,stockFeed:'iex',strategy:'OPT_TREND',strategyVersion:'v1',entry:1,stop:.7,target:1.6,exitBid:closedAt?1.5:null,returnPercent:closedAt?50:null,
 contract:{symbol:id+'CONTRACT',side:'CALL',expiration:'2027-01-15',strike:100,delta:.5},portfolioEntry:{quantity:2,multiplier:100,costUsd:200}} as unknown as UsOptionRecommendation
}
function insert(d:DatabaseSync,r:UsOptionRecommendation){
 d.prepare('INSERT INTO us_option_records(id,watch_key,at,status,value) VALUES (?,?,?,?,?)').run(r.id,r.id,r.at,r.status,JSON.stringify(r))
}
test('daily report counts all admissions and closing journal separately by feed; unknown outcomes are not zero',()=>{
 const d=db()
 try{
  const a=record('A',day+'T15:00:00Z',day+'T18:00:00Z','opra','TARGET')
  const b=record('B',day+'T15:00:00Z',day+'T19:00:00Z','indicative','TARGET')
  const c={...record('C','2026-12-07T15:00:00Z',day+'T20:00:00Z','opra','EXPIRED_UNMEASURED'),exitBid:null,returnPercent:null}
  for(const r of [a,b,c])insert(d,r)
  d.prepare("INSERT INTO us_option_cash_journal(record_id,kind,at,cash_cents,pnl_cents) VALUES (?,'SELL',?,30000,10000)").run(a.id,a.closedAt!)
  const report=buildOptionClosingReport(d,day,now,[])
  assert.equal(report.entries.length,2);assert.equal(report.closures.length,3)
  assert.equal(report.byFeed[0].grossPnlUsd,100);assert.equal(report.byFeed[0].unmeasured,1)
  assert.equal(report.byFeed[1].grossPnlUsd,null);assert.equal(report.byFeed[1].unmeasured,1)
  assert.match(optionClosingMarkdown(report,'CLOSED'),/ABD Opsiyonları/)
 }finally{d.close()}
})
test('historical day never imports future exits, current stops or current marks',()=>{
 const d=db()
 try{
  const old=record('OLD','2026-12-07T15:00:00Z',day+'T20:00:00Z','opra','TARGET')
  insert(d,old);insert(d,record('NEW',day+'T15:00:00Z',null))
  const report=buildOptionClosingReport(d,'2026-12-07',now,[])
  assert.equal(report.entries.length,1);assert.equal(report.closures.length,0)
  assert.equal(report.openPositions.length,1);assert.equal(report.openPositions[0].activeStop,null)
  assert.equal(report.openPositions[0].monitoring,null);assert.equal(report.portfolio,null)
 }finally{d.close()}
})
test('scan snapshots deduplicate by id and exclude next day updates, empty results stay unknown',()=>{
 const d=db()
 try{
  const scan={scanId:'one',feed:'iex',policyVersion:'v1',barEnd:day+'T15:00:00Z',publishedAt:day+'T15:01:00Z',updatedAt:day+'T15:02:00Z',state:'COMPLETE',total:1,pending:[],outcomes:[{symbol:'A',status:'WAIT',reason:'No data'}]} satisfies UsOptionScanProgress
  const report=buildOptionClosingReport(d,day,now,[scan,scan,{...scan,scanId:'future',updatedAt:'2026-12-09T15:00:00Z'}])
  assert.equal(report.scanSummary.jobs,1);assert.equal(report.scanSummary.waiting,1)
  const empty=buildOptionClosingReport(d,day,now,[])
  assert.equal(empty.state,'NO_DATA');assert.equal(empty.byFeed[0].grossPnlUsd,null)
  assert.match(optionClosingMarkdown(undefined,'HOLIDAY'),/Resmî ABD seansı yok/)
  assert.match(optionClosingMarkdown(undefined,'CLOSED'),/mevcut değil/)
 }finally{d.close()}
})
