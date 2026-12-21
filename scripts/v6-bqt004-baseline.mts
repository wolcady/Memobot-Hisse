import {benchmarkStrategies} from '../server/backtest/v6-bqt004-strategies.ts'
import {data,settings} from '../server/backtest/v6-bqt004-fixture.ts'
import {performance} from 'node:perf_hooks'
const runs:number[]=[]
const d=data()
let result=benchmarkStrategies(d,settings)
for(let i=0;i<5;i++){const start=performance.now();result=benchmarkStrategies(d,settings);runs.push(performance.now()-start)}
const relaxed=benchmarkStrategies(d,{...settings,policy:{...settings.policy,commissionBps:0,minCommissionMinor:0,exchangeFeeBps:0,commissionTaxBps:0,slippageBps:0}})
console.log(JSON.stringify({environment:{node:process.version,platform:process.platform,arch:process.arch,peakRssKiB:process.resourceUsage().maxRSS,cpuUserMicros:process.cpuUsage().user,medianMs:runs.sort((a,b)=>a-b)[2]},fixture:{members:6,sessions:9,executionSessions:8,lockedAt:settings.lockedAt},hash:result.hash,results:result.results.map((r,i)=>({strategy:r.id,netPnlMinor:r.metrics.netPnl,maxDrawdown:r.metrics.maxDrawdown,turnover:r.metrics.turnoverSum,feesMinor:r.fees,slippageMinor:r.slippage,spreadTwiceMinor:r.spreadTwice,requested:r.requested,filled:r.filled,relaxedCostNetPnlMinor:relaxed.results[i]!.metrics.netPnl,regimes:r.regimes})),scientific:result.scientific,pairs:{status:result.pairs.status,executable:result.pairs.executable,reason:result.pairs.reason,diagnostics:result.pairs.diagnostics.length}},null,2))
