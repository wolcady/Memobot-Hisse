import {performance} from 'node:perf_hooks'
import {benchmarkRanking} from '../server/backtest/v6-bqt003-ranking.ts'
import {data,config} from '../server/backtest/v6-bqt003-fixture.ts'
const dates=data(),ms:number[]=[]
let result:ReturnType<typeof benchmarkRanking>|undefined
const cpu=process.cpuUsage()
for(let i=0;i<5;i++){
 const t=performance.now(),next=benchmarkRanking(dates,config);ms.push(performance.now()-t)
 if(result&&next.hash!==result.hash)throw Error('non deterministic result')
 result=next
}
const usage=process.cpuUsage(cpu)
console.log(JSON.stringify({kind:'SYNTHETIC_NATIVE_BASELINE',node:process.version,platform:process.platform,iterations:ms.length,dates:dates.length,membersPerDate:dates[0]!.input.members.length,medianMs:ms.sort((a,b)=>a-b)[2],maxMs:ms.at(-1),cpuMs:(usage.user+usage.system)/1000,peakRssKiB:process.resourceUsage().maxRSS,gpu:'NOT_USED',diskOutputBytes:0,hash:result!.hash,results:result!.results.map(({scores,regimes,...s})=>s)},null,2))
