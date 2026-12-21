import {monitoringFixture} from '../server/backtest/v6-bqt006-fixture.ts'
import {appendObservation,emptyObservations,monitorJournal} from '../server/backtest/v6-bqt006-monitor.ts'
import {performance} from 'node:perf_hooks'
const f=monitoringFixture(),times:number[]=[]
const a=monitorJournal(f.journal,f.tapes,f.early),b=monitorJournal(f.journal,f.tapes,f.first)
let c=monitorJournal(f.journal,f.tapes,f.final)
for(let i=0;i<5;i++){const start=performance.now();c=monitorJournal(f.journal,f.tapes,f.final);times.push(performance.now()-start)}
const journal=appendObservation(appendObservation(appendObservation(emptyObservations(),a),b),c)
const count=(r:typeof c)=>Object.fromEntries(['PENDING','CLOSED','NO_ENTRY','UNKNOWN','LOCKED_EXCLUDED'].map(state=>[state,r.rows.filter(x=>x.outcome.state===state).length]))
const book=(x:typeof c.modelBook)=>({id:x.id,freeCashMinor:x.freeCashMinor,reservedCashMinor:x.reservedCashMinor,realizedNetPnlMinor:x.realizedNetPnlMinor,markedEquityMinor:x.markedEquityMinor,unresolved:x.unresolved.length,allocations:x.allocations.length})
console.log(JSON.stringify({environment:{node:process.version,platform:process.platform,arch:process.arch,medianMonitorMs:times.sort((a,b)=>a-b)[2],peakRssKiB:process.resourceUsage().maxRSS,cpuUserMicros:process.cpuUsage().user},fixture:{decisionBatches:1,candidates:96,paperCandidates:16,rejected:80},early:count(a),first:count(b),final:count(c),modelBook:book(c.modelBook),strategyBooks:c.strategyBooks.map(book),cohorts:c.cohorts,reportHash:c.hash,journalHash:journal.hash,serializedJournalBytes:Buffer.byteLength(JSON.stringify(journal)),scientific:c.scientific,execution:c.execution,lockedOos:c.lockedOos},null,2))
