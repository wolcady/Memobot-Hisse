import assert from 'node:assert/strict'
import test from 'node:test'
import { monitorStore } from '../monitor/store.ts'
import { renderPicture } from '../research/picture.ts'
import { mkdtempSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('delivery persists, claims once, retries at due time and retains success',t=>{
  const dir=mkdtempSync(join(tmpdir(),'memo-'))
  const file=join(dir,'db')
  let store=monitorStore(file)
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true})})
  store.alerts.enqueue('a','chat',1,{text:'test'})
  assert.equal(store.alerts.next('chat',1)?.notice?.text,'test')
  assert.equal(store.alerts.next('chat',1),undefined)
  store.alerts.finish('a',2,'RETRY','offline',10)
  store.close()
  store=monitorStore(file)
  assert.equal(store.alerts.next('chat',9),undefined)
  assert.equal(store.alerts.next('chat',10)?.attempts,1)
  store.alerts.finish('a',11,'SENT')
  store.alerts.enqueue('a','chat',12,{text:'test'})
  assert.equal(store.alerts.status().pending,0)
  assert.equal(store.alerts.status().sent?.at,11)
})
test('local PNG renderer produces a real picture',async()=>{
  const bytes=await renderPicture(JSON.stringify({symbol:'TEST'}))
  assert.equal(bytes.subarray(1,4).toString(),'PNG')
})

import { measureForwardHorizons } from '../research/forward-horizons.ts'
import { sessionBounds, baseCandleMs } from '../backtest/replay-bars.ts'
import {advance,initialState} from '../research/tracking.ts'
import {defaults,preferences} from '../../shared/research.ts'
import {competing,performance} from '../research/model.ts'
import {sameSlotVolume,technical} from '../research/technical.ts'
import {startResearch} from '../research/runtime.ts'
import {cache,history} from '../research/storage.ts'
import {adjacentSession} from '../monitor/calendar.ts'
import type {MonitorCandidate} from '../../shared/monitor.ts'
import type {DailyBar} from '../monitor/source.ts'

const day='2026-12-03'
const at=(s:string)=>day+'T'+s+':00.000Z'
const candidate={symbol:'TEST',name:'Test',decision_id:'test-decision',signal_id:day+'/TEST',fundamentalScore:80,technicalScore:80,combinedScore:80,
 fundamentalQuarter:'2026-09',sector:'Sanayi',reasons:['Test gerekçesi'],price:100,priceAt:at('07:00'),entry:100,target:110,stop:95,publishedAt:at('07:15')} satisfies MonitorCandidate
const bar=(start:string,end:string,o=100,h=104,l=99,c=102)=>({start:at(start),closedAt:at(end),observedAt:at(end),open:o,high:h,low:l,close:c,volume:300})
const bars:DailyBar[]=[]
for(let d=adjacentSession(day,-1)?.date,i=0;d&&i<85;d=adjacentSession(d,-1)?.date,i++){
 const price=100-i*.4+Math.sin(i)*2
 bars.unshift({date:d,open:price-.5,close:price,high:price+1.5,low:price-1.5,volume:1000+i*12})
}
test('tracking skips partial signal bars, waits for missing candles, and quarantines simultaneous hits',()=>{
 const s=initialState(),p=defaults,c=candidate
 assert.equal(advance(s,c,p,3,bar('07:00','07:15')),s)
 const miss=advance(s,c,p,3,bar('07:30','07:45'))
 assert.equal(miss.status,'DATA')
 assert.equal(miss.through,null)
 const entered=advance(miss,c,p,3,bar('07:15','07:30'))
 assert.equal(entered.status,'ACTIVE')
 const dual=advance(entered,c,p,3,bar('07:30','07:45',102,113,91,100))
 assert.equal(dual.status,'AMBIGUOUS')
 assert.equal(dual.net,null)
 const gap=advance(entered,c,p,3,bar('07:30','07:45',90,103,90,102))
 assert.equal(gap.exit,90)
 assert.equal(gap.status,'STOP')
 assert.ok(Math.abs(gap.net!+10.2)<1e-9)
})
test('censoring and probability mass are consistent; unclosed signals do not enter calibration',()=>{
 const samples=Array.from({length:30},(_,i)=>({days:2,event:(i<9?'target':i<15?'stop':'censored') as 'target'|'stop'|'censored',returns:[0,i<9?5:-3]}))
 const p=competing(samples,20,2,.2)
 assert.equal(p.point.target,.3)
 assert.equal(p.point.stop,.2)
 assert.ok(Math.abs(p.point.remaining!-.5)<1e-12)
 assert.ok(Math.abs(p.point.target!+p.point.stop!+p.point.remaining!-1)<1e-12)
 assert.equal(competing(samples,31,2,0).point.target,null)
 const m=performance([{status:'DATA',net:null,gross:null,sessions:1,predicted:3,probability:.9,mfe:null,mae:null}])
 assert.equal(m.scored,0);assert.equal(m.brier,null)
})
test('technical and same-slot volume preserve unavailable data',()=>{
 const t=technical(bars,defaults)
 assert.ok(t?.atr)
 assert.equal(t?.date,'2026-12-02')
 assert.equal(technical(bars.slice(0,4),defaults),null)
 const a=bar('07:00','07:15')
 assert.equal(sameSlotVolume([[a],[{...a,volume:600}]],1),2)
 assert.equal(sameSlotVolume([[{...a,volume:null}],[a]],1),null)
 assert.throws(()=>preferences({...defaults,volumeBands:'1,0,2,3,4'}))
})
test('predictions recover from database with original settings, events, exits and chart',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'memo-research-')),file=join(dir,'store.sqlite')
 let store=monitorStore(file)
 t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true})})
 let clock=Date.parse(at('07:05')),tape:ReturnType<typeof bar>[]=[]
 const start=()=>startResearch({monitor:{store,telegram:undefined,busy:()=>false},source:{async connect(){throw Error('offline')}},
  candles:()=>({TEST:tape}),clock:()=>clock,auto:false})
 let engine=start()
 store.transaction(()=>cache(store.open(),new Map([['TEST',bars]]),at('07:05')))
 assert.equal(history(store.open(),'TEST','2026-12-02',at('07:00')).length,0)
 const book={date:day,lastScanAt:at('07:15'),sample:1,tracked:{TEST:{candidate,observedAt:null,modelEntry:null,activatedAt:null,exit:null}},
  active:{TEST:candidate},evaluations:[],coverage:null}
 store.saveBook(book)
 clock=Date.parse(at('07:16'));engine.track(true)
 const initial=engine.view().predictions[0]
 assert.equal(initial.original.retrospective,false)
 assert.equal(initial.state.status,'WAITING')
 const initialChart=engine.chart(initial.id,false)
 assert.ok(initialChart)
 await engine.stop();store.close()
 store=monitorStore(file);engine=start()
 store.alerts.save({...defaults,feeBps:50})
 tape=[bar('07:15','07:30'),bar('07:30','07:45',104,111,102,109)]
 clock=Date.parse(at('07:46'));engine.track(true);engine.track(true)
 const result=engine.view()
 assert.equal(result.predictions[0].state.status,'TARGET')
 assert.equal(result.predictions[0].original.settings.feeBps,10)
 assert.equal(result.events.filter(e=>e.kind==='TARGET').length,1)
 assert.equal(result.events.filter(e=>e.kind==='ENTRY').length,1)
 assert.equal(engine.chart(initial.id,false),initialChart)
 assert.ok(engine.chart(initial.id,true))
 await engine.stop()
})
test('Excel renderer emits a spreadsheet',async()=>{
 const bytes=await renderPicture(JSON.stringify([['Hisse','Fiyat'],['TEST',123]]),'xlsx')
 assert.equal(bytes.subarray(0,2).toString(),'PK')
})


test('forward horizons share the same entry and never use late or missing candles', () => {
  const sessions = [day]
  for (let i = 1; i < 20; i++) sessions.push(adjacentSession(sessions.at(-1)!, 1)!.date)
  const candleSet = (date: string) => {
    const slot = sessionBounds(date)!
    return Array.from({length:(slot.end-slot.open)/baseCandleMs}, (_,i) => {
      const start = slot.open + i * baseCandleMs
      return { start:new Date(start).toISOString(), closedAt:new Date(start+baseCandleMs).toISOString(),
        observedAt:new Date(start+baseCandleMs+1).toISOString(), open:100, high:101, low:99, close:100, volume:10000 }
    })
  }
  const prediction = { symbol: candidate.symbol,
    original: { candidate, created: at('07:15'), retrospective: false, settings: { ...defaults, entryMode: 'FIRST' as const } } }
  const cutoff = sessions.at(-1)! + 'T16:15:00.000Z'
  const prices = { candles: (_:string, date:string) => candleSet(date), close: () => 100 }
  const comparison = measureForwardHorizons(prediction, cutoff, prices)
  assert.equal(comparison.kind, 'FORWARD')
  if (comparison.kind !== 'FORWARD') return
  assert.equal(comparison.paired,true)
  assert.deepEqual(comparison.states.map(row => [row.sessions,row.status]), [[10,'TIMEOUT'],[15,'TIMEOUT'],[20,'TIMEOUT']])
  assert.equal(new Set(comparison.states.map(row=>row.entryAt)).size,1)
  const incomplete = measureForwardHorizons(prediction, cutoff, { ...prices, candles:(_,date) => date===sessions[2] ? [] : candleSet(date) })
  assert.equal(incomplete.kind, 'FORWARD')
  if(incomplete.kind==='FORWARD') assert.equal(incomplete.states.every(row=>row.status==='DATA'),true)
  const after = measureForwardHorizons({ ...prediction, original: { ...prediction.original, created:at('07:16') } }, cutoff, prices)
  assert.equal(after.kind,'LATE_FORECAST')
})
