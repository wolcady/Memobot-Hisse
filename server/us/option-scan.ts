import type { UsOptionScanOutcome, UsOptionScanProgress, UsScanReport } from '../../shared/us-market.ts'
import { optionDirection } from './options-strategy.ts'

export const optionScanBatchSize = 4
export function optionScanFresh(job: UsOptionScanProgress, now: number) {
  const end = Date.parse(job.barEnd ?? '')
  const published = Date.parse(job.publishedAt)
  return Number.isFinite(end) && Number.isFinite(published) && end <= published &&
    published <= now && now - end <= 18 * 60_000
}

export function newOptionScan(report: UsScanReport, top: readonly string[], now: number, excluded: ReadonlyMap<string,string> = new Map()): UsOptionScanProgress {
  const symbols = [...new Set(top)]
  const at = new Date(now).toISOString()
  const job: UsOptionScanProgress = { scanId: report.id, feed:report.settings.feed, policyVersion:report.policyVersion, barEnd: report.marketBarEnd,
    publishedAt: report.publishedAt ?? report.at, updatedAt: at, state: 'RUNNING',
    total: symbols.length, pending: [], marketContext:report.optionMarket, directions: {}, outcomes: [] }
  const rows = new Map(report.results.map(row => [row.symbol,row]))
  for (const symbol of symbols) {
    const reason=excluded.get(symbol)
    if(reason){job.outcomes.push({symbol,status:'SKIPPED',reason});continue}
    const row = rows.get(symbol)
    if (!row) { job.outcomes.push({symbol,status:'SKIPPED',reason:'Tarama satırı yok.'}); continue }
    const direction = optionDirection(row,report,now)
    if (!direction.choice) { job.outcomes.push({symbol,status:'WAIT',reason:direction.reason}); continue }
    job.directions![symbol]=direction.choice.evidence
    job.pending.push(symbol)
  }
  if (!optionScanFresh(job, now)) return endOptionScan(job,'EXPIRED',now)
  if (!job.pending.length) job.state = 'COMPLETE'
  return job
}

/** A restart may re-publish the same closed candle under a new report ID. */
export function shouldEnqueueOptionScan(prior: UsOptionScanProgress | undefined, report: UsScanReport, top: readonly string[]) {
  if (!prior) return true
  if (prior.scanId===report.id) return false
  const previous=Date.parse(prior.barEnd??''), incoming=Date.parse(report.marketBarEnd??'')
  if (Number.isFinite(previous) && (!Number.isFinite(incoming) || incoming<previous)) return false
  if (prior.barEnd!==report.marketBarEnd || prior.feed!==report.settings.feed || prior.policyVersion!==report.policyVersion) return true
  const existing=new Set([...prior.pending,...prior.outcomes.map(item=>item.symbol)])
  const next=new Set(top)
  return existing.size!==next.size || [...next].some(symbol=>!existing.has(symbol))
}

export function recordOptionScan(job: UsOptionScanProgress, symbol: string, status: UsOptionScanOutcome, reason: string, now: number): UsOptionScanProgress {
  if (job.state !== 'RUNNING' || !job.pending.includes(symbol)) return job
  const pending = job.pending.filter(value=>value!==symbol)
  return {...job,pending,state:pending.length?'RUNNING':'COMPLETE',updatedAt:new Date(now).toISOString(),
    outcomes:[...job.outcomes,{symbol,status,reason:reason.slice(0,400)}]}
}
export function endOptionScan(job: UsOptionScanProgress, state: 'EXPIRED'|'SUPERSEDED'|'CANCELLED', now: number): UsOptionScanProgress {
  if (job.state!=='RUNNING') return job
  const reason = state==='EXPIRED'?'Dayanak taraması artık güncel değil.':state==='SUPERSEDED'?'Yeni tarama geldi.':'Otomatik öneri kapatıldı.'
  return {...job,state,pending:[],updatedAt:new Date(now).toISOString(),
    outcomes:[...job.outcomes,...job.pending.map(symbol=>({symbol,status:'SKIPPED' as const,reason}))]}
}
