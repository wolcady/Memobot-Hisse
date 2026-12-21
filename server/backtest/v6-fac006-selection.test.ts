import test from 'node:test'
import assert from 'node:assert/strict'
import {snapshot,walkForward} from './v6-val002-pit.ts'
import {evaluateRegimePolicies,type Observation,type SelectionSpec,type WeightPolicy} from './v6-fac006-selection.ts'
function fixture(){
 const rows=Array.from({length:16},(_,i)=>({id:'s'+i,at:10+i*10,featureKnownAt:10+i*10,labelEnd:11+i*10,labelKnownAt:12+i*10,feature:i}))
 const snap=snapshot('BIST','a'.repeat(64),200,rows)
 const plan=walkForward(snap,'anchored',4,2,10,1)
 const outcomes:Observation[]=Array.from({length:12},(_,k)=>{
  const i=k+4,calm=i%2===0
  return {sampleId:'s'+i,engine:'BIST',market:'BIST',feed:'synthetic',currency:'TRY',interval:'1d',priceBasis:'RAW',strategyId:'S01',strategyVersion:'V1',side:'LONG',regime:calm?'CALM':'STRESS',regimeKnownAt:10+i*10,forwardReturnPct:calm?1:-1,costPct:.1}
 })
 const spec:SelectionSpec={engine:'BIST',market:'BIST',feed:'synthetic',currency:'TRY',interval:'1d',priceBasis:'RAW',strategyId:'S01',strategyVersion:'V1',regimes:['CALM','STRESS'],policyFrozenAt:20,minValidationObservations:6,minValidationFolds:3,minPositiveFoldFraction:.8,minMeanGainPct:.01,minOosObservations:6,oosBlockCount:3}
 const policies:WeightPolicy[]=[{id:'baseline',mode:'BASELINE',weights:{}},{id:'soft',mode:'SOFT',weights:{CALM:1,STRESS:.5}},{id:'hard',mode:'HARD_VETO',weights:{CALM:1,STRESS:0}}]
 return {snap,plan,spec,policies,outcomes}
}
test('FAC-006 selects only from canonical purged validation folds and reports holdout separately',()=>{
 const x=fixture(),r=evaluateRegimePolicies(x.snap,x.plan,x.spec,x.policies,x.outcomes)
 assert.equal(r.selectedPolicyId,'hard');assert.equal(r.selectionSource,'VALIDATION_ONLY');assert.equal(r.oos.status,'COMPLETE')
 assert.ok(r.validation.candidates.find(c=>c.policyId==='hard')!.eligible)
 assert.equal(r.oos.selectedPolicyId,'hard');assert.equal(r.oos.blocks.length,3)
})
test('FAC-006 changing final OOS returns cannot change the validation-selected policy',()=>{
 const x=fixture(),a=evaluateRegimePolicies(x.snap,x.plan,x.spec,x.policies,x.outcomes)
 const changed=x.outcomes.map(o=>Number(o.sampleId.slice(1))>=10?{...o,forwardReturnPct:-100}:o)
 const b=evaluateRegimePolicies(x.snap,x.plan,x.spec,x.policies,changed)
 assert.equal(a.selectedPolicyId,b.selectedPolicyId)
 assert.notEqual(a.oos.gainPct,b.oos.gainPct)
})
test('FAC-006 retains baseline when validation improvement is unstable across folds',()=>{
 const x=fixture()
 const changed=x.outcomes.map(o=>o.sampleId==='s9'?{...o,forwardReturnPct:1}:o)
 const r=evaluateRegimePolicies(x.snap,x.plan,x.spec,x.policies,changed)
 assert.equal(r.selectedPolicyId,'baseline')
 assert.equal(r.selectionStatus,'BASELINE_RETAINED')
})
test('FAC-006 future or unknown regimes fail closed at zero weight',()=>{
 const x=fixture()
 const changed=x.outcomes.map(o=>o.sampleId==='s10'?{...o,regimeKnownAt:111}:o)
 const r=evaluateRegimePolicies(x.snap,x.plan,x.spec,x.policies,changed)
 assert.equal(r.selectedPolicyId,'hard')
 assert.equal(r.oos.blocks[0]!.candidateMeanNetPct,0)
})
test('FAC-006 marks missing final holdout observations incomplete without changing selection',()=>{
 const x=fixture(),partial=x.outcomes.filter(o=>o.sampleId!=='s15')
 const r=evaluateRegimePolicies(x.snap,x.plan,x.spec,x.policies,partial)
 assert.equal(r.selectedPolicyId,'hard');assert.equal(r.oos.status,'INCOMPLETE');assert.equal(r.oos.missing,1)
 assert.equal(r.oos.gainPct,null)
})
test('FAC-006 rejects mixed markets, cross-engine strategy IDs, noncanonical folds and nonbinary vetoes',()=>{
 const x=fixture()
 assert.throws(()=>evaluateRegimePolicies(x.snap,x.plan,x.spec,x.policies,x.outcomes.map(o=>o.sampleId==='s4'?{...o,market:'US'}:o)),/mixed namespace/)
 const badPlan={...x.plan,lockedStart:9}
 assert.throws(()=>evaluateRegimePolicies(x.snap,badPlan,x.spec,x.policies,x.outcomes),/noncanonical/)
 const badPolicies=[x.policies[0]!,x.policies[1]!,{id:'bad',mode:'HARD_VETO' as const,weights:{CALM:.5,STRESS:0}}]
 assert.throws(()=>evaluateRegimePolicies(x.snap,x.plan,x.spec,badPolicies,x.outcomes),/hard veto must be binary/)
})
