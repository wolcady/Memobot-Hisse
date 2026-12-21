import {signalFixture} from '../server/backtest/v6-bqt005-fixture.ts'
import {generateBistSignals} from '../server/backtest/v6-bqt005-signals.ts'
import {performance} from 'node:perf_hooks'
const f=signalFixture(),times:number[]=[]
let r=generateBistSignals(f.current,f.history,f.settings)
for(let i=0;i<5;i++){const start=performance.now();r=generateBistSignals(f.current,f.history,f.settings);times.push(performance.now()-start)}
console.log(JSON.stringify({environment:{node:process.version,platform:process.platform,arch:process.arch,medianMs:times.sort((a,b)=>a-b)[2],peakRssKiB:process.resourceUsage().maxRSS,cpuUserMicros:process.cpuUsage().user},fixture:{members:12,decisionDates:55,horizons:[1,5],strategies:4},hash:r.hash,candidates:r.rows.filter(x=>x.status==='PAPER_CANDIDATE').length,rejected:r.rows.filter(x=>x.status==='REJECTED').length,models:r.models,lockedOos:r.lockedOos,scientific:r.scientific,execution:r.execution},null,2))
