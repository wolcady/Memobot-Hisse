import assert from 'node:assert/strict'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import type { UsOptionRecommendation,UsOptionMonitoring } from '../../shared/us-market.ts'
import { defaultUsOptionExitSettings } from '../../shared/us-market.ts'
import { newOptionExitPlan } from './option-exit.ts'
import { optionNoticeEvents,optionNoticeLines,optionPremiumChart } from './option-notices.ts'
import { startUsNotices,usNoticeSchema } from './telegram.ts'
import { renderPicture } from '../research/picture.ts'
const now=Date.parse('2026-12-08T15:32:00Z'),at=new Date(now).toISOString(),opened=new Date(now-60000).toISOString()
const record={id:'opt-a',symbol:'ACME',exchange:'NYSE',stockFeed:'iex',optionFeed:'opra',at:opened,strategy:'OPT_TREND',strategyVersion:'v1',status:'OPEN',
 entry:1,stop:.7,target:1.8,reason:'Trend devamı',invalidation:95,support:95,resistance:105,high52:null,low52:null,chart:[],history:[],
 contract:{symbol:'ACME270115C00100000',side:'CALL',strike:100,expiration:'2027-01-15',bid:.95,ask:1,quoteAt:opened,impliedVolatility:.3},
 portfolioEntry:{quantity:2,multiplier:100,costUsd:200},exitPlan:newOptionExitPlan({at:opened,stop:.7},defaultUsOptionExitSettings)
} as unknown as UsOptionRecommendation
const monitoring={observedAt:at,state:'PARTIAL',source:'SNAPSHOT',alerts:['WIDE_SPREAD','IV_UNAVAILABLE'],bid:1.3,underlying:101,iv:null,ivChangePoints:null} as UsOptionMonitoring
const raised={...record,monitoring,history:[{at,bid:1.3,ask:1.35}],exitPlan:{...record.exitPlan!,activeStop:1,peakBid:1.3,mode:'BREAK_EVEN' as const,lastQuoteAt:at,changes:[{at,quoteAt:at,from:.7,to:1,mode:'BREAK_EVEN' as const}]}}
test('entry, stop transition and risk alerts have stable independent identities',()=>{
 const entry=optionNoticeEvents(record,undefined,now)
 assert.equal(entry[0].id,'opt-a/OPEN')
 const events=optionNoticeEvents(raised,record,now)
 assert.deepEqual(events.map(e=>e.kind),['STOP_UPDATE','RISK','RISK'])
 assert.equal(events[0].id,'opt-a/stop/'+at)
 assert.equal(optionNoticeEvents(raised,raised,now).length,0)
 assert.equal(optionNoticeEvents(record,undefined,now+31*60000).length,0)
 assert.equal(optionNoticeEvents({...raised,monitoring:{...monitoring,state:'SESSION_CLOSED'}},raised,now).length,0)
})
test('measured and unresolved closure messages distinguish known PnL from unknown',()=>{
 const closed={...raised,status:'STOP' as const,closedAt:at,exitBid:1.1,returnPercent:10,exitPlan:{...raised.exitPlan,reason:'TRAILING_STOP' as const}}
 const [event]=optionNoticeEvents(closed,raised,now)
 assert.match(event.label,/trailing/)
 assert.match(optionNoticeLines(closed,event).join('\n'),/Brüt PnL 20 USD/)
 const expired={...raised,status:'EXPIRED_UNMEASURED' as const,closedAt:at,exitBid:null,returnPercent:null}
 const [unknown]=optionNoticeEvents(expired,raised,now)
 assert.match(optionNoticeLines(expired,unknown).join('\n'),/PnL bilinmiyor/)
 assert.equal(optionNoticeEvents(expired,expired,now).length,0)
})
test('premium plot has observed opening quote and separate levels even with one quote',()=>{
 const initial=optionPremiumChart(record)
 assert.equal(initial.premium.length,1)
 assert.deepEqual(initial.premiumPlan,{entry:1,initialStop:.7,activeStop:.7,target:1.8,exit:undefined})
 const later=optionPremiumChart(raised)
 assert.equal(later.premium.length,2)
 assert.equal(later.premiumPlan.activeStop,1)
})
test('durable outbox deduplicates repeated stop and risk events and honors disabled preferences',t=>{
 t.mock.method(Date,'now',()=>now)
 const db=new DatabaseSync(':memory:')
 try{
 db.exec(usNoticeSchema)
 const notices=startUsNotices(()=>db,{target:()=> 'chat',send:async()=> 'sent'})
 notices.option(record)
 assert.equal(notices.view().records.length,0)
 assert.equal(notices.save({signals:false,paper:false,options:true}),true)
 notices.option(record);notices.option(record);notices.option(raised,record);notices.option(raised,record)
 assert.equal(notices.view().records.length,4)
 const [risk]=db.prepare("SELECT value FROM us_notice_outbox WHERE id=?").all('opt-a/risk/WIDE_SPREAD')
 assert.equal(JSON.parse(String(risk.value)).optionEvent,'RISK')
 }finally{db.close()}
})
test('renderer produces PNG for one observed quote and option price levels',{skip:!process.env.BORSAPY_PYTHON},async()=>{
 const data={symbol:'ACME',subtitle:'Sanal CALL',bars:[],notes:['Test'],...optionPremiumChart(record)}
 const png=await renderPicture(JSON.stringify(data))
 assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a')
 assert.equal(png.readUInt32BE(16),1200);assert.equal(png.readUInt32BE(20),1680)
})
