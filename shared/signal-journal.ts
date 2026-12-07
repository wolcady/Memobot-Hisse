import type { MonitorCandidate, MonitorOutcome, PerformanceStats, SignalStrategy, TradeRecord } from './monitor.ts'

export interface SignalJournalRow {
  signal_id: string
  day: string
  candidate: MonitorCandidate
  primaryStrategy: SignalStrategy | null
  supportingStrategies: SignalStrategy[]
  legacyStrategyLabels: string[]
  status: 'CANDIDATE' | 'TRIGGERED' | 'OPEN' | 'TARGET' | 'STOP' | 'TIMEOUT' | 'CANCELLED' | 'AMBIGUOUS' | 'DATA_MISSING' | 'NO_TRIGGER'
  outcome: MonitorOutcome | null
  trade: TradeRecord | null
}
export type StrategyPeriod = PerformanceStats & {
  days: number
  from: string
  through: string
  candidates: number
  triggered: number
  open: number
  closed: number
  ambiguous: number
  dataMissing: number
  medianReturn: number | null
  samples: { return: number; r: number; mfe: number; mae: number; holding: number; benchmark: number }
}
export interface StrategyJournalRow { id: string; name: string; periods: StrategyPeriod[] }
export const signalStatusLabels: Record<SignalJournalRow['status'], string> = {
  CANDIDATE: 'Aday', TRIGGERED: 'Tetiklendi', OPEN: 'Açık', TARGET: 'Hedef', STOP: 'Stop', TIMEOUT: 'Süre doldu',
  CANCELLED: 'İptal', AMBIGUOUS: 'Stop/hedef sırası belirsiz', DATA_MISSING: 'Veri yetersiz', NO_TRIGGER: 'Tetiklenmedi',
}
