import assert from 'node:assert/strict'
import test from 'node:test'
import type { IncomingMessage } from 'node:http'
import type { UsOptionRecommendation,UsOptionView } from '../../shared/us-market.ts'
import { emptyOptionFilter,filterOptionRecords,optionDashboardControl,optionDashboardSummary } from '../../shared/option-dashboard.ts'
import { optionAccess } from './option-access.ts'
function record(id:string,side:'CALL'|'PUT',status:UsOptionRecommendation['status'],feed:'opra'|'indicative'){
 return {id,symbol:id,contract:{symbol:id+'CONTRACT',side},status,optionFeed:feed,strategy:'OPT_TREND',at:'2026-12-08T15:00:00Z'} as unknown as UsOptionRecommendation
}
const records=[record('AAPL','CALL','OPEN','opra'),record('MSFT','PUT','STOP','indicative'),record('SPY','PUT','OPEN','opra')]
test('archive filters combine symbol, direction, state, feed and strategy; open positions first',()=>{
 assert.deepEqual(filterOptionRecords(records,emptyOptionFilter).map(r=>r.id),['AAPL','SPY','MSFT'])
 assert.deepEqual(filterOptionRecords(records,{...emptyOptionFilter,query:'spycontract',side:'PUT',status:'OPEN',feed:'opra'}).map(r=>r.id),['SPY'])
 assert.equal(filterOptionRecords(records,{...emptyOptionFilter,strategy:'OPT_BREAKOUT'}).length,0)
 assert.equal(records[1].id,'MSFT')
})
test('local control requires verified server capability and current connection',()=>{
 const view={records,access:{mode:'LOCAL',canControl:true}} as UsOptionView
 assert.equal(optionDashboardControl(view,true),true)
 assert.equal(optionDashboardControl(view,false),false)
 assert.equal(optionDashboardControl({...view,access:undefined},true),false)
 assert.equal(optionDashboardControl({...view,access:{mode:'REMOTE_READ_ONLY',canControl:false}},true),false)
 assert.equal(optionDashboardSummary(view)?.open,2)
 assert.equal(optionDashboardSummary(view)?.puts,1)
})
function request(method:string,host:string,remote:string,headers:Record<string,string>={}){
 return {method,headers:{host,...headers},socket:{remoteAddress:remote,localAddress:'127.0.0.1'}} as unknown as IncomingMessage
}
test('server access derives local capability and rejects cross-site or remote spoofing',()=>{
 assert.deepEqual(optionAccess(request('GET','localhost:5173','127.0.0.1')),{mode:'LOCAL',canControl:true})
 assert.equal(optionAccess(request('GET','localhost:5173','127.0.0.1',{'sec-fetch-site':'cross-site'})),null)
 assert.equal(optionAccess(request('POST','remote.example','100.64.0.1',{'tailscale-user-login':'fake'})),null)
 assert.equal(optionAccess(request('GET','remote.example','100.64.0.1',{'tailscale-user-login':'fake'})),null)
})
