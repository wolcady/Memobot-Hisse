import assert from 'node:assert/strict'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { evaluateLearningCohorts,optionLearningView,recordLearningOutcome,optionLearningVersion,type LearningSample } from './option-learning.ts'
import type { UsOptionLearningFeatures,UsOptionRecommendation } from '../../shared/us-market.ts'
import { usOptionSchema } from './options-ledger.ts'
const now=Date.parse('2026-12-08T20:00:00Z'),day=86400000
const features:UsOptionLearningFeatures={baseKey:'base-opra',cohortKey:'trend-call-opra',strategy:'OPT_TREND',side:'CALL',feed:'opra',stockFeed:'iex',dteBand:'SHORT',deltaBand:'HIGH',volatility:'NOT_ELEVATED',regime:'TREND'}
function sample(i:number,win:boolean,f=features):LearningSample{
 const at=now-(180-i)*day
 return {id:String(i)+'/'+f.cohortKey,at:new Date(at).toISOString(),closedAt:new Date(at+3600000).toISOString(),features:f,netPnlUsd:win?20:-10,netReturnPercent:win?10:-5}
}
test('empty and small cohorts never claim validated advantage',()=>{
 assert.deepEqual(evaluateLearningCohorts([],now),[])
 const result=evaluateLearningCohorts(Array.from({length:10},(_,i)=>sample(i,true)),now)[0]
 assert.equal(result.status,'COLLECTING');assert.equal(result.samples,10);assert.equal(result.holdout,0)
})
test('walk-forward cohorts distinguish persistent net wins and losses with same-policy baseline',()=>{
 const weaker={...features,cohortKey:'momentum-call-opra',strategy:'OPT_MOMENTUM' as const}
 const rows=[...Array.from({length:100},(_,i)=>sample(i,i%10!==0)),...Array.from({length:100},(_,i)=>sample(i,i%10===0,weaker))]
 const result=evaluateLearningCohorts(rows,now)
 const good=result.find(c=>c.features.cohortKey===features.cohortKey)!,bad=result.find(c=>c.features.cohortKey===weaker.cohortKey)!
 assert.equal(good.status,'REVIEW_POSITIVE');assert.ok(good.modelBrier!+.005<good.baselineBrier!);assert.ok(good.wilsonLowerPercent>50)
 assert.equal(bad.status,'REVIEW_NEGATIVE');assert.ok(bad.meanNetReturnPercent<0)
})
test('future, duplicate and overlapping outcomes cannot leak into walk-forward evaluation',()=>{
 const rows=Array.from({length:60},(_,i)=>({...sample(i,true),closedAt:new Date(now-day).toISOString()}))
 const result=evaluateLearningCohorts([...rows,{...sample(99,true),closedAt:new Date(now+day).toISOString()},sample(101,true),sample(101,true)],now)[0]
 assert.equal(result.samples,60);assert.equal(result.holdout,0);assert.equal(result.status,'COLLECTING')
})
test('separate feed and policy baselines cannot borrow confidence',()=>{
 const other={...features,baseKey:'base-indicative',cohortKey:'trend-call-indicative',feed:'indicative' as const}
 const result=evaluateLearningCohorts([...Array.from({length:60},(_,i)=>sample(i,true)),...Array.from({length:5},(_,i)=>sample(i,false,other))],now)
 assert.equal(result.find(c=>c.features.feed==='indicative')?.samples,5)
 assert.equal(result.find(c=>c.features.feed==='indicative')?.status,'COLLECTING')
})
test('only verified trace outcomes enter learning, duplicate rejection persists, old records remain excluded',()=>{
 const d=new DatabaseSync(':memory:')
 try{
 d.exec(usOptionSchema)
 const closedAt=new Date(now-day).toISOString()
 const old={id:'legacy',status:'TARGET',closedAt,optionFeed:'opra'} as UsOptionRecommendation
 d.prepare('INSERT INTO us_option_records(id,watch_key,at,status,value) VALUES (?,?,?,?,?)').run(old.id,old.id,new Date(now-2*day).toISOString(),old.status,JSON.stringify(old))
 recordLearningOutcome(d,old,now)
 assert.equal(optionLearningView(d,now).legacyUnverified,1)
 d.prepare('INSERT INTO us_option_replay_entries(record_id,version,value) VALUES (?,?,?)').run('bad','option-trace-v1','{}')
 const bad={...old,id:'bad'}
 recordLearningOutcome(d,bad,now);recordLearningOutcome(d,bad,now)
 assert.equal(optionLearningView(d,now).rejected,1)
 const verified=sample(0,true)
 d.prepare('INSERT INTO us_option_learning(record_id,version,closed_at,status,value) VALUES (?,?,?,?,?)').run(verified.id,optionLearningVersion,verified.closedAt,'VERIFIED',JSON.stringify(verified))
 const view=optionLearningView(d,now);assert.equal(view.verified,1);assert.equal(view.mode,'SHADOW');assert.equal(view.cohorts[0].samples,1)
 }finally{d.close()}
})
