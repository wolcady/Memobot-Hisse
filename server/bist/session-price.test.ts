import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyLabel,intraday,daily,weekly,usdClose } from './session-price.ts'
import type {Day,Bar,Fx} from './session-price.ts'
const t=(d:string,h:string)=>new Date(d+'T'+h+':00+03:00').toISOString()
const date='2026-12-14', asOf=t(date,'19:00')
const feed={source:'fixture',label:'START' as const,delayMs:900_000,evidence:'synthetic contract'}
const schedule=(d=date,half=false):Day=>({
 date:d,state:half?'HALF':'FULL',source:'BIST fixture',revision:'1',
 availableAt:t('2026-10-01','00:00'),observedAt:t('2026-10-01','00:00'),
 segments:[{start:t(d,'09:40'),end:t(d,'10:00'),kind:'AUCTION'},
 {start:t(d,'10:00'),end:t(d,half?'12:30':'18:00'),kind:'CONTINUOUS'},
 {start:t(d,half?'12:30':'18:00'),end:t(d,half?'12:40':'18:10'),kind:'AUCTION'}],
 finalAt:t(d,half?'12:40':'18:10')
})
const bar=(start:string,end:string,n=100):Bar=>({instrumentId:'asset',source:feed.source,basis:'RAW',currency:'TRY',start,end,
 availableAt:new Date(Date.parse(end)+900_000).toISOString(),observedAt:new Date(Date.parse(end)+900_000).toISOString(),
 closed:true,open:n,high:n+2,low:n-1,close:n+1,volume:10})
const bars=(d:Day)=>{const s=d.segments[1];return Array.from({length:(Date.parse(s.end)-Date.parse(s.start))/900000},(_,i)=>bar(new Date(Date.parse(s.start)+i*900000).toISOString(),new Date(Date.parse(s.start)+(i+1)*900000).toISOString(),100+i))}
const closed=(d:string):Day=>({...schedule(d),state:'CLOSED',segments:[],finalAt:null})
const eod=(d:Day)=>bar(d.segments[0].start,d.finalAt!)
test('18:00 start is auction/mixed, end is continuous, unknown stays unknown',()=>{
 const d=schedule()
 assert.equal(classifyLabel(t(date,'18:00'),feed,d,asOf).status,'AUCTION_OR_MIXED')
 assert.equal(classifyLabel(t(date,'18:00'),{...feed,label:'END'},d,asOf).status,'CONTINUOUS')
 assert.equal(classifyLabel(t(date,'18:00'),{...feed,label:'UNKNOWN'},d,asOf).status,'UNKNOWN_LABEL')
 assert.equal(classifyLabel(t(date,'09:45'),feed,d,asOf).status,'AUCTION_OR_MIXED')
})
test('full day 32 / 16 / 8 / 2 complete periods with OHLCV',()=>{
 const d=schedule(),r=bars(d)
 for(const [frame,count] of [[15,32],[30,16],[60,8],[240,2]] as const){
  const v=intraday(d,r,feed,frame,asOf);assert.equal(v.length,count);assert.ok(v.every(x=>x.status==='READY'))
 }
 const b=intraday(d,r,feed,30,asOf)[0].bar!
 assert.deepEqual([b.open,b.high,b.low,b.close,b.volume],[100,103,99,102,20])
})
test('half day no fabricated partial 4h or 1h',()=>{
 const d=schedule(date,true),r=bars(d)
 assert.equal(intraday(d,r,feed,15,asOf).length,10)
 assert.deepEqual(intraday(d,r,feed,60,asOf).map(x=>x.status),['READY','READY','SHORT_SEGMENT'])
 assert.equal(intraday(d,r,feed,240,asOf)[0].status,'SHORT_SEGMENT')
})
test('holiday and unknown or future calendar fail closed',()=>{
 assert.deepEqual(intraday(closed(date),[],feed,15,asOf),[])
 assert.throws(()=>intraday({...schedule(),state:'UNKNOWN'},[],feed,15,asOf),/CALENDAR_UNVERIFIED/)
 assert.throws(()=>intraday({...schedule(),observedAt:t(date,'20:00')},[],feed,15,asOf),/CALENDAR_UNVERIFIED/)
})
test('missing slot and delayed not due are distinct',()=>{
 const d=schedule(),r=bars(d)
 assert.equal(intraday(d,r.slice(1),feed,30,asOf)[0].status,'MISSING')
 assert.equal(intraday(d,[],feed,15,t(date,'10:29'))[0].status,'NOT_DUE')
 assert.equal(intraday(d,[],feed,15,t(date,'10:30'))[0].status,'MISSING')
})
test('duplicate, auction rows, wrong grid rejected',()=>{
 const d=schedule(),r=bars(d)
 assert.throws(()=>intraday(d,[r[0],r[0]],feed,15,asOf),/DUPLICATE/)
 assert.throws(()=>intraday(d,[bar(t(date,'18:00'),t(date,'18:15'))],feed,15,asOf),/OFF_GRID/)
 assert.throws(()=>intraday(d,[bar(t(date,'10:01'),t(date,'10:16'))],feed,15,asOf),/OFF_GRID/)
})
test('unclosed, early publication, future observation, mixed series rejected',()=>{
 const d=schedule(),r=bars(d),b=r[0]
 for(const x of [{...b,closed:false},{...b,availableAt:b.end},{...b,observedAt:t(date,'20:00')}])
  assert.throws(()=>intraday(d,[x],feed,15,asOf),/BAR_NOT_KNOWN/)
 assert.throws(()=>intraday(d,[b,{...r[1],basis:'PIT_ADJUSTED'}],feed,30,asOf),/MIXED/)
})
test('native daily close distinct from continuous close',()=>{
 const d=schedule()
 assert.equal(daily(d,eod(d),feed,asOf).end,d.finalAt)
 assert.throws(()=>daily(d,bar(t(date,'10:00'),t(date,'18:00')),feed,asOf),/DAILY_SESSION/)
})
test('complete week with holiday and half day derives only known daily bars',()=>{
 const d=['2026-10-26','2026-10-27','2026-10-28','2026-10-29','2026-10-30','2026-10-31','2026-11-01']
 const ds=[schedule(d[0]),schedule(d[1]),schedule(d[2],true),closed(d[3]),schedule(d[4]),closed(d[5]),closed(d[6])]
 const rows=ds.filter(x=>x.state!=='CLOSED').map(eod),cut=t(d[6],'19:00')
 assert.equal(weekly(ds,rows,feed,cut)?.volume,40)
 assert.throws(()=>weekly(ds,rows.slice(0,-1),feed,cut),/MISSING_DAILY/)
 assert.throws(()=>weekly(ds.slice(0,-1),rows,feed,cut),/INCOMPLETE_WEEK/)
 assert.throws(()=>weekly(ds,[...rows,eod(schedule(d[3]))],feed,cut),/BAR_ON_CLOSED/)
 assert.throws(()=>weekly(ds,rows,feed,t(d[2],'19:00')),/BAR_NOT_KNOWN/)
})
test('no bridge across session break',()=>{
 const d=schedule();d.segments=[d.segments[0],{start:t(date,'10:00'),end:t(date,'11:00'),kind:'CONTINUOUS'},{start:t(date,'12:00'),end:t(date,'13:00'),kind:'CONTINUOUS'},d.segments[2]]
 assert.deepEqual(intraday(d,[],feed,240,asOf).map(x=>x.status),['SHORT_SEGMENT','SHORT_SEGMENT'])
})
test('FX before publication uses yesterday, after uses today, stale and ambiguous veto',()=>{
 const prior='2026-12-11'
 const fx=(d:string,rate:number):Fx=>({source:'TCMB',basis:'BUY',date:d,effectiveAt:t(d,'15:30'),availableAt:t(d,'15:30'),observedAt:t(d,'15:31'),tryPerUsd:rate})
 const quotes=[fx(prior,40),fx(date,50)]
 const early=bar(t(date,'14:45'),t(date,'15:00'),99),late=bar(t(date,'15:45'),t(date,'16:00'),99)
 assert.equal(usdClose(early,quotes,feed,'TCMB','BUY',4*86400000,asOf).usd,2.5)
 assert.equal(usdClose(late,quotes,feed,'TCMB','BUY',4*86400000,asOf).usd,2)
 assert.equal(usdClose(early,quotes,feed,'TCMB','BUY',86400000,asOf).status,'FX_UNAVAILABLE')
 assert.throws(()=>usdClose(late,[...quotes,quotes[1]],feed,'TCMB','BUY',4*86400000,asOf),/AMBIGUOUS/)
 assert.equal(usdClose(late,quotes,feed,'TCMB','SELL',4*86400000,asOf).status,'FX_UNAVAILABLE')
})
test('future quote observation cannot leak into historical price',()=>{
 const quote:Fx={source:'TCMB',basis:'BUY',date,effectiveAt:t(date,'15:30'),availableAt:t(date,'15:30'),observedAt:t(date,'17:00'),tryPerUsd:50}
 assert.equal(usdClose(bar(t(date,'15:45'),t(date,'16:00'),99),[quote],feed,'TCMB','BUY',86400000,asOf).status,'FX_UNAVAILABLE')
})
