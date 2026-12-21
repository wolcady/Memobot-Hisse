import assert from 'node:assert/strict'
import {test} from 'node:test'
import {benchmarkRanking,fitLinear,neutralize} from './v6-bqt003-ranking.ts'
import {data,config} from './v6-bqt003-fixture.ts'
const step=3600000
test('sector and within-sector liquidity orthogonality',()=>{
 const rows=[1,2,3,4,5,6].map((x,i)=>({sector:i<3?'A':'B',logLiquidity:x}))
 const v=neutralize([1,2,4,7,3,9],rows)
 assert.ok(Math.abs(v.slice(0,3).reduce((s,x)=>s+x,0))<1e-10)
 assert.ok(Math.abs(v.slice(3).reduce((s,x)=>s+x,0))<1e-10)
 assert.ok(Math.abs(v.reduce((s,x,i)=>s+x*rows[i]!.logLiquidity,0))<1e-10)
})
test('closed form ridge and elastic net soft threshold',()=>{
 const x=[[1,0,0,0,0],[-1,0,0,0,0]],y=[2,-2]
 assert.deepEqual(fitLinear(x,y,0,1).weights,[1,0,0,0,0])
 assert.deepEqual(fitLinear(x,y,1,1).weights,[0.5,0,0,0,0])
})
test('direct BQT/FAC/VAL reproducible comparison with locked OOS untouched',()=>{
 const dates=data(),a=benchmarkRanking(dates,config),b=benchmarkRanking(dates,config)
 assert.equal(a.hash,b.hash);assert.equal(a.results.length,7)
 assert.equal(a.lockedOos,'NOT_READ_NOT_CONSUMED')
 assert.equal(a.results.find(r=>r.model==='legacyCombined')!.meanNet,null)
 assert.equal(a.results[0]!.rankIcir,null)
 for(const f of a.folds){assert.ok(f.train.every(i=>dates[i]!.labels[0]!.knownAt+config.embargoMs<dates[f.validation[0]!]!.input.asOf));assert.ok(f.validation.every(i=>i<config.lockedStart))}
 for(const m of a.results){for(const s of m.scores){if(s.net!==null)assert.ok(Math.abs(s.net-(s.gross!-2*s.turnover!*config.costBps/10000))<1e-12);if(s.exposure!==null)assert.ok(s.exposure<1e-8)}}
 dates[10]!.labels=[]
 dates[11]!.labels=[]
 assert.equal(benchmarkRanking(dates,config).hash,a.hash)
})
test('PIT label identity and delayed label rejected',()=>{
 const dates=data();dates[0]!.labels=dates[0]!.labels.slice(1)
 assert.throws(()=>benchmarkRanking(dates,config),/manifest/)
 const ds=data();ds[0]!.labels=ds[0]!.labels.map(l=>({...l,knownAt:config.asOf+1}))
 assert.throws(()=>benchmarkRanking(ds,config),/label PIT/)
})
test('embargo removes otherwise mature recent train labels',()=>{
 const a=benchmarkRanking(data(),{...config,embargoMs:step})
 assert.ok(a.folds[0]!.embargoedTrain.includes(3))
})
test('missing outcomes do not select or remove candidates',()=>{
 const ds=data(),a=benchmarkRanking(ds,config)
 const top=a.results[0]!.scores[0]!.top[0]
 ds[4]!.labels=ds[4]!.labels.map(l=>l.instrumentId===top?{...l,value:null}:l)
 const b=benchmarkRanking(ds,config)
 assert.deepEqual(a.results[0]!.scores[0]!.top,b.results[0]!.scores[0]!.top)
 assert.equal(b.results[0]!.scores[0]!.gross,null)
})
