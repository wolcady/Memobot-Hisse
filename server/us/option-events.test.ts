import assert from 'node:assert/strict'
import test from 'node:test'
import type { UsDisclosureView } from '../../shared/us-market.ts'
import { parseOptionCalendar,parseOptionNews,evaluateOptionEvents,eventGateFresh,calendarCurrent,fetchOptionCalendar } from './option-events.ts'
const now=Date.parse('2025-11-24T15:32:00Z'),at=new Date(now).toISOString()
const sec:UsDisclosureView={status:'CURRENT',observedAt:at,error:null,filings:[]}
const calendar=parseOptionCalendar([],[],now)
const news={observedAt:at,complete:true,articles:[]}
const input={symbol:'ACME',etf:false,sec,calendar,news,now}
test('all three sources must be current for a new suggestion; ETFs only exempt SEC',()=>{
 assert.equal(evaluateOptionEvents(input).status,'PASS')
 for(const change of [{sec:undefined},{news:undefined},{calendar:undefined},{news:{...news,complete:false}}])assert.equal(evaluateOptionEvents({...input,...change}).status,'BLOCKED')
 assert.equal(evaluateOptionEvents({...input,etf:true,sec:undefined}).status,'PASS')
 assert.equal(evaluateOptionEvents({...input,etf:true,calendar:undefined}).status,'BLOCKED')
})
test('earnings date-only blackout covers prior day and next two days; macro UTC window is symmetric for both sides',()=>{
 for(const date of ['2025-11-23','2025-11-24','2025-11-26']){
  const calendar=parseOptionCalendar([{symbol:'ACME',date}],[],now)
  assert.equal(evaluateOptionEvents({...input,calendar}).status,'BLOCKED')
 }
 const macro=[{country:'US',event:'CPI',date:'2025-11-24 16:00:00',impact:'High'}]
 const calendar=parseOptionCalendar([],macro,now)
 assert.equal(calendar.macro[0].at,'2025-11-24T16:00:00.000Z')
 assert.equal(evaluateOptionEvents({...input,calendar}).status,'BLOCKED')
 assert.equal(evaluateOptionEvents({...input,etf:true,calendar}).status,'BLOCKED')
 assert.equal(evaluateOptionEvents({...input,calendar:parseOptionCalendar([],[{...macro[0],date:'2025-11-24 17:00:00'}],now)}).status,'PASS')
})
test('material SEC filing and tagged high risk news block without guessing CALL or PUT',()=>{
 const filing={accession:'0000000000-25-000001',form:'8-K',filed:'2025-11-24',acceptedSource:null,items:['2.02'],headline:'Financial results',important:false,url:'https://www.sec.gov',seenAt:at}
 assert.equal(evaluateOptionEvents({...input,sec:{...sec,filings:[filing]}}).status,'BLOCKED')
 assert.equal(evaluateOptionEvents({...input,sec:{...sec,filings:[{...filing,seenAt:new Date(now+1000).toISOString()}]}}).status,'PASS')
 const articles=parseOptionNews([{id:1,headline:'ACME trading halt',symbols:['ACME'],created_at:at,updated_at:at,url:'https://example.com/a'}],'ACME',now)
 assert.equal(evaluateOptionEvents({...input,news:{...news,articles}}).status,'BLOCKED')
 assert.throws(()=>parseOptionNews([{id:1,headline:'Other',symbols:['OTHER'],created_at:at,updated_at:at}],'ACME',now))
})
test('stale/future sources and expired gates fail closed; invalid provider schema fails',()=>{
 assert.equal(calendarCurrent(calendar,now+2*3600000+1),false)
 assert.equal(calendarCurrent(calendar,now-1),false)
 const gate=evaluateOptionEvents(input)
 assert.equal(eventGateFresh(gate,'ACME',now+60001),false)
 assert.equal(eventGateFresh(gate,'OTHER',now),false)
 assert.equal(eventGateFresh(gate,'ACME',now),true)
 assert.throws(()=>parseOptionCalendar({error:'denied'},[],now))
 assert.throws(()=>parseOptionCalendar([], [{country:'US',event:'CPI',date:'invalid'}],now))
})
test('calendar adapter uses two documented endpoints and never returns a partial snapshot',async()=>{
 const urls:URL[]=[]
 const request=(async (url:URL)=>{urls.push(url);return new Response('[]',{status:200})}) as typeof fetch
 const result=await fetchOptionCalendar('test-key',now,request)
 assert.equal(result.earnings.length,0)
 assert.deepEqual(urls.map(url=>url.pathname).sort(),['/stable/earnings-calendar','/stable/economic-calendar'])
 assert.ok(urls.every(url=>url.searchParams.has('from')&&url.searchParams.has('to')))
 await assert.rejects(fetchOptionCalendar('test-key',now,(async()=>new Response('{}',{status:403})) as typeof fetch))
})
