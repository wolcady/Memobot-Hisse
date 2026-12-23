import test from 'node:test'
import assert from 'node:assert/strict'
import { compareMetaLabels, type MetaLabelInput, type MetaLabelSample } from './v6-prb004-meta-label.ts'
function sample(id:string, engine:MetaLabelSample['engine'], instrumentId:string, i:number, start:number, outcome:0|1):MetaLabelSample {
  const x=(i%20)/10-1
  return {sampleId:id,engine,instrumentId,decisionAt:start+i,labelKnownAt:start+i+1,baseSignal:1,features:[x,(i%3)-1],outcome}
}
function input():MetaLabelInput {
  const fit=Array.from({length:120},(_,i)=>sample(`fit-${i}`,'BIST','AAA',i,100,i%4===0?1:0))
  const holdout=Array.from({length:40},(_,i)=>sample(`hold-${i}`,'BIST','AAA',i,1000,i%4===0?1:0))
  return {engine:'BIST',instrumentId:'AAA',fitAsOf:500,holdoutStart:1000,evaluationAsOf:2000,featureCount:2,fit,holdout,minClassCount:10}
}
test('meta-label fits logistic and RF with imbalance weights and chronological holdout',()=>{
  const result=compareMetaLabels(input())
  assert.equal(result.status,'COMPARISON_READY')
  assert.ok(result.classWeights!.positive>result.classWeights!.negative)
  assert.equal(result.models.logistic!.decisions.length,40)
  assert.equal(result.models.rf!.decisions.length,40)
  assert.ok(Number.isFinite(result.models.logistic!.metrics.brier))
  assert.equal(result.externalChallengers.lightgbm,'NOT_RUN')
})
test('decision policy accepts, rejects or reduces without changing base signal',()=>{
  const x=input();x.acceptThreshold=.5;x.rejectThreshold=.49
  const result=compareMetaLabels(x)
  const rows=Object.values(result.models).flatMap(model=>model!.decisions)
  assert.ok(rows.every(row=>['ACCEPT','REJECT','REDUCE'].includes(row.action)))
  assert.ok(rows.every(row=>row.action!=='REDUCE'||row.sizeMultiplier===.5))
  assert.equal(x.holdout[0].baseSignal,1)
})
test('insufficient minority class abstains and reports counts',()=>{
  const x=input();x.fit=x.fit.map((r,i)=>({...r,outcome:i===0?1:0}))
  const result=compareMetaLabels(x)
  assert.equal(result.status,'ABSTAIN_INSUFFICIENT_CLASS')
  assert.equal(result.classCounts.positive,1)
  assert.deepEqual(result.models,{})
})
test('rejects leakage, overlap, cross-engine and instrument-mixed rows',()=>{
  for(const change of [
    (x:MetaLabelInput)=>{x.fit=x.fit.map((r,i)=>i===0?{...r,labelKnownAt:999}:r)},
    (x:MetaLabelInput)=>{x.holdout=x.holdout.map((r,i)=>i===0?{...r,decisionAt:999}:r)},
    (x:MetaLabelInput)=>{x.holdout=x.holdout.map((r,i)=>i===0?{...r,engine:'US'}:r)},
    (x:MetaLabelInput)=>{x.holdout=x.holdout.map((r,i)=>i===0?{...r,instrumentId:'BBB'}:r)},
  ]){const x=input();change(x);assert.equal(compareMetaLabels(x).status,'ABSTAIN_INVALID_SPLIT')}
})
test('deterministic forest and invalid partition are stable',()=>{
  const x=input();assert.deepEqual(compareMetaLabels(x),compareMetaLabels(x))
  x.holdout=x.fit.slice(0,10);assert.equal(compareMetaLabels(x).status,'ABSTAIN_INVALID_SPLIT')
})
