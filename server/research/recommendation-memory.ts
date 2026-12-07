import type { MonitorCandidate, MonitorReport } from '../../shared/monitor.ts'
import type { MemoryEvent, MemoryStrategy, RecommendationMemoryRow } from '../../shared/recommendation-memory.ts'
import type { SignalJournalRow } from '../../shared/signal-journal.ts'
import { strategyCatalog } from '../../shared/strategy.ts'
import { localDay } from '../bist/calendar.ts'

const strategyNames = new Map(strategyCatalog.map(row => [row.id, row.name]))
function idOf(candidate: MonitorCandidate) {
  if (candidate.signal_id) return candidate.signal_id
  const published = Date.parse(candidate.publishedAt)
  if (Number.isFinite(published)) return localDay(published) + '/' + candidate.symbol
}
const setupKey = (strategy: MemoryStrategy) => [strategy.id, strategy.version].join('/')
const before = (at: string, cutoff: string) => Date.parse(at) < Date.parse(cutoff)

function strategiesOf(row: SignalJournalRow): MemoryStrategy[] {
  const known = [row.primaryStrategy, ...row.supportingStrategies].flatMap(strategy => strategy ? [{
    id: strategy.strategy_id,
    name: strategyNames.get(strategy.strategy_id) ?? strategy.strategy_id,
    version: strategy.strategy_version,
    closedAt: strategy.candleClosedAt ?? null,
  }] : [])
  const knownIds = new Set(known.map(strategy => strategy.id))
  return [...known, ...[...new Set(row.candidate.signals)].flatMap(id => knownIds.has(id) ? [] : [{
    id, name: strategyNames.get(id) ?? id, version: null, closedAt: null,
  }])]
}

function newEvidenceOf(previous: RecommendationMemoryRow, strategies: MemoryStrategy[], publishedAt: string) {
  if (!previous.strategies.length) return []
  return strategies.flatMap(strategy => {
    const old = previous.strategies.find(item => setupKey(item) === setupKey(strategy))
    const oldId = previous.strategies.find(item => item.id === strategy.id)
    if (!strategy.closedAt || !Number.isFinite(Date.parse(strategy.closedAt)) || Date.parse(strategy.closedAt) > Date.parse(publishedAt)) return []
    if (!oldId) return [strategy.name + ' · yeni strateji teyidi']
    const oldClose = old?.closedAt ?? oldId.closedAt
    if (!oldClose || !before(oldClose, strategy.closedAt)) return []
    return [strategy.name + ' · yeni kapanış tetiği']
  })
}

function eventsOf(reports: MonitorReport[]) {
  const timelines = new Map<string, MemoryEvent[]>()
  const current = new Map<string, string>()
  const add = (id: string, event: MemoryEvent) => {
    const timeline = timelines.get(id) ?? []
    if (timeline.at(-1)?.type === event.type) return
    timeline.push(event)
    timelines.set(id, timeline)
  }
  for (const report of reports) {
    if (report.kind === 'WEEKLY' || report.kind === 'HOURLY') continue
    for (const exit of report.exits) {
      const id = current.get(exit.symbol)
      if (id) {
        add(id, { type: 'EXIT', at: exit.at, reason: exit.reason })
        current.delete(exit.symbol)
      }
    }
    for (const entry of [...report.entries, ...(report.resumptions ?? [])]) {
      const id = idOf(entry)
      if (!id) continue
      if (!current.has(entry.symbol) && timelines.get(id)?.at(-1)?.type === 'EXIT') {
        add(id, { type: 'RETURN', at: report.publishedAt, reason: null })
      }
      current.set(entry.symbol, id)
    }
    for (const candidate of report.candidates) {
      const id = idOf(candidate)
      if (id) current.set(candidate.symbol, id)
    }
  }
  return timelines
}

/** Derive a read-only view of published decisions with their existing identities. */
export function recommendationMemory(journal: SignalJournalRow[], reports: MonitorReport[], listed: MonitorCandidate[]) {
  const timeline = eventsOf(reports)
  const current = new Set(listed.map(idOf))
  const latest = new Map<string, RecommendationMemoryRow>()
  const rows: RecommendationMemoryRow[] = []
  const chronological = [...journal].sort((a, b) => Date.parse(a.candidate.publishedAt) - Date.parse(b.candidate.publishedAt))
  for (const record of chronological) {
    const candidate = record.candidate
    const prior = latest.get(candidate.symbol)
    const strategies = strategiesOf(record)
    const newEvidence = prior ? newEvidenceOf(prior, strategies, candidate.publishedAt) : []
    const row: RecommendationMemoryRow = {
      id: record.signal_id, symbol: candidate.symbol, name: candidate.name, sector: candidate.sector ?? null,
      publishedAt: candidate.publishedAt, kind: !prior ? 'FIRST' : newEvidence.length ? 'NEW_SETUP' : 'REENTRY',
      status: record.status, listed: current.has(record.signal_id),
      tracking: record.status === 'OPEN' || record.status === 'TRIGGERED',
      entry: candidate.entry, stop: candidate.stop, target: candidate.target, combinedScore: candidate.combinedScore,
      strategies, newEvidence, comparisonV2: candidate.comparisonV2,
      previous: prior ? { id: prior.id, at: prior.publishedAt, status: prior.status,
        exit: prior.events.filter(event => event.type === 'EXIT' && before(event.at, candidate.publishedAt)).at(-1) ?? null } : null,
      events: timeline.get(record.signal_id) ?? [],
      outcomeAt: record.trade?.exitDate ?? record.outcome?.observedAt ?? null,
      resultR: record.trade?.rMultiple ?? null,
    }
    rows.push(row)
    latest.set(row.symbol, row)
  }
  return rows.reverse()
}

