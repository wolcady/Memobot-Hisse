import assert from 'node:assert/strict'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { usOptionSchema } from './options-ledger.ts'
import { archiveOptionEntry,archiveOptionObservation,runOptionBacktest,parseOptionBacktest,optionReplayMetrics } from './option-backtest.ts'
import { newOptionExitPlan } from './option-exit.ts'
import { observeOption } from './options-strategy.ts'
import { defaultUsOptionExitSettings } from '../../shared/us-market.ts'
import type { UsOptionRecommendation } from '../../shared/us-market.ts'
const now=Date.parse('2025-11-24T15:30:00Z'),at=new Date(now).toISOString()
const config={lookbackDays:90,feed:'opra' as const,feePerContractUsd:0.65,slippageBps:10}
function start(id='a',feed:'opra'|'indicative'='opra'){
 return {id,symbol:id,at,signalAt:'2025-11-24T15:15:00Z',strategy:'OPT_TREND',optionFeed:feed,status:'OPEN',entry:1,stop:0.7,target:1.8,
 underlyingPrice:100,invalidation:95,contract:{symbol:id+'251219C00100000',side:'CALL',expiration:'2025-12-19',ask:1,bid:.95,quoteAt:at},history:[],
 closedAt:null,exitBid:null,exitPlan:newOptionExitPlan({at,stop:.7},defaultUsOptionExitSettings),portfolioEntry:{version:'option-portfolio-v1',quantity:2,multiplier:100,costUsd:200,openedAt:at}} as unknown as UsOptionRecommendation
}
function db(){const d=new DatabaseSync(':memory:');d.exec(usOptionSchema);return d}
function persist(d:DatabaseSync,r:UsOptionRecommendation){d.prepare('INSERT OR REPLACE INTO us_option_records(id,watch_key,at,status,value) VALUES (?,?,?,?,?)').run(r.id,r.id,r.at,r.status,JSON.stringify(r))}
function replay(d:DatabaseSync,r=start(),bids=[1.2,1.5,1.1]){
 archiveOptionEntry(d,r)
 for(const [i,bid] of bids.entries()){
  const when=now+(i+1)*60000,quote={at:new Date(when).toISOString(),bid,ask:bid+.05}
  archiveOptionObservation(d,r.id,{now:when,quote,stock:null})
  r=observeOption(r,quote,when)
 }
 persist(d,r);return r
}
test('empty or legacy data cannot create synthetic backtest performance',()=>{
 const d=db();try{persist(d,start());const result=runOptionBacktest(d,config,now+600000)
 assert.equal(result.state,'NO_DATA');assert.equal(result.coverage.legacy,1);assert.equal(result.metrics.winRate,null);assert.equal(result.metrics.realizedDrawdownUsd,null)
 }finally{d.close()}
})
test('replay reproduces trailing exit with actual bid and stress costs; original records are untouched',()=>{
 const d=db();try{const r=replay(d);assert.equal(r.exitPlan?.reason,'TRAILING_STOP')
 const result=runOptionBacktest(d,config,now+600000)
 assert.equal(result.state,'READY');assert.equal(result.metrics.trades,1);assert.equal(result.trades[0].exit,1.1)
 assert.equal(result.metrics.grossPnlUsd,20);assert.equal(result.metrics.costsUsd,3.02);assert.equal(result.metrics.netPnlUsd,16.98)
 assert.equal(result.coverage.observations,3);assert.equal(result.strategies[0].strategy,'OPT_TREND')
 assert.equal(JSON.parse(String(d.prepare('SELECT value FROM us_option_records WHERE id=?').get('a')!.value)).exitBid,1.1)
 }finally{d.close()}
})
test('missing points or inconsistent realized exit are excluded rather than treated as losses',()=>{
 const d=db();try{replay(d);d.prepare('DELETE FROM us_option_replay_points WHERE record_id=? AND seq=2').run('a')
 const result=runOptionBacktest(d,config,now+600000);assert.equal(result.coverage.mismatch,1);assert.equal(result.metrics.trades,0)
 }finally{d.close()}
})
test('separate feeds, future observations and open/unmeasured coverage are explicit',()=>{
 const d=db();try{replay(d,start('a'));replay(d,start('b','indicative'));const open=start('c');archiveOptionEntry(d,open);persist(d,open)
 const result=runOptionBacktest(d,config,now+600000);assert.equal(result.coverage.admissions,2);assert.equal(result.coverage.open,1);assert.equal(result.state,'PARTIAL');assert.equal(result.metrics.trades,1)
 assert.equal(runOptionBacktest(d,{...config,feed:'indicative'},now+600000).metrics.trades,1)
 assert.equal(runOptionBacktest(d,config,now+120000).coverage.mismatch,1)
 }finally{d.close()}
})
test('cost settings and realized drawdown are deterministic and bounded',()=>{
 assert.deepEqual(parseOptionBacktest(config),config)
 assert.throws(()=>parseOptionBacktest({...config,slippageBps:501}))
 const d=db();try{replay(d,start('a'));replay(d,start('b'),[.6])
 const result=runOptionBacktest(d,{...config,feePerContractUsd:0,slippageBps:0},now+600000)
 assert.equal(result.metrics.netPnlUsd,-60);assert.equal(result.metrics.profitFactor,.25);assert.equal(result.metrics.realizedDrawdownUsd,80)
 assert.equal(optionReplayMetrics([]).profitFactor,null)
 }finally{d.close()}
})
