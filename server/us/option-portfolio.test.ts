import assert from 'node:assert/strict'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import type { UsOptionRecommendation } from '../../shared/us-market.ts'
import { defaultUsOptionRiskSettings } from '../../shared/us-market.ts'
import { usOptionSchema } from './options-ledger.ts'
import { makePortfolioEntry,optionPortfolioView,reservePortfolioEntry,settlePortfolioExit } from './option-portfolio.ts'
const now=Date.parse('2025-11-24T15:32:00Z'),at=new Date(now).toISOString()
const capital=10000
function db(){const d=new DatabaseSync(':memory:');d.exec(usOptionSchema);return d}
function record(id='a',quantity=2,entry=1):UsOptionRecommendation{
 const r={id,symbol:id,at,status:'OPEN',closedAt:null,exitBid:null,entry,stop:entry*.7,optionFeed:'opra',contract:{side:'CALL',bid:entry*.95,ask:entry,quoteAt:at},history:[],
 riskEvidence:{version:'option-risk-v1',quantity,multiplier:100,premiumUsd:entry*100*quantity,maximumLossUsd:entry*100*quantity,limits:defaultUsOptionRiskSettings}} as unknown as UsOptionRecommendation
 return {...r,portfolioEntry:makePortfolioEntry(r)}
}
function insert(d:DatabaseSync,r:UsOptionRecommendation){d.prepare('INSERT INTO us_option_records(id,watch_key,at,status,value) VALUES (?,?,?,?,?)').run(r.id,r.symbol,r.at,r.status,JSON.stringify(r))}
function buy(d:DatabaseSync,r:UsOptionRecommendation,reference=capital){
 d.exec('BEGIN IMMEDIATE')
 try{const book=optionPortfolioView(d,reference,now);insert(d,r);reservePortfolioEntry(d,r,book.initialCapitalUsd,now,book.cashUsd!);d.exec('COMMIT')}
 catch(e){d.exec('ROLLBACK');throw e}
}
function close(d:DatabaseSync,r:UsOptionRecommendation,exitBid:number|null){
 const latest={...r,status:exitBid===null?'EXPIRED_UNMEASURED' as const:'TARGET' as const,closedAt:new Date(now+60000).toISOString(),exitBid}
 d.exec('BEGIN IMMEDIATE')
 try{d.prepare('UPDATE us_option_records SET status=?,value=? WHERE id=?').run(latest.status,JSON.stringify(latest),r.id);settlePortfolioExit(d,latest);d.exec('COMMIT')}
 catch(e){d.exec('ROLLBACK');throw e}
 return latest
}
test('initial balance preview is unfunded until first buy; debit is atomic and reference changes do not add cash',()=>{
 const d=db()
 try{
 assert.equal(optionPortfolioView(d,capital,now).state,'NOT_STARTED')
 buy(d,record())
 const p=optionPortfolioView(d,20000,now)
 assert.equal(p.initialCapitalUsd,capital);assert.equal(p.cashUsd,9800)
 assert.equal(p.openCostUsd,200);assert.equal(p.openValueUsd,190)
 assert.equal(p.equityUsd,9990);assert.equal(p.unrealizedPnlUsd,-10)
 assert.equal(p.movements[0].cashChangeUsd,-200)
 assert.throws(()=>buy(d,record('b',100,100)))
 assert.equal(optionPortfolioView(d,capital,now).openCount,1)
 }finally{d.close()}
})
test('measured exit credits bid times quantity and multiplier once, cash and PnL reconcile',()=>{
 const d=db()
 try{
 const r=record();buy(d,r)
 const ended=close(d,r,1.5)
 const p=optionPortfolioView(d,capital,now+60000)
 assert.equal(p.cashUsd,10100);assert.equal(p.realizedPnlUsd,100);assert.equal(p.equityUsd,10100)
 assert.equal(p.totalPnlUsd,100);assert.equal(p.returnPercent,1);assert.equal(p.openCount,0)
 assert.throws(()=>settlePortfolioExit(d,ended))
 assert.equal(optionPortfolioView(d,capital,now+60000).cashUsd,10100)
 }finally{d.close()}
})
test('unknown expiration does not invent proceeds, zero settlement or realized PnL',()=>{
 const d=db()
 try{
 const r=record();buy(d,r);close(d,r,null)
 const p=optionPortfolioView(d,capital,now+60000)
 assert.equal(p.cashUsd,9800);assert.equal(p.unresolvedCostUsd,200);assert.equal(p.unresolvedExpiries,1)
 assert.equal(p.realizedPnlUsd,0);assert.equal(p.equityUsd,null);assert.equal(p.totalPnlUsd,null)
 assert.equal(p.conservativeEquityUsd,9800);assert.equal(p.movements[0].kind,'UNMEASURED')
 }finally{d.close()}
})
test('stale marks and legacy positions are not treated as current funded value',()=>{
 const d=db()
 try{
 const legacy={...record('legacy'),portfolioEntry:undefined};insert(d,legacy)
 buy(d,record())
 const p=optionPortfolioView(d,capital,now+91000)
 assert.equal(p.legacyRecords,1);assert.equal(p.openCount,1);assert.equal(p.staleMarks,1)
 assert.equal(p.cashUsd,9800);assert.equal(p.equityUsd,null);assert.equal(p.unrealizedPnlUsd,null)
 }finally{d.close()}
})
test('orphan or missing journal movement blocks verified cash and does not manufacture value',()=>{
 const d=db()
 try{
 buy(d,record())
 d.prepare("DELETE FROM us_option_cash_journal WHERE record_id='a'").run()
 const p=optionPortfolioView(d,capital,now)
 assert.equal(p.state,'INTEGRITY_ERROR');assert.equal(p.cashUsd,null);assert.equal(p.equityUsd,null)
 }finally{d.close()}
})
test('failed settlement rolls back position state and cash atomically',()=>{
 const d=db()
 try{
 const r=record();buy(d,r)
 assert.throws(()=>close(d,r,-1))
 const p=optionPortfolioView(d,capital,now+60000)
 assert.equal(p.openCount,1);assert.equal(p.cashUsd,9800);assert.equal(p.movements.length,1)
 }finally{d.close()}
})

test('measured time and expiry exits reconcile the existing cash journal',()=>{
 for(const status of ['TIME_EXIT','EXPIRY_EXIT'] as const){
  const d=db()
  try{const r=record();buy(d,r)
   const latest={...r,status,closedAt:new Date(now+60000).toISOString(),exitBid:0.8}
   d.exec('BEGIN IMMEDIATE');d.prepare('UPDATE us_option_records SET status=?,value=? WHERE id=?').run(status,JSON.stringify(latest),r.id);settlePortfolioExit(d,latest);d.exec('COMMIT')
   const p=optionPortfolioView(d,capital,now+60000);assert.equal(p.cashUsd,9960);assert.equal(p.realizedPnlUsd,-40);assert.equal(p.state,'READY')
  }finally{d.close()}
 }
})
