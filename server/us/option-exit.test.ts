import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultUsOptionExitSettings } from '../../shared/us-market.ts'
import type { UsOptionRecommendation } from '../../shared/us-market.ts'
import { newOptionExitPlan,parseOptionExit,exitPolicyKey } from './option-exit.ts'
import { observeOption,parseUsOptionSettings } from './options-strategy.ts'
const opened=Date.parse('2025-11-24T15:30:00Z')
const policy={...defaultUsOptionExitSettings}
function example(p=policy):UsOptionRecommendation{
 const at=new Date(opened).toISOString()
 return {id:'a',at,status:'OPEN',entry:1,stop:0.7,target:1.8,underlyingPrice:100,invalidation:95,contract:{side:'CALL',expiration:'2025-12-19'},optionFeed:'opra',history:[],closedAt:null,exitBid:null,returnPercent:null,exitPlan:newOptionExitPlan({at,stop:0.7},p)} as unknown as UsOptionRecommendation
}
function step(record:UsOptionRecommendation,bid:number,at:number){
 return observeOption(record,{at:new Date(at).toISOString(),bid,ask:bid+0.05},at)
}
test('break-even and trailing stop rise monotonically and actual bid settles gaps',()=>{
 const a=example()
 const b=step(a,1.2,opened+60000)
 assert.equal(b.exitPlan?.activeStop,1);assert.equal(b.exitPlan?.mode,'BREAK_EVEN');assert.equal(b.status,'OPEN')
 const c=step(b,1.5,opened+120000)
 assert.equal(c.exitPlan?.activeStop,1.275);assert.equal(c.exitPlan?.mode,'TRAILING')
 const d=step(c,1.4,opened+180000)
 assert.equal(d.exitPlan?.activeStop,1.275);assert.equal(d.exitPlan?.changes.length,2)
 const e=step(d,1.1,opened+240000)
 assert.equal(e.status,'STOP');assert.equal(e.exitPlan?.reason,'TRAILING_STOP');assert.equal(e.exitBid,1.1)
 assert.equal(e.stop,0.7)
})
test('gap below break-even is a measured loss, not fabricated entry price',()=>{
 const a=step(example(),1.21,opened+60000)
 const b=step(a,0.8,opened+120000)
 assert.equal(b.status,'STOP');assert.equal(b.exitPlan?.reason,'BREAK_EVEN');assert.equal(b.exitBid,0.8)
 assert.ok(b.returnPercent!<0)
 assert.equal(step(b,1.9,opened+180000),b)
})
test('target and existing stop take priority; duplicate/stale quotes never move stops',()=>{
 const a=example()
 assert.equal(step(a,1.9,opened+60000).status,'TARGET')
 assert.equal(step(a,0.6,opened+60000).exitPlan?.reason,'FIXED_STOP')
 const b=step(a,1.3,opened+60000)
 assert.equal(step(b,1.5,opened+60000),b)
 assert.equal(observeOption(b,{at:new Date(opened+120000).toISOString(),bid:1.6,ask:1.7},opened+240000),b)
})
test('time and expiry exits need a fresh quote; missed expiry is unmeasured',()=>{
 const a=example({...policy,maxHoldDays:1})
 const deadline=opened+86400000
 assert.equal(observeOption(a,undefined,deadline),a)
 const timed=step(a,1.1,deadline)
 assert.equal(timed.status,'TIME_EXIT');assert.equal(timed.exitBid,1.1)
 const exp={...example({...policy,maxHoldDays:60}),contract:{...a.contract,expiration:'2025-11-27'}}
 const expires=step(exp,1.05,deadline)
 assert.equal(expires.status,'EXPIRY_EXIT');assert.equal(expires.exitBid,1.05)
 const unknown=observeOption(exp,undefined,Date.parse('2025-11-28T15:30:00Z'))
 assert.equal(unknown.status,'EXPIRED_UNMEASURED');assert.equal(unknown.exitBid,null)
 assert.equal(unknown.exitPlan?.reason,'EXPIRY_UNMEASURED')
})
test('legacy fixed plans are unchanged and policy settings validate and isolate cohorts',()=>{
 const a={...example(),exitPlan:undefined}
 assert.equal(step(a,1.4,opened+60000).exitPlan,undefined)
 assert.equal(step(a,1.1,opened+10*86400000).status,'OPEN')
 assert.deepEqual(parseOptionExit(undefined),policy)
 assert.throws(()=>parseOptionExit({...policy,trailingDistancePercent:0}))
 assert.throws(()=>parseOptionExit({...policy,trailingTriggerPercent:10}))
 assert.notEqual(exitPolicyKey(policy),exitPolicyKey({...policy,maxHoldDays:8}))
 assert.notEqual(exitPolicyKey(policy),exitPolicyKey(undefined))
 const settings={automatic:true,feed:'opra',minDays:3,maxDays:45,maxSpreadPercent:15,stopPercent:30,targetPercent:60}
 assert.throws(()=>parseUsOptionSettings({...settings,exit:{...policy,exitBeforeExpiryDays:3}}))
})
