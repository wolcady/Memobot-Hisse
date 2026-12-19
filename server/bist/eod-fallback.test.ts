import test from 'node:test'
import assert from 'node:assert/strict'
import { PitArchive } from './pit-archive.ts'
import type { Entry } from './pit-archive.ts'
import {evaluateFallback,fallbackKey} from './eod-fallback.ts'
import type { Frame } from './eod-fallback.ts'
import type { Bar,Day } from './session-price.ts'
const t=(d:string,h:string)=>new Date(d+'T'+h+':00+03:00').toISOString()
const date='2026-12-18', prev='2026-12-17'
const primary={source:'primary',stream:'intraday',label:'START' as const,delayMs:900000,maxAgeMs:3600000,evidence:'synthetic delay',authorization:'SYNTHETIC_ONLY' as const}
const eod={source:'secondary',stream:'daily',label:'UNKNOWN' as const,delayMs:1800000,maxAgeMs:8*86400000,evidence:'synthetic native publication',authorization:'SYNTHETIC_ONLY' as const}
function schedule(d=date,half=false):Day{return {date:d,state:half?'HALF':'FULL',source:'calendar.fixture',revision:'v1',availableAt:t('2026-12-01','00:00'),observedAt:t('2026-12-01','00:00'),segments:[{start:t(d,'09:40'),end:t(d,'10:00'),kind:'AUCTION'},{start:t(d,'10:00'),end:t(d,half?'12:30':'18:00'),kind:'CONTINUOUS'},{start:t(d,half?'12:30':'18:00'),end:t(d,half?'12:40':'18:10'),kind:'AUCTION'}],finalAt:t(d,half?'12:40':'18:10')}}
const closed=(d:string):Day=>({...schedule(d),state:'CLOSED',segments:[],finalAt:null})
const plus=(s:string,ms:number)=>new Date(Date.parse(s)+ms).toISOString()
const make=(p:typeof primary|typeof eod,start:string,end:string,close=100):Bar=>({instrumentId:'asset',source:p.source,basis:'RAW',currency:'TRY',start,end,availableAt:plus(end,p.delayMs),observedAt:plus(end,p.delayMs+60000),closed:true,open:close,high:close+2,low:close-1,close,volume:10})
const daily=(d:Day)=>make(eod,d.segments[0].start,d.finalAt!)
const slot=(d=date,h1='10:00',h2='10:15')=>make(primary,t(d,h1),t(d,h2))
function setup(fn:(a:PitArchive)=>void){
 const a=new PitArchive(':memory:',[primary,eod].map(p=>({...p,maxRows:100,maxBytes:100000,maxAgeMs:8*86400000})))
 try{fn(a)}finally{a.close()}
}
let serial=0
function add(a:PitArchive,b:Bar,frame:'15m'|'1d',over:Record<string,unknown>={},revision=1){
 const p=frame==='15m'?primary:eod,key=fallbackKey('asset',frame,b.end)
 const entry:Entry={source:p.source,stream:p.stream,kind:'PRICE',key,revision,effectiveAt:b.end,availableAt:b.availableAt,observedAt:b.observedAt,provenance:'fixture',mode:'SYNTHETIC',payload:JSON.stringify({bar:b,native:true,finalized:true,coverageComplete:true,corporateActionsVerified:true,...over})}
 const id='b'+(++serial)
 const r=a.ingest({source:p.source,stream:p.stream,batchId:id,from:a.cursor(p.source,p.stream),next:id,expectedKeys:['PRICE:'+key+':'+revision],entries:[entry]},t('2026-12-21','23:00'),()=>true)
 assert.equal(r.status,'COMMITTED')
}
const input=(frame:Frame='15m',asOf=t(date,'10:31'),days=[schedule(prev),schedule(date)])=>({instrumentId:'asset',frame,asOf,days,primary,eod,basis:'RAW' as const})
test('latest delayed intraday exact slot, actual delay and no execution',()=>setup(a=>{
 add(a,slot(),'15m');const r=evaluateFallback(a,input())
 assert.equal(r.quality,'DELAYED_INTRADAY');assert.equal(r.fixtureSignalEligible,true);assert.equal(r.live,false);assert.equal(r.executionAllowed,false)
 assert.equal(r.nominalDelayMs,900000);assert.equal(r.observedDelayMs,960000);assert.equal(r.sourceAt,t(date,'10:15'));assert.equal(r.lineage[0].revision,1)
}))
test('not yet observed primary cannot leak; independent EOD display only',()=>setup(a=>{
 add(a,slot(),'15m');add(a,daily(schedule(prev)),'1d')
 const r=evaluateFallback(a,input('15m',t(date,'10:30')))
 assert.equal(r.quality,'EOD_ONLY');assert.equal(r.usedFrame,'1d');assert.equal(r.fixtureSignalEligible,false);assert.equal(r.primaryReason,'NO_DATA')
}))
test('missing latest intraday never silently selects earlier bar',()=>setup(a=>{
 add(a,slot(),'15m');add(a,daily(schedule(prev)),'1d')
 const r=evaluateFallback(a,input('15m',t(date,'10:46')))
 assert.equal(r.quality,'EOD_ONLY');assert.equal(r.primaryReason,'NO_DATA');assert.equal(r.bar?.end,schedule(prev).finalAt)
}))
test('stale primary does not become READY',()=>setup(a=>{
 add(a,slot(),'15m');add(a,daily(schedule(prev)),'1d')
 const r=evaluateFallback(a,{...input(),primary:{...primary,maxAgeMs:1}})
 assert.equal(r.quality,'EOD_ONLY');assert.equal(r.primaryReason,'STALE');assert.equal(r.fixtureSignalEligible,false)
}))
test('unknown feed label and source authorization are not bypassed',()=>setup(a=>{
 add(a,daily(schedule(prev)),'1d')
 for(const p of [{...primary,label:'UNKNOWN' as const},{...primary,authorization:'UNKNOWN' as const},{...primary,delayMs:300000}]){
  const r=evaluateFallback(a,{...input(),primary:p});assert.equal(r.reason,'UNVERIFIED');assert.equal(r.bar,null)
 }
 assert.equal(evaluateFallback(a,{...input('1d'),eod:{...eod,authorization:'UNKNOWN'}}).reason,'UNVERIFIED')
}))
test('unverified corporate action, coverage or finalized flag veto',()=>setup(a=>{
 add(a,slot(),'15m',{corporateActionsVerified:false});add(a,daily(schedule(prev)),'1d')
 assert.equal(evaluateFallback(a,input()).reason,'UNVERIFIED')
}))
test('quarantined primary cannot be bypassed by fallback',()=>setup(a=>{
 add(a,daily(schedule(prev)),'1d');a.ingest({source:primary.source,stream:primary.stream,batchId:'bad',from:null,next:'bad',expectedKeys:['PRICE:x:1'],entries:[]},t(date,'19:00'),()=>true)
 assert.equal(evaluateFallback(a,input()).reason,'QUARANTINED')
}))
test('native daily exact session and no prior day substitution after close',()=>setup(a=>{
 add(a,daily(schedule(prev)),'1d')
 assert.equal(evaluateFallback(a,input('1d',t(date,'18:20'))).reason,'NOT_DUE')
 assert.equal(evaluateFallback(a,input('1d',t(date,'19:00'))).reason,'NO_DATA')
 add(a,daily(schedule(date)),'1d')
 const r=evaluateFallback(a,input('1d',t(date,'19:00')));assert.equal(r.quality,'EOD_ONLY');assert.equal(r.fixtureSignalEligible,true)
}))
test('continuous-only or synthetic aggregate is not official EOD',()=>setup(a=>{
 const b=daily(schedule(date));add(a,{...b,start:t(date,'10:00')},'1d',{native:false})
 assert.equal(evaluateFallback(a,input('1d',t(date,'19:00'))).reason,'UNVERIFIED')
}))
test('half-day finalization explicit, not regular market close',()=>setup(a=>{
 const d=schedule(date,true);add(a,daily(d),'1d')
 assert.equal(evaluateFallback(a,input('1d',t(date,'13:00'),[schedule(prev),d])).reason,'NOT_DUE')
 assert.equal(evaluateFallback(a,input('1d',t(date,'13:11'),[schedule(prev),d])).bar?.end,d.finalAt)
}))
test('weekend last known prior session allowed only within source freshness',()=>setup(a=>{
 const d='2026-12-19';add(a,daily(schedule(date)),'1d')
 const i=input('1d',t(d,'12:00'),[schedule(date),closed(d)])
 assert.equal(evaluateFallback(a,i).quality,'EOD_ONLY')
 assert.equal(evaluateFallback(a,{...i,eod:{...eod,maxAgeMs:3600000}}).reason,'STALE')
}))
test('missing, unknown and future calendar never permits fallback',()=>setup(a=>{
 add(a,daily(schedule(prev)),'1d')
 for(const days of [[schedule(prev)],[schedule('2026-12-16'),schedule(date)],[schedule(prev),{...schedule(date),state:'UNKNOWN' as const}],[schedule(prev),{...schedule(date),observedAt:t(date,'20:00')}]]){
  assert.equal(evaluateFallback(a,input('1d',t(date,'10:31'),days)).reason,'CALENDAR_UNKNOWN')
 }
}))
test('PIT revision selection and future revision exclusion',()=>setup(a=>{
 const b=slot();add(a,b,'15m');add(a,{...b,close:101,availableAt:t(date,'10:32'),observedAt:t(date,'10:33')},'15m',{},2)
 assert.equal(evaluateFallback(a,input()).lineage[0].revision,1)
 assert.equal(evaluateFallback(a,input('15m',t(date,'10:33'))).lineage[0].revision,2)
}))
test('FX requested: unknown stale or future observation veto, valid historical quote passes',()=>setup(a=>{
 add(a,slot(),'15m')
 const i=input(),quote={source:'FX.fixture',basis:'MID' as const,date,effectiveAt:t(date,'10:00'),availableAt:t(date,'10:00'),observedAt:t(date,'10:01'),tryPerUsd:50}
 const fx={quotes:[quote],source:quote.source,basis:quote.basis,maxAgeMs:3600000}
 assert.equal(evaluateFallback(a,{...i,fx}).usd,2)
 assert.equal(evaluateFallback(a,{...i,fx:{...fx,maxAgeMs:1}}).reason,'FX_UNAVAILABLE')
 assert.equal(evaluateFallback(a,{...i,fx:{...fx,quotes:[{...quote,observedAt:t(date,'10:20')}]}}).reason,'FX_UNAVAILABLE')
}))
const week=['2026-12-14','2026-12-15','2026-12-16','2026-12-17','2026-12-18','2026-12-19','2026-12-20','2026-12-21']
const weekDays=week.map((d,n)=>n===2||n===5||n===6?closed(d):schedule(d,n===3))
test('completed week only, explicit holiday/half-day and daily lineage',()=>setup(a=>{
 for(const d of weekDays.slice(0,7).filter(x=>x.state!=='CLOSED'))add(a,daily(d),'1d')
 const r=evaluateFallback(a,input('1w',t(week[7],'10:00'),weekDays))
 assert.equal(r.quality,'WEEKLY_EOD');assert.equal(r.fixtureSignalEligible,true);assert.equal(r.lineage.length,4);assert.equal(r.bar?.volume,40)
}))
test('weekly missing session or incomplete calendar veto, no daily substitution',()=>setup(a=>{
 for(const d of weekDays.slice(0,7).filter(x=>x.state!=='CLOSED'&&x.date!==prev))add(a,daily(d),'1d')
 assert.equal(evaluateFallback(a,input('1w',t(week[7],'10:00'),weekDays)).reason,'NO_DATA')
 assert.equal(evaluateFallback(a,input('1w',t(week[7],'10:00'),weekDays.slice(1))).reason,'CALENDAR_UNKNOWN')
}))
test('archive integrity exception and invalid request return explicit unavailable',()=>{
 const fake={read(){throw Error('CHECKSUM_MISMATCH')}}
 assert.equal(evaluateFallback(fake,input()).reason,'UNVERIFIED')
 assert.equal(evaluateFallback(fake,{...input(),instrumentId:''}).reason,'UNVERIFIED')
})

test('configured independent EOD reconciliation exact match or conflict, no blending',()=>{
 const reference={...eod,source:'reference',stream:'reference-daily'}
 const a=new PitArchive(':memory:',[eod,reference].map(p=>({...p,maxRows:100,maxBytes:100000})))
 try{
  const d=schedule(prev),b=daily(d);add(a,b,'1d')
  const i={...input('1d'),eodReference:reference}
  assert.equal(evaluateFallback(a,i).reason,'NO_DATA')
  const key=fallbackKey('asset','1d',b.end), rb={...b,source:reference.source}
  const entry:Entry={source:reference.source,stream:reference.stream,kind:'PRICE',key,revision:1,effectiveAt:rb.end,availableAt:rb.availableAt,observedAt:rb.observedAt,provenance:'reference-fixture',mode:'SYNTHETIC',payload:JSON.stringify({bar:rb,native:true,finalized:true,coverageComplete:true,corporateActionsVerified:true})}
  assert.equal(a.ingest({source:reference.source,stream:reference.stream,batchId:'ref1',from:null,next:'ref1',expectedKeys:['PRICE:'+key+':1'],entries:[entry]},t(date,'19:00'),()=>true).status,'COMMITTED')
  const equal=evaluateFallback(a,i);assert.equal(equal.reconciliation,'MATCHED');assert.equal(equal.lineage.length,2)
  assert.equal(evaluateFallback(a,input('1d')).reconciliation,'SINGLE_SOURCE')
  const changed={...rb,close:101,availableAt:t(prev,'19:00'),observedAt:t(prev,'19:01')}
  const rev={...entry,revision:2,availableAt:changed.availableAt,observedAt:changed.observedAt,payload:JSON.stringify({bar:changed,native:true,finalized:true,coverageComplete:true,corporateActionsVerified:true})}
  assert.equal(a.ingest({source:reference.source,stream:reference.stream,batchId:'ref2',from:'ref1',next:'ref2',expectedKeys:['PRICE:'+key+':2'],entries:[rev]},t(date,'19:00'),()=>true).status,'COMMITTED')
  const conflict=evaluateFallback(a,i);assert.equal(conflict.reason,'EOD_CONFLICT');assert.equal(conflict.bar,null);assert.equal(conflict.fixtureSignalEligible,false)
 }finally{a.close()}
})
test('early publication and incomplete coverage never qualify',()=>setup(a=>{
 const b=slot();add(a,{...b,availableAt:b.end,observedAt:b.end},'15m',{coverageComplete:false})
 assert.equal(evaluateFallback(a,input()).reason,'UNVERIFIED')
}))
