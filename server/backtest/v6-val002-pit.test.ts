import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { snapshot, walkForward, combinatorialPurged, OosLock, startFold, advanceFold, finishFold, sealFold, restoreFold, ledgerPart, mergedMetrics, type Sample } from './v6-val002-pit.ts'

const rows=():Sample[]=>Array.from({length:18},(_,i)=>({id:'r'+i,at:100+i*100,featureKnownAt:100+i*100,labelEnd:120+i*100,labelKnownAt:140+i*100,feature:i+1}))
const build=(input=rows(),engine:'BIST'|'US'|'OPT'='BIST')=>snapshot(engine,'a'.repeat(64),3000,input)
const plan=(s=build())=>walkForward(s,'anchored',6,4,14,2)
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex')

test('PIT identity, isolation, immutable snapshot and invalid time veto',()=>{
  const input=rows(),s=build(input)
  input[0]!.feature=999
  assert.equal(s.rows[0]!.feature,1)
  assert.ok(Object.isFrozen(s.rows[0]))
  assert.notEqual(s.hash,build(rows(),'US').hash)
  const late=rows();late[0]!.featureKnownAt=101
  assert.throws(()=>build(late),/PIT/)
  const label=rows();label[0]!.labelKnownAt=3001
  assert.throws(()=>build(label),/PIT/)
  const duplicate=rows();duplicate[1]!.id=duplicate[0]!.id
  assert.throws(()=>build(duplicate),/duplicate/)
  assert.throws(()=>build(rows().reverse()),/PIT/)
})
test('anchored and rolling folds exclude delayed labels and locked OOS',()=>{
  const r=rows();r[4]!.labelKnownAt=750;r[5]!.labelEnd=720;r[5]!.labelKnownAt=740
  r[13]!.labelEnd=1520;r[13]!.labelKnownAt=1540
  const s=build(r),p=plan(s),q=walkForward(s,'rolling',6,4,14,2)
  assert.deepEqual(p.folds[0]!.train,[0,1,2,3])
  assert.deepEqual(p.folds[0]!.purgedTrain,[4,5])
  assert.deepEqual(p.folds[1]!.purgedValidation,[13])
  assert.deepEqual(q.folds[1]!.train,[4,5,6,7,8,9])
  assert.ok(p.folds.every(f=>[...f.train,...f.validation,...f.warmup].every(i=>i<14)))
})
test('same-time knowledge excluded; empty training fails closed',()=>{
  const r=rows();r[5]!.labelKnownAt=700
  assert.ok(!plan(build(r)).folds[0]!.train.includes(5))
  for(let i=0;i<6;i++)r[i]!.labelKnownAt=700
  assert.throws(()=>plan(build(r)),/empty fold/)
})
test('CPCV cardinality, purge and embargo with strictly held-out final OOS',()=>{
  const r=rows();r[2]!.labelEnd=410;r[2]!.labelKnownAt=420
  const s=build(r),p=plan(s),c=combinatorialPurged(s,p,4,2,100)
  assert.equal(c.combinations,6);assert.equal(c.theoreticalPaths,3)
  assert.equal(c.deploymentEligible,false)
  assert.ok(c.splits.some(x=>x.purged.length>0))
  assert.ok(c.splits.some(x=>x.embargoed.length>0))
  for(const x of c.splits){
    assert.ok([...x.test,...x.train,...x.purged,...x.embargoed].every(i=>i<p.lockedStart))
    assert.equal(new Set([...x.test,...x.train,...x.purged,...x.embargoed]).size,14)
    for(const i of x.train)for(const j of x.test){
      assert.ok(s.rows[i]!.labelEnd<s.rows[j]!.at||s.rows[i]!.at>s.rows[j]!.labelEnd)
    }
  }
})
test('single-process OOS lock freezes selection and rejects repeat/foreign access',()=>{
  const s=build(),p=plan(s),o=new OosLock(s,p)
  assert.throws(()=>o.consume('a',s),/locked OOS/)
  assert.throws(()=>o.select('a',[]),/validation proof/)
  o.select('a',p.folds.map(f=>f.id))
  assert.throws(()=>o.select('b',p.folds.map(f=>f.id)),/frozen/)
  assert.throws(()=>o.consume('b',s),/locked OOS/)
  assert.throws(()=>o.consume('a',build(rows(),'US')),/identity/)
  assert.deepEqual(o.consume('a',s),[14,15,16,17])
  assert.throws(()=>o.consume('a',s),/spent/)
})
test('warmup is unscored; every fold partition resumes at exact deterministic state',()=>{
  const s=build(),p=plan(s)
  for(const f of p.folds){
    const init=startFold(s,p,f.id)
    assert.equal(init.scored.length,0)
    const complete=advanceFold(s,p,f.id,init,0,f.validation.length)
    assert.equal(complete.scored[0]!.mean, (s.rows[f.warmup[0]!]!.feature+s.rows[f.warmup[1]!]!.feature)/2)
    for(let cut=1;cut<f.validation.length;cut++){
      const partial=advanceFold(s,p,f.id,init,0,cut)
      const resumed=restoreFold(s,p,f.id,sealFold(partial))
      assert.deepEqual(finishFold(s,p,f.id,advanceFold(s,p,f.id,resumed,cut,f.validation.length)),complete.scored)
    }
  }
})
test('future feature mutation cannot affect earlier fold scores',()=>{
  const s=build(),p=plan(s),r=rows();r[10]!.feature=1e8;r[14]!.feature=-1e8
  const z=build(r),q=plan(z),f=p.folds[0]!,g=q.folds[0]!
  assert.deepEqual(advanceFold(s,p,f.id,startFold(s,p,f.id),0,f.validation.length).scored,
    advanceFold(z,q,g.id,startFold(z,q,g.id),0,g.validation.length).scored)
})
test('intervening purged validation features may warm up but never score',()=>{
  const r=rows();r[11]!.labelEnd=1510;r[11]!.labelKnownAt=1530
  const s=build(r),p=plan(s),f=p.folds[1]!
  assert.deepEqual(f.validation,[10,12,13])
  const scored=finishFold(s,p,f.id,advanceFold(s,p,f.id,startFold(s,p,f.id),0,3))
  assert.deepEqual(scored.map(x=>x.index),[10,12,13])
  assert.equal(scored[1]!.mean,(11+12)/2)
})
test('checkpoint rehash cannot forge prior state; invalid partition and unfinished fold veto',()=>{
  const s=build(),p=plan(s),f=p.folds[0]!,init=startFold(s,p,f.id)
  assert.throws(()=>advanceFold(s,p,f.id,init,1,2),/partition/)
  assert.throws(()=>finishFold(s,p,f.id,init),/incomplete/)
  const partial=advanceFold(s,p,f.id,init,0,1)
  assert.throws(()=>restoreFold(s,p,p.folds[1]!.id,sealFold(partial)),/identity|integrity/)
  partial.previous[0]=999
  assert.throws(()=>restoreFold(s,p,f.id,sealFold(partial)),/checkpoint state/)
})
const ledger=[{id:'a',pnlCents:100,traded:true},{id:'b',pnlCents:-50,traded:true},{id:'c',pnlCents:-200,traded:true},{id:'d',pnlCents:300,traded:true}]
const ids=ledger.map(x=>x.id)
test('merged metrics derived from continuous chronological ledger, not fold averages',()=>{
  const m=mergedMetrics(ids,1000,[ledgerPart(0,1000,ledger.slice(0,2)),ledgerPart(2,1050,ledger.slice(2))])
  assert.deepEqual(m,mergedMetrics(ids,1000,[ledgerPart(0,1000,ledger)]))
  assert.deepEqual(m.equity,[1100,1050,850,1150])
  assert.equal(m.netPnlCents,150);assert.equal(m.profitFactor,1.6)
  assert.equal(m.maxDrawdown,250/1100)
  const r=[100/1000,-50/1100,-200/1050,300/850],mean=r.reduce((a,b)=>a+b,0)/4
  assert.ok(Math.abs(m.sharpePerObservation!-mean/Math.sqrt(r.reduce((a,b)=>a+(b-mean)**2,0)/3))<1e-12)
})
test('missing, overlapping, reordered, capital-reset and corrupt ledger parts fail closed',()=>{
  const a=ledgerPart(0,1000,ledger.slice(0,2))
  assert.throws(()=>mergedMetrics(ids,1000,[a]),/incomplete/)
  assert.throws(()=>mergedMetrics(ids,1000,[a,ledgerPart(2,1000,ledger.slice(2))]),/partition/)
  assert.throws(()=>mergedMetrics(ids,1000,[a,a]),/partition/)
  assert.throws(()=>mergedMetrics(ids,1000,[ledgerPart(0,1000,[...ledger].reverse())]),/out-of-order/)
  a.rows[0]!.pnlCents=1
  assert.throws(()=>mergedMetrics(ids,1000,[a]),/integrity/)
})
test('rehashed noncanonical plan and foreign snapshot rejected',()=>{
  const s=build(),p=plan(s)
  const copy=structuredClone(p);copy.folds[0]!.train.push(14)
  const {hash,...body}=copy;assert.ok(hash)
  copy.hash=digest(body)
  assert.throws(()=>startFold(s,copy,copy.folds[0]!.id),/plan identity/)
  assert.throws(()=>startFold(build(rows(),'OPT'),p,p.folds[0]!.id),/plan identity/)
})
