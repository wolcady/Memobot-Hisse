import test from 'node:test'
import assert from 'node:assert/strict'
import {monitoringFixture} from './v6-bqt006-fixture.ts'
import {appendDecision,appendObservation,emptyJournal,emptyObservations,monitorJournal} from './v6-bqt006-monitor.ts'
import {generateBistSignals} from './v6-bqt005-signals.ts'
import {at} from './v6-bqt002-fixture.ts'
test('all 96 selected, rejected, no-entry and unknown records, separate learning namespace',()=>{
 const f=monitoringFixture(),r=monitorJournal(f.journal,f.tapes,f.final)
 assert.equal(r.rows.length,96);assert.equal(new Set(r.rows.map(x=>x.signalId)).size,96)
 assert.equal(r.rows.filter(x=>x.signalStatus==='PAPER_CANDIDATE').length,16)
 assert.equal(r.rows.filter(x=>x.signalStatus==='REJECTED').length,80)
 assert.equal(r.rows.filter(x=>x.outcome.state==='CLOSED').length,64)
 assert.equal(r.rows.filter(x=>x.outcome.state==='NO_ENTRY').length,8)
 assert.equal(r.rows.filter(x=>x.outcome.state==='UNKNOWN').length,24)
 assert.ok(r.rows.filter(x=>x.signalStatus==='REJECTED').some(x=>x.outcome.state==='CLOSED'))
 assert.ok(r.rows.filter(x=>x.outcome.state!=='CLOSED').every(x=>x.outcome.netReturn===null))
 assert.equal(r.learning.rows.length,96);assert.ok(r.learning.rows.every(x=>!x.trainingEligible));assert.equal(r.learning.autoTraining,false);assert.equal(r.execution,'NO_ORDERS')
 assert.equal(r.hash,monitorJournal(f.journal,f.tapes,f.final).hash)
})
test('PIT pending, future quote perturbation and feed isolation',()=>{
 const f=monitoringFixture(),early=monitorJournal(f.journal,f.tapes,f.early),first=monitorJournal(f.journal,f.tapes,f.first)
 assert.ok(early.rows.every(x=>x.outcome.state==='PENDING'))
 assert.ok(first.rows.filter(x=>x.horizon===5).every(x=>x.outcome.state==='PENDING'))
 const changed=f.tapes.map(t=>t.knownAt>f.first?{...t,quotes:t.quotes.map(q=>({...q,bidMinor:NaN}))}:t)
 assert.equal(monitorJournal(f.journal,changed,f.first).hash,first.hash)
 assert.ok(monitorJournal(f.journal,f.tapes.map(t=>({...t,feed:'wrong'})),f.final).rows.every(x=>x.outcome.state==='UNKNOWN'))
 assert.throws(()=>monitorJournal(f.journal,f.tapes,f.f.settings.lockedAt),/locked/)
})
test('partial entry, missing exit, zero liquidity and exact closed net accounting',()=>{
 const f=monitoringFixture(),r=monitorJournal(f.journal,f.tapes,f.final)
 assert.ok(r.rows.filter(x=>x.instrumentId==='I3').every(x=>x.outcome.entryQty===5&&x.outcome.exitQty===5&&x.outcome.state==='CLOSED'))
 assert.ok(r.rows.filter(x=>['I0','I1','I4'].includes(x.instrumentId)).every(x=>x.outcome.state==='UNKNOWN'))
 assert.ok(r.rows.filter(x=>x.instrumentId==='I2').every(x=>x.outcome.state==='NO_ENTRY'))
 const o=r.rows.find(x=>x.instrumentId==='I10'&&x.horizon===1)!.outcome
 const entry=f.tapes.find(t=>t.instrumentId==='I10')!.quotes[0]!,exit=f.tapes.find(t=>t.instrumentId==='I10')!.quotes[1]!
 const buy=Math.ceil(entry.askMinor*1.001),sell=Math.floor(exit.bidMinor*.999),fee=(px:number)=>{const n=px*10,com=Math.ceil(n*5/10000);return com+Math.ceil(n/10000)+Math.ceil(com*10/10000)}
 assert.equal(o.netPnlMinor,sell*10-fee(sell)-buy*10-fee(buy))
 assert.equal(o.entryQty,10);assert.equal(o.exitQty,10)
 assert.ok(o.tapeHash)
})
test('model and eight strategy books keep separate cash; incomplete positions never mark equity',()=>{
 const f=monitoringFixture(),r=monitorJournal(f.journal,f.tapes,f.final)
 assert.equal(r.strategyBooks.length,8)
 for(const b of [r.modelBook,...r.strategyBooks]){
  assert.ok(b.freeCashMinor>=0&&b.reservedCashMinor>=0)
  assert.equal(b.freeCashMinor+b.reservedCashMinor,b.initialCashMinor+b.realizedNetPnlMinor)
  if(b.unresolved.length)assert.equal(b.markedEquityMinor,null)
 }
 assert.ok(r.modelBook.allocations.some(x=>x.status==='DUPLICATE_ACTIVE_SYMBOL'))
 assert.ok(r.modelBook.allocations.some(x=>x.status==='INSUFFICIENT_BOOK_CASH'))
 assert.ok(r.modelBook.allocations.every(a=>r.rows.find(x=>x.signalId===a.signalId)!.signalStatus==='PAPER_CANDIDATE'))
})
test('append-only hash chains, restored JSON parity, no rewrite of sealed outcomes',()=>{
 const f=monitoringFixture(),a=monitorJournal(f.journal,f.tapes,f.early),b=monitorJournal(f.journal,f.tapes,f.first),c=monitorJournal(f.journal,f.tapes,f.final)
 const j1=appendObservation(emptyObservations(),a),j2=appendObservation(j1,b),j3=appendObservation(JSON.parse(JSON.stringify(j2)),c)
 assert.equal(j1.records.length,1);assert.equal(j3.records.length,3)
 assert.equal(j3.hash,appendObservation(j2,c).hash)
 assert.throws(()=>appendObservation(j3,b),/chain/)
 const tampered=structuredClone(f.journal);tampered.records[0]!.batch.rows[0]!.reasons.push('tamper')
 assert.throws(()=>monitorJournal(tampered,f.tapes,f.final),/integrity/)
 assert.throws(()=>appendDecision(f.journal,f.batch,f.f.settings,f.policy,f.f.current.input.feed),/chain/)
 const changed=f.tapes.map(t=>t.instrumentId==='I10'?{...t,quotes:t.quotes.map(q=>({...q,bidMinor:q.bidMinor-10}))}:t)
 assert.throws(()=>appendObservation(j2,monitorJournal(f.journal,changed,f.final)),/sealed outcome/)
})
test('overlapping decisions reserve capital; second horizon crossing locked boundary is excluded',()=>{
 const f=monitoringFixture(),old=f.f.current
 const quotes=Object.fromEntries(old.input.members.map(m=>{const q=old.quotes[m.instrumentId]!,px=m.raw.bars[76]!.close*100;return [m.instrumentId,{...q,id:q.id+'b',observedAt:at(76)-2000,availableAt:at(76)-1000,bidMinor:px-1,askMinor:px+1,fx:{...q.fx,observedAt:at(76)-2000,knownAt:at(76)-1000}}]}))
 const next={...old,input:{...old.input,asOf:at(76),expectedSeq:76},closeAt:at(76),quotes}
 const batch=generateBistSignals(next,f.f.history,f.f.settings)
 const j=appendDecision(f.journal,batch,f.f.settings,f.policy,old.input.feed),r=monitorJournal(j,f.tapes,f.final)
 assert.equal(r.rows.length,192)
 assert.ok(r.rows.filter(x=>x.decisionAt===at(76)&&x.horizon===5).every(x=>x.outcome.state==='LOCKED_EXCLUDED'))
 assert.ok(r.modelBook.freeCashMinor>=0);assert.ok(r.modelBook.allocations.some(x=>x.status==='DUPLICATE_ACTIVE_SYMBOL'))
 assert.throws(()=>appendDecision(emptyJournal(),f.batch,{...f.f.settings,quantity:99},f.policy,old.input.feed),/identity/)
})
