// Only new BQT-002 synthetic workload; no historical benchmark is rerun.
import {fixture} from '../server/backtest/v6-bqt002-fixture.ts'
import {buildBistFactors} from '../server/backtest/v6-bqt002-bist-factors.ts'
import {performance} from 'node:perf_hooks'
const size=500,input=fixture(size),durations:number[]=[]
const cpuStart=process.cpuUsage()
let hash:string|undefined
for(let i=0;i<10;i++){
 const start=performance.now(),r=buildBistFactors(input)
 durations.push(performance.now()-start)
 if(hash!==undefined&&hash!==r.hash)throw new Error('non deterministic result')
 hash=r.hash
}
const cpu=process.cpuUsage(cpuStart),sorted=durations.slice().sort((a,b)=>a-b)
console.log(JSON.stringify({kind:'SYNTHETIC_NATIVE_BASELINE',node:process.version,platform:process.platform,arch:process.arch,rows:size,bars:size*42,iterations:10,p50Ms:(sorted[4]+sorted[5])/2,p95Ms:sorted[9],cpuMs:(cpu.user+cpu.system)/1000,processPeakRssKiB:process.resourceUsage().maxRSS,diskOutputBytes:0,gpu:'NOT_USED',hash},null,2))
