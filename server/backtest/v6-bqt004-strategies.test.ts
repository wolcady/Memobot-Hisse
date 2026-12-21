import test from 'node:test'
import assert from 'node:assert/strict'
import {benchmarkStrategies,strategyScores} from './v6-bqt004-strategies.ts'
import {data,settings} from './v6-bqt004-fixture.ts'
import {at} from './v6-bqt002-fixture.ts'
test('four rules, deterministic results, long only and real VAL003 constraints',()=>{
 const r=benchmarkStrategies(data(),settings);assert.equal(r.hash,benchmarkStrategies(data(),settings).hash)
 assert.equal(r.results.length,4);assert.equal(r.pairs.executable,false)
 for(const s of r.results){assert.ok(s.filled>0);assert.ok(s.fees>0);assert.ok(s.filled<=s.requested);assert.ok(s.details.every(d=>d.cash>=0&&Object.values(d.positions).every(q=>q>=0)));assert.ok(s.details[0]!.filled<=settings.topK*100);assert.equal(s.details.length,8);assert.equal(Object.keys(s.regimes).length,2)}
})
test('PIT event unavailable before publication; expires; forecast cannot be hindsight',()=>{
 const d=data();assert.equal(strategyScores(d[0]!,0).rows.find(r=>r.id==='I1')!.scores.earningsDrift,null)
 assert.equal(strategyScores(d[5]!,0).rows.find(r=>r.id==='I0')!.scores.earningsDrift,null)
 const s=d[0]!;assert.throws(()=>strategyScores({...s,earnings:s.earnings.map(e=>({...e,forecastKnownAt:e.publishedAt}))},0),/earnings chronology/)
})
test('future price perturbation does not affect earlier scores or order sizing',()=>{
 const d=data(),s=d[0]!,r=strategyScores(s,0)
 const changed={...s,input:{...s.input,members:s.input.members.map(m=>({...m,adjusted:{...m.adjusted!,bars:m.adjusted!.bars.map(b=>b.seq>20?{...b,close:99999,high:99999}:b)}}))}}
 assert.deepEqual(strategyScores(changed,0),r)
})
test('locked boundary, simultaneous quotes and missing held marks fail closed',()=>{
 const d=data();assert.throws(()=>benchmarkStrategies(d,{...settings,lockedAt:at(28)}),/locked exclusion/)
 const bad=d.map((s,i)=>i===1?{...s,quotes:Object.fromEntries(Object.entries(s.quotes).map(([k,q])=>[k,{...q,observedAt:at(20)}]))}:s)
 assert.throws(()=>benchmarkStrategies(bad,settings),/next-session/)
 const missing=d.map((s,i)=>i===2?{...s,input:{...s.input,members:s.input.members.map(m=>({...m,raw:{...m.raw,bars:m.raw.bars.filter(b=>b.seq!==22)}}))}}:s)
 assert.throws(()=>benchmarkStrategies(missing,settings),/missing PIT raw close/)
})
test('liquidity floor and no execution quotes cannot create fills',()=>{
 const r=benchmarkStrategies(data(),{...settings,minNotionalTRY:1e12});assert.ok(r.results.every(s=>s.filled===0&&s.metrics.netPnl===0))
 const r2=benchmarkStrategies(data().map(s=>({...s,quotes:{}})),settings);assert.ok(r2.results.every(s=>s.filled===0&&s.metrics.netPnl===0))
})
test('independent first momentum period accounting, cost and next session sizing',()=>{
 const d=data(),r=benchmarkStrategies(d,settings).results.find(x=>x.id==='momentum')!
 const p=r.details[0]!,q=d[1]!.quotes
 assert.deepEqual(p.selected,['I5','I4'])
 let cash=settings.initialCashMinor,fees=0,marked=0
 for(const id of p.selected){
  const quote=q[id]!,qty=100,px=Math.ceil(quote.askMinor*1.001)
  const notional=qty*px,commission=Math.ceil(notional*5/10000)
  const fee=commission+Math.ceil(notional/10000)+Math.ceil(commission*10/10000)
  fees+=fee;cash-=notional+fee
  marked+=qty*d[1]!.input.members.find(m=>m.instrumentId===id)!.raw.bars[21]!.close*100
 }
 assert.equal(p.cash,cash);assert.equal(p.fees,fees);assert.equal(p.equity,cash+marked)
 const less=benchmarkStrategies(d,{...settings,policy:{...settings.policy,commissionBps:0,exchangeFeeBps:0,commissionTaxBps:0,minCommissionMinor:0,slippageBps:0}})
 assert.ok(less.results.find(x=>x.id==='momentum')!.details[0]!.equity>p.equity)
})
test('pair research uses only first PIT snapshot and never produces executable pair orders',()=>{
 const r=benchmarkStrategies(data(),settings)
 assert.equal(r.pairs.diagnostics.length,15)
 assert.ok(r.pairs.diagnostics.every(p=>p.cointegration==='NOT_TESTED'&&Number.isFinite(p.hedgeRatio)))
 assert.equal(r.pairs.historyEnd,data()[0]!.input.asOf)
 assert.equal(r.pairs.executable,false)
})
