import test from 'node:test'
import assert from 'node:assert/strict'
import {probeIex, probeIexHistory, windows} from './uda-001-probe.ts'
const access={key:'synthetic-key',secret:'synthetic-secret'}
const now=Date.parse('2026-12-20T00:00:00Z')
test('UDA-001 authorization and closed-window guards make no requests',async()=>{
  let calls=0
  const fake: typeof fetch=async()=>{calls++;throw Error('unexpected')}
  assert.equal((await probeIex(access,false,fake,now)).outcome,'NOT_AUTHORIZED_OR_MISSING')
  assert.equal((await probeIex(access,true,fake,Date.parse('2026-12-18'))).outcome,'WINDOW_NOT_CLOSED')
  assert.equal(calls,0)
})
test('UDA-001 bounded IEX-only GET metadata on all nine windows',async()=>{
  let calls=0
  const fake: typeof fetch=async(input,init)=>{
    const url=new URL(String(input)), w=windows[calls++]
    assert.equal(url.origin,'https://data.alpaca.markets')
    assert.equal(url.pathname,'/v2/stocks/bars')
    assert.equal(init?.method,'GET'); assert.equal(init?.redirect,'error')
    assert.equal(url.searchParams.get('feed'),'iex'); assert.equal(url.searchParams.get('adjustment'),'raw')
    assert.equal(url.searchParams.get('timeframe'),w.timeframe)
    const bars=Object.fromEntries(w.symbols.map(s=>[s,[{t:w.start,o:12,h:13,l:11,c:12,v:100}]]))
    return Response.json({bars,next_page_token:null},{headers:{'x-ratelimit-limit':'200'}})
  }
  const report=await probeIex(access,true,fake,now)
  assert.equal(calls,9);assert.equal(report.outcome,'PROBE_COMPLETE_NOT_ENTITLEMENT_PROOF')
  const text=JSON.stringify(report);assert.ok(!text.includes(access.secret));assert.ok(!text.includes('"o":'));assert.ok(text.includes('"rateLimit":200'))
})
test('UDA-001 HTTP authorization and throttle stop without retry or body leakage',async()=>{
  for (const status of [401,403,429]){
    let calls=0
    const fake: typeof fetch=async()=>{calls++;return new Response(access.secret,{status})}
    const result=await probeIex(access,true,fake,now)
    assert.equal(calls,1);assert.equal(result.outcome,'HTTP_ERROR_STOP');assert.ok(!JSON.stringify(result).includes(access.secret))
  }
})
test('UDA-001 invalid and missing bars distinguished, no raw data returned',async()=>{
  const bad: typeof fetch=async()=>Response.json({bars:{UNKNOWN:[]}})
  assert.equal((await probeIex(access,true,bad,now)).outcome,'INVALID_RESPONSE_STOP')
  const empty: typeof fetch=async()=>Response.json({bars:{},next_page_token:'opaque-private-token'})
  const result=JSON.stringify(await probeIex(access,true,empty,now))
  assert.ok(result.includes('"allPresent":false'));assert.ok(result.includes('"hasMore":true'));assert.ok(!result.includes('opaque-private-token'))
})

test('UDA-001 historical-only mode checks daily lower bound and first observed day minute data',async()=>{
  let calls=0
  const fake: typeof fetch=async(input,init)=>{
    const u=new URL(String(input))
    assert.equal(u.searchParams.get('symbols'),'AAPL');assert.equal(u.searchParams.get('feed'),'iex');assert.equal(init?.method,'GET')
    calls++
    assert.equal(u.searchParams.get('timeframe'),calls===1?'1Day':'1Min')
    assert.equal(u.searchParams.get('start'),calls===1?'2016-01-01T00:00:00Z':'2016-10-03T00:00:00Z')
    return Response.json({bars:{AAPL:[{t:'2016-10-03T14:30:00Z',o:1,h:2,l:1,c:2,v:1}]},next_page_token:null})
  }
  const report=await probeIexHistory(access,true,fake,now)
  assert.equal(calls,2);assert.equal(report.outcome,'PROBE_COMPLETE_NOT_ENTITLEMENT_PROOF')
})
test('UDA-001 historical-only mode does not infer boundary from incomplete or empty response',async()=>{
  for(const body of [{bars:{},next_page_token:null},{bars:{AAPL:[{t:'2016-10-03T14:30:00Z',o:1,h:2,l:1,c:2,v:1}]},next_page_token:'next'}]){
    let calls=0
    const fake: typeof fetch=async()=>{calls++;return Response.json(body)}
    assert.equal((await probeIexHistory(access,true,fake,now)).outcome,'HISTORY_BOUNDARY_UNRESOLVED')
    assert.equal(calls,1)
  }
})
