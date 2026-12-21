import test from 'node:test'
import assert from 'node:assert/strict'
import {scoreUsFactors} from './v6-uqt002-us-factors.ts'
import {SecPitArchive} from '../us/uda-004-sec-pit.ts'
import type {Series} from './v6-fac001-factors.ts'
const bars=(mult:number)=>Array.from({length:21},(_,i)=>({seq:i,at:i+1,knownAt:i+1,open:100+i*mult,high:101+i*mult,low:99+i*mult,close:100+i*mult,volume:1000}))
const series=(symbol:string,mult:number):Series=>({engine:'US',symbol,feed:'fixture',currency:'USD',interval:'1d',priceBasis:'RAW',bars:bars(mult)})
test('US factor research preserves V5 baseline and blocks activation',()=>{
 const archive=new SecPitArchive([],[],[],'SYNTHETIC')
 const members=['AAA','BBB'].map((symbol,i)=>({instrumentId:'id-'+symbol,symbol,sector:'Technology',series:series(symbol,i+1),benchmark:series('SPY',1),legacyV5Score:70+i,facts:{}}))
 const result=scoreUsFactors({archive,members,asOf:21,asOfIso:'2026-12-21T00:00:00Z',feed:'fixture',sourceHash:'a'.repeat(64)})
 assert.deepEqual(result.legacyV5Baseline,{AAA:70,BBB:71})
 assert.equal(result.activation,'DISABLED')
 assert.equal(result.orders,'DISABLED')
 assert.ok(result.analyses.momentum20)
})
test('incomplete/mixed US factor cohort fails closed',()=>{
 const archive=new SecPitArchive([],[],[],'SYNTHETIC')
 const member={instrumentId:'x',symbol:'X',sector:null,series:series('X',1),benchmark:series('SPY',1),legacyV5Score:null,facts:{}}
 assert.throws(()=>scoreUsFactors({archive,members:[member],asOf:21,asOfIso:'2026-12-21T00:00:00Z',feed:'fixture',sourceHash:'b'.repeat(64)}),/INVALID_UNIVERSE/)
 assert.throws(()=>scoreUsFactors({archive,members:[member,{...member,instrumentId:'y',symbol:'Y',series:{...series('Y',1),feed:'other'}}],asOf:21,asOfIso:'2026-12-21T00:00:00Z',feed:'fixture',sourceHash:'b'.repeat(64)}),/COHORT_MISMATCH/)
})
