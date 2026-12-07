import type { SignalJournalRow } from './signal-journal.ts'

export type MemoryStatus = SignalJournalRow['status']
export type MemoryKind = 'FIRST' | 'REENTRY' | 'NEW_SETUP'
export const memoryKindLabels: Record<MemoryKind, string> = {
  FIRST: 'İlk kayıt', REENTRY: 'Yeniden giriş', NEW_SETUP: 'Yeni kurulum',
}

export interface MemoryStrategy {
  id: string
  name: string
  version: string | null
  closedAt: string | null
}

export interface MemoryEvent {
  type: 'EXIT' | 'RETURN'
  at: string
  reason: string | null
}

export interface RecommendationMemoryRow {
  id: string
  symbol: string
  name: string
  sector: string | null
  publishedAt: string
  kind: MemoryKind
  status: MemoryStatus
  listed: boolean
  tracking: boolean
  entry: number
  stop: number
  target: number
  combinedScore: number
  comparisonV2?: import('./monitor.ts').MonitorCandidate['comparisonV2']
  strategies: MemoryStrategy[]
  newEvidence: string[]
  previous: { id: string; at: string; status: MemoryStatus; exit: MemoryEvent | null } | null
  events: MemoryEvent[]
  outcomeAt: string | null
  resultR: number | null
}

export interface RecommendationMemoryData {
  rows: RecommendationMemoryRow[]
  asOf: string
}

export const memoryResolved = (status: MemoryStatus) => status === 'TARGET' || status === 'STOP' || status === 'TIMEOUT'

