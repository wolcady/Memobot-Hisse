import test from 'node:test'
import assert from 'node:assert/strict'
import {generateBistSignals,candidateSnapshot} from './v6-bqt005-signals.ts'
import {signalFixture} from './v6-bqt005-fixture.ts'
import {estimateBistRoundTrip} from './v6-val003-fill.ts'
import {at} from './v6-bqt002-fixture.ts'
test('deterministic 4 x 2 cohort models, all candidate/rejected IDs, no orders',()=>{
 const f=signalFixture(),r=generateBistSignals(f.current,f.history,f.settings)
 assert.equal(r.hash,generateBistSignals(f.current,f.history,f.settings).hash)
 assert.equal(r.models.length,8);assert.equal(r.rows.length,96);assert.equal(new Set(r.rows.map(x=>x.id)).size,96)
 assert.ok(r.rows.some(x=>x.status==='PAPER_CANDIDATE'));assert.ok(r.rows.some(x=>x.status==='REJECTED'))
 for(const x of r.rows){assert.equal(x.activationEligible,false);assert.equal(x.execution,'NO_ORDERS');if(x.status==='PAPER_CANDIDATE'){assert.ok(x.expectedNetReturn!>0);assert.ok(x.netConfidence95!.low>0);assert.ok(x.stopReferenceMinor!<x.entryReferenceMinor!&&x.takeReferenceMinor!>x.entryReferenceMinor!);assert.ok(x.entryValidFrom<x.expiresAt);assert.ok(x.forecastEnd>=x.expiresAt)}}
 assert.ok(r.models.filter(m=>m.horizon===5).every(m=>m.coverage.overlap>0&&m.estimate!.trainingDates.every((v,i,a)=>!i||v-a[i-1]!>=5)))
})
test('mature-date only, perturb immature outcomes including invalid numeric value without changing result',()=>{
 const f=signalFixture(),r=generateBistSignals(f.current,f.history,f.settings)
 const history=f.history.map(x=>({...x,outcomes:x.outcomes.map(o=>o.knownAt+f.settings.embargoMs>=f.current.input.asOf?{...o,grossReturn:NaN}:o)}))
 assert.equal(generateBistSignals(f.current,history,f.settings).hash,r.hash)
 assert.throws(()=>generateBistSignals(f.current,f.history,{...f.settings,lockedAt:f.current.input.asOf}),/locked/)
})
test('point-in-time labels cannot claim wrong horizon, backdated availability, incomplete or duplicate manifests',()=>{
 const f=signalFixture(),first=f.history[0]!
 for(const outcomes of [first.outcomes.slice(1),first.outcomes.map((o,i)=>i?o:{...o,endSeq:o.endSeq+1}),first.outcomes.map((o,i)=>i?o:{...o,knownAt:o.entryAt}),first.outcomes.map((o,i)=>i?o:{...o,entryAt:o.entryAt+1})])assert.throws(()=>generateBistSignals(f.current,[{...first,outcomes},...f.history.slice(1)],f.settings),/manifest|horizon|session/)
})
test('independent exact static round-trip cost and net-return state',()=>{
 const f=signalFixture(),q=f.current.quotes.I0!,c=estimateBistRoundTrip(f.settings.policy,q,10,f.current.input.asOf)!
 const buy=Math.ceil(q.askMinor*1.001),sell=Math.floor(q.bidMinor*.999)
 const fee=(px:number)=>{const n=px*10,commission=Math.ceil(n*5/10000);return commission+Math.ceil(n/10000)+Math.ceil(commission*10/10000)}
 assert.equal(c.debitMinor,buy*10+fee(buy));assert.equal(c.creditMinor,sell*10-fee(sell))
 assert.equal(c.costReturn,(c.debitMinor-c.creditMinor)/((q.askMinor+q.bidMinor)*5))
 const r=generateBistSignals(f.current,f.history,f.settings)
 const x=r.rows.find(x=>x.status==='PAPER_CANDIDATE')!
 assert.equal(x.expectedNetReturn,x.estimate!.gross-x.costScenario!.costReturn)
 assert.equal(x.netConfidence95!.low,x.estimate!.meanConfidence95.low-x.costScenario!.costReturn)
})
test('stale/future quote, insufficient liquidity, missing history and latency fail closed',()=>{
 const f=signalFixture()
 const q=f.current.quotes.I0!
 assert.equal(estimateBistRoundTrip(f.settings.policy,q,101,f.current.input.asOf),null)
 assert.equal(estimateBistRoundTrip(f.settings.policy,q,10,f.current.input.asOf+6000),null)
 assert.equal(estimateBistRoundTrip(f.settings.policy,{...q,availableAt:f.current.input.asOf+1000},10,f.current.input.asOf),null)
 const noQuotes=generateBistSignals({...f.current,quotes:{}},f.history,f.settings)
 assert.ok(noQuotes.rows.every(x=>x.status==='REJECTED'&&x.reasons.includes('UNKNOWN_STALE_OR_ILLIQUID_QUOTE')))
 const thin=generateBistSignals(f.current,f.history.slice(0,2),f.settings)
 assert.ok(thin.rows.every(x=>x.status==='REJECTED'&&x.expectedNetReturn===null))
 // Invalid calendar cannot manufacture future session timing.
 assert.throws(()=>generateBistSignals(f.current,f.history,{...f.settings,calendar:f.settings.calendar.map(s=>({...s,knownAt:at(76)}))}),/calendar/)
 const locked=generateBistSignals(f.current,f.history,{...f.settings,lockedAt:at(78)})
 assert.ok(locked.rows.filter(x=>x.horizon===5).every(x=>x.reasons.includes('HORIZON_CROSSES_LOCKED_BOUNDARY')))
})
test('future factor bars and incomplete calibration do not create candidates',()=>{
 const f=signalFixture(),s=candidateSnapshot(f.current,f.settings)
 const members=f.current.input.members.map(m=>({...m,adjusted:{...m.adjusted!,bars:m.adjusted!.bars.map(b=>b.seq>75?{...b,close:999999,high:999999}:b)}}))
 assert.deepEqual(candidateSnapshot({...f.current,input:{...f.current.input,members}},f.settings),s)
 const missing=f.history.map(x=>({...x,outcomes:x.outcomes.map(o=>({...o,grossReturn:null}))}))
 assert.ok(generateBistSignals(f.current,missing,f.settings).rows.every(x=>x.status==='REJECTED'))
})
test('independent cohort date-weighted mean and embargo, signals distinguish configuration',()=>{
 const f=signalFixture(),r=generateBistSignals(f.current,f.history,f.settings)
 const m=r.models.find(x=>x.strategy==='momentum'&&x.horizon===1)!
 const dates=f.history.filter(x=>m.estimate!.trainingDates.includes(x.session.input.expectedSeq))
 const means=dates.map(x=>{const ids=candidateSnapshot(x.session,f.settings).rows.filter(y=>y.strategy==='momentum'&&y.selected).map(y=>y.instrumentId)
  const labels=x.outcomes.filter(y=>y.horizon===1&&ids.includes(y.instrumentId))
  assert.ok(labels.every(y=>y.knownAt+f.settings.embargoMs<f.current.input.asOf))
  return labels.reduce((a,y)=>a+y.grossReturn!,0)/labels.length
 })
 assert.equal(m.estimate!.gross,means.reduce((a,b)=>a+b,0)/means.length)
 const changed=generateBistSignals(f.current,f.history,{...f.settings,quantity:11})
 assert.notEqual(changed.rows[0]!.id,r.rows[0]!.id)
})
test('entry expiry and delay mismatch do not imply a following-session fill',()=>{
 const f=signalFixture(),late={...f.current,input:{...f.current.input,asOf:f.settings.calendar.find(s=>s.seq===76)!.open-500}}
 const r=generateBistSignals(late,f.history,f.settings)
 assert.ok(r.rows.every(x=>x.status==='REJECTED'&&x.reasons.includes('ENTRY_DELAY_MISMATCH')))
})
