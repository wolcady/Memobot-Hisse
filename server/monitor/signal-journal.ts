import { canonicalStrategyId, modelStrategyId, strategyModelNames } from '../../shared/models.ts'
import type { MonitorCandidate, MonitorOutcome, MonitorReport, TradeRecord } from '../../shared/monitor.ts'
import type { SignalJournalRow, StrategyJournalRow } from '../../shared/signal-journal.ts'
import { strategyCatalog } from '../../shared/strategy.ts'
import { localDay, shiftDay } from '../bist/calendar.ts'
import { performanceStats } from './ledger.ts'

const labels = new Set<string>(strategyCatalog.map(row => row.name))

function candidateStrategies(candidate: MonitorCandidate) {
  if (candidate.primaryStrategy) return [candidate.primaryStrategy, ...(candidate.supportingStrategies ?? [])]
  return [...new Set(candidate.signals ?? [])].map(strategy_id => ({ strategy_id, strategy_version: null, timeframe: null }))
}

function outcomeState(outcome: MonitorOutcome | null): SignalJournalRow['status'] {
  if (!outcome || outcome.status === 'PENDING') return 'CANDIDATE'
  if (outcome.status === 'AT_CLOSE') return 'OPEN'
  if (outcome.status === 'TARGET_SEEN') return 'TARGET'
  if (outcome.status === 'STOP_SEEN') return 'STOP'
  return outcome.status
}

export function signalJournal(reports: MonitorReport[], trades: TradeRecord[], through: string, activations: MonitorOutcome[] = []): SignalJournalRow[] {
  const rows = new Map<string, SignalJournalRow>()
  for (const report of reports) {
    if (report.sessionDate > through || report.kind === 'WEEKLY') continue
    for (const candidate of [...report.entries, ...report.candidates]) {
      const published = Date.parse(candidate.publishedAt)
      if (!Number.isFinite(published) || localDay(published) !== report.sessionDate) continue
      const id = candidate.signal_id ?? report.sessionDate + '/' + candidate.symbol
      if (rows.has(id)) continue
        const [primaryStrategy, ...supportingStrategies] = candidateStrategies(candidate).map(strategy =>
        ({ ...strategy, strategyKey: canonicalStrategyId(strategy.strategy_id) }))
      const legacyStrategyLabels = primaryStrategy ? [] : candidate.reasons.filter(reason => {
        const [name, frame] = reason.split(' · ')
        return labels.has(name) && (frame === 'Günlük' || frame === 'Haftalık')
      })
      rows.set(id, { signal_id: id, day: report.sessionDate, candidate, primaryStrategy: primaryStrategy ?? null,
        supportingStrategies, legacyStrategyLabels, status: 'CANDIDATE', outcome: null, trade: null })
    }
  }
  for (const report of reports) if (report.kind === 'CLOSE' && report.sessionDate <= through) {
    for (const outcome of report.outcomes) {
      const row = rows.get(outcome.signal_id ?? report.sessionDate + '/' + outcome.symbol)
      if (!row || row.candidate.publishedAt !== outcome.publishedAt) continue
      row.outcome = outcome
      row.status = outcomeState(outcome)
    }
  }
  for (const outcome of activations) {
    const row = outcome.signal_id && rows.get(outcome.signal_id)
    if (!row || row.outcome || !outcome.activatedAt || row.candidate.publishedAt !== outcome.publishedAt) continue
    row.status = 'TRIGGERED'
    row.outcome = outcome
  }
  for (const trade of trades) {
    if (trade.sessionDate > through || (trade.exitDate && trade.exitDate > through)) continue
    const row = rows.get(trade.signal_id ?? trade.id)
    if (!row || trade.symbol !== row.candidate.symbol || trade.publishedAt !== row.candidate.publishedAt) continue
    row.trade = trade
    row.status = trade.status
  }
  return [...rows.values()].sort((a, b) => b.candidate.publishedAt.localeCompare(a.candidate.publishedAt) ||
    a.candidate.symbol.localeCompare(b.candidate.symbol))
}

export function strategyJournal(signals: SignalJournalRow[], day: string): StrategyJournalRow[] {
  return Object.entries(strategyModelNames).map(([id, name]) => {
    const cohort = signals.filter(row => [row.primaryStrategy, ...row.supportingStrategies].some(
      entry => entry && modelStrategyId(entry.strategy_id) === id))
    return { id, name, periods: [7, 30, 90].map(days => {
      const from = shiftDay(day, 1 - days)
      const selected = cohort.filter(row => row.day >= from && row.day <= day)
      const trades = selected.flatMap(row => row.trade && row.trade.exitDate && row.trade.exitDate <= day &&
        ['TARGET', 'STOP', 'TIMEOUT'].includes(row.trade.status) ? [row.trade] : [])
      const values = trades.flatMap(row => row.returnPercent === null ? [] : [row.returnPercent]).sort((a, b) => a - b)
      const middle = Math.floor(values.length / 2)
      const medianReturn = values.length === 0 ? null : values.length % 2 ? values[middle] : (values[middle] + values[middle - 1]) / 2
      return { days, from, through: day, candidates: selected.length,
        triggered: selected.filter(row => row.outcome?.modelEntry != null || row.trade?.entry != null).length,
        open: selected.filter(row => row.status === 'OPEN' || row.status === 'TRIGGERED').length, closed: trades.length,
        ambiguous: selected.filter(row => row.status === 'AMBIGUOUS').length,
        dataMissing: selected.filter(row => row.status === 'DATA_MISSING').length,
        ...performanceStats(trades), medianReturn,
        samples: { return: values.length, r: trades.filter(row => row.rMultiple !== null).length,
          mfe: trades.filter(row => row.mfeR !== null).length, mae: trades.filter(row => row.maeR !== null).length,
          holding: trades.length, benchmark: trades.filter(row => row.returnPercent !== null && row.indexEntry && row.indexExit).length },
      }
    }) }
  })
}
