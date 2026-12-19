import test from 'node:test'
import assert from 'node:assert/strict'
import {UsPitUniverse,nyParts} from './uda-002-universe.ts'
import type {Snapshot,CalendarDay,Asset,Evidence} from './uda-002-universe.ts'
const ev:Evidence={sourceId:'fixture',reference:'https://example.invalid/fixture',eventId:'v1',kind:'SYNTHETIC'}
const at='2026-11-27T20:00:00.000Z', before='2026-11-27T18:00:00.000Z'
const stock:Asset={instrumentId:'old',symbol:'AAA',venue:'NYSE',kind:'STOCK',status:'LISTED'}
const etf:Asset={instrumentId:'etf',symbol:'SPY',venue:'ARCA',kind:'ETF',status:'LISTED'}
const snap=(over:Partial<Snapshot>={}):Snapshot=>({date:'2026-11-27',revision:1,availableAt:before,observedAt:before,evidence:ev,cancelled:false,coverage:'COMPLETE',includesDelisted:true,assets:[stock,etf],proxies:[{indexId:'SP500',instrumentId:'etf'}],...over})
const day=(over:Partial<CalendarDay>={}):CalendarDay=>({date:'2026-11-27',exchange:'NYSE',revision:1,availableAt:'2026-01-01T00:00:00.000Z',observedAt:'2026-01-01T00:00:00.000Z',evidence:ev,cancelled:false,state:'HALF',openUtc:'2026-11-27T14:30:00.000Z',closeUtc:'2026-11-27T18:00:00.000Z',...over})
const build=(s:Snapshot[]=[],d:CalendarDay[]=[])=>new UsPitUniverse(s,d,'SYNTHETIC')
test('separates NYSE/Nasdaq stocks, ARCA ETF and proxy, retains delisted identity',()=>{
 const rows=[stock,etf,{...stock,instrumentId:'nas',symbol:'BBB',venue:'NASDAQ' as const},{...stock,instrumentId:'dl',symbol:'AAA',status:'DELISTED' as const}]
 const u=build([snap({assets:rows})]).universe('2026-11-27',at)
 assert.equal(u.coverage,'COMPLETE');assert.equal(u.listed.length,3);assert.equal(u.delisted[0].instrumentId,'dl');assert.equal(u.proxies[0].instrumentId,'etf')
})
test('future observations, earlier historical date and null availability never invent coverage',()=>{
 const u=build([snap()])
 assert.equal(u.universe('2026-11-26','2026-11-26T20:00:00.000Z').coverage,'UNKNOWN')
 assert.throws(()=>u.universe('2026-11-26',at),/AS_OF_DATE_MISMATCH/)
 assert.equal(u.universe('2026-11-27','2026-11-27T17:00:00.000Z').coverage,'UNKNOWN')
 assert.throws(()=>build([snap({availableAt:null})]),/UNPROVEN_COMPLETE/)
 assert.throws(()=>u.universe('2026-11-28',at),/FUTURE_UNIVERSE/)
})
test('late corrections and cancellation do not rewrite point-in-time snapshots',()=>{
 const u=build([snap(),snap({revision:2,observedAt:at,availableAt:at,assets:[{...stock,status:'DELISTED'},etf]}),snap({revision:3,observedAt:'2026-11-27T21:00:00.000Z',availableAt:at,cancelled:true})])
 assert.equal(u.resolve('AAA','2026-11-27',before).status,'LISTED')
 assert.equal(u.resolve('AAA','2026-11-27',at).status,'ABSENT')
 assert.equal(u.resolve('AAA','2026-11-27','2026-11-27T21:00:00.000Z').status,'UNKNOWN')
})
test('unknown kind or venue degrades coverage, absent from partial remains unknown',()=>{
 const u=build([snap({assets:[stock,etf,{...stock,instrumentId:'u',symbol:'UNK',kind:'UNKNOWN'}]})])
 assert.equal(u.universe('2026-11-27',at).coverage,'PARTIAL');assert.equal(u.resolve('ZZZ','2026-11-27',at).status,'UNKNOWN')
 assert.equal(build([snap({coverage:'PARTIAL',includesDelisted:false})]).universe('2026-11-27',at).survivorshipRisk,true)
})
test('rejects duplicate listed symbol, bogus proxy, revisions and mixed provenance',()=>{
 assert.throws(()=>build([snap({assets:[stock,etf,{...stock,instrumentId:'other'}]})]),/AMBIGUOUS_SYMBOL/)
 assert.throws(()=>build([snap({proxies:[{indexId:'SP500',instrumentId:'old'}]})]),/INVALID_PROXY/)
 assert.throws(()=>build([snap({revision:2})]),/REVISION_CHAIN/)
 assert.throws(()=>new UsPitUniverse([snap()],[]),/PROVENANCE/)
})
test('NY DST winter and summer UTC conversion and explicit exchange-specific full sessions',()=>{
 assert.deepEqual(nyParts('2026-03-06T14:30:00.000Z'),{date:'2026-03-06',time:'09:30:00'})
 assert.deepEqual(nyParts('2026-03-09T13:30:00.000Z'),{date:'2026-03-09',time:'09:30:00'})
 const rows=[day({date:'2026-03-06',state:'FULL',openUtc:'2026-03-06T14:30:00.000Z',closeUtc:'2026-03-06T21:00:00.000Z'}),day({date:'2026-03-09',exchange:'NASDAQ',state:'FULL',openUtc:'2026-03-09T13:30:00.000Z',closeUtc:'2026-03-09T20:00:00.000Z'})]
 const u=build([],rows)
 assert.equal(u.calendar('NYSE','2026-03-06',at).nominalMinutes,390)
 assert.equal(u.calendar('NASDAQ','2026-03-09',at).nominalMinutes,390)
 assert.equal(u.calendar('NYSE','2026-03-09',at).state,'UNKNOWN')
})
test('half session 210 minutes; close is excluded, holiday explicit, missing day unknown',()=>{
 const u=build([],[day(),day({date:'2026-11-26',state:'CLOSED',openUtc:null,closeUtc:null})])
 assert.equal(u.calendar('NYSE','2026-11-27',at).nominalMinutes,210)
 assert.equal(u.classifyCore('NYSE','2026-11-27','2026-11-27T17:59:00.000Z',at),'CORE')
 assert.equal(u.classifyCore('NYSE','2026-11-27','2026-11-27T18:00:00.000Z',at),'OUTSIDE_CORE')
 assert.equal(u.calendar('NYSE','2026-11-26',at).state,'CLOSED')
 assert.equal(u.calendar('NYSE','2026-11-28',at).state,'UNKNOWN')
})
test('rejects wrong DST offset, closed day with session and late observation',()=>{
 assert.throws(()=>build([],[day({openUtc:'2026-11-27T13:30:00.000Z'})]),/NY_LOCAL_CORE/)
 assert.throws(()=>build([],[day({state:'CLOSED'})]),/CLOSED_WITH_SESSION/)
 assert.equal(build([],[day({availableAt:at,observedAt:at})]).calendar('NYSE','2026-11-27',before).state,'UNKNOWN')
})
test('calendar revisions do not backdate unscheduled changes',()=>{
 const u=build([],[day(),day({revision:2,state:'CLOSED',openUtc:null,closeUtc:null,availableAt:at,observedAt:at})])
 assert.equal(u.calendar('NYSE','2026-11-27',before).state,'HALF')
 assert.equal(u.calendar('NYSE','2026-11-27',at).state,'CLOSED')
 assert.equal(u.classifyCore('NYSE','2026-11-27','2026-11-27T17:59:00.000Z',at),'CORE')
})
test('scaled 8500 synthetic securities preserve identities without external mutation',()=>{
 const assets=Array.from({length:8500},(_,i)=>({...stock,instrumentId:'ID'+i,symbol:'A'+i,venue:i%2?'NYSE' as const:'NASDAQ' as const}))
 const s=snap({assets,proxies:[],coverage:'PARTIAL',includesDelisted:false})
 const u=build([s]);s.assets.length=0
 assert.equal(u.universe('2026-11-27',at).listed.length,8500)
})
