import test from 'node:test'
import assert from 'node:assert/strict'
import {probeOptions} from './oda-002-probe.ts'
const access={key:'fixture-key',secret:'fixture-secret'}
const now=Date.parse('2026-12-20T02:00:00Z'),sample='AAPL270115C00200000'
test('ODA-002 explicit authorization and closed-window guard',async()=>{
 let calls=0;const fake:typeof fetch=async()=>{calls++;throw Error('unexpected')}
 assert.equal((await probeOptions(access,false,fake,now)).outcome,'NOT_AUTHORIZED_OR_MISSING')
 assert.equal((await probeOptions(access,true,fake,0)).outcome,'WINDOW_NOT_CLOSED')
 assert.equal(calls,0)
})
test('ODA-002 bounded eight GETs and sanitized separate feed evidence',async()=>{
 let calls=0
 const fake:typeof fetch=async(input,init)=>{
  calls++;const u=new URL(String(input));assert.equal(u.origin,'https://data.alpaca.markets');assert.equal(init?.method,'GET');assert.equal(init?.redirect,'error')
  const headers={'x-ratelimit-limit':'200'}
  const q={t:'2026-12-18T20:00:00Z',bp:1,ap:2,bs:3,as:4}
  if(u.pathname.includes('snapshots')){assert.equal(u.searchParams.get('feed'),'indicative');return Response.json({snapshots:{[sample]:{latestQuote:q,greeks:{delta:.4,gamma:.02,theta:-.1,vega:.2,rho:.1},impliedVolatility:.3}},next_page_token:'opaque-token'},{headers})}
  if(u.pathname.endsWith('/latest')){assert.equal(u.searchParams.get('feed'),'indicative');return Response.json({quotes:{[sample]:q}},{headers})}
  assert.equal(u.searchParams.has('feed'),false)
  const symbol=u.searchParams.get('symbols')!,t=u.searchParams.get('start')!
  return u.pathname.endsWith('/bars')?Response.json({bars:{[symbol]:[{t,o:1,h:2,l:1,c:2,v:9}]}},{headers}):Response.json({trades:{[symbol]:[{t,p:2,s:5}]}},{headers})
 }
 const result=await probeOptions(access,true,fake,now)
 assert.equal(calls,8);assert.equal(result.outcome,'PROBE_COMPLETE_NOT_ENTITLEMENT_PROOF')
 const s=JSON.stringify(result);assert.ok(s.includes('INDICATIVE_REQUESTED'));assert.ok(s.includes('UNSPECIFIED'));assert.ok(s.includes('rateLimit'));assert.ok(!s.includes('opaque-token'));assert.ok(!s.includes(access.secret));assert.ok(!s.includes(sample));assert.ok(!s.includes('"bp"'))
})
test('ODA-002 no retry on denial or throttle, no raw error body leakage',async()=>{
 for(const status of [401,403,429]){let calls=0;const fake:typeof fetch=async()=>{calls++;return new Response(access.secret,{status})};const r=await probeOptions(access,true,fake,now);assert.equal(calls,1);assert.equal(r.outcome,'HTTP_ERROR_STOP');assert.ok(!JSON.stringify(r).includes(access.secret))}
})
test('ODA-002 malformed snapshot token or wrong symbol stops',async()=>{
 for(const payload of [{snapshots:{},next_page_token:false},{snapshots:{OTHER270115C00200000:{}}}]){let calls=0;const fake:typeof fetch=async()=>{calls++;return Response.json(payload)};assert.equal((await probeOptions(access,true,fake,now)).outcome,'INVALID_RESPONSE_STOP');assert.equal(calls,1)}
})
test('ODA-002 empty chain is not historical coverage proof',async()=>{
 let calls=0;const fake:typeof fetch=async input=>{calls++;const u=new URL(String(input));return Response.json(u.pathname.includes('snapshots')?{snapshots:{}}:u.pathname.endsWith('bars')?{bars:{}}:{trades:{}})}
 const r=await probeOptions(access,true,fake,now);assert.equal(calls,4);assert.ok(JSON.stringify(r).includes('"symbolCount":0'));assert.equal(r.outcome,'PROBE_COMPLETE_NOT_ENTITLEMENT_PROOF')
})

test('ODA-002 oversized response fails closed without returning raw body',async()=>{
 let calls=0;const fake:typeof fetch=async()=>{calls++;return new Response('x'.repeat(2_000_001))}
 const r=await probeOptions(access,true,fake,now);assert.equal(calls,1);assert.equal(r.outcome,'REQUEST_FAILED_STOP');assert.ok(JSON.stringify(r).length<1000)
})
