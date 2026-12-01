import type { BistMarketSnapshot, DecisionFrame } from './bist.ts'
import type { DecisionBulletins } from './bulletins.ts'
import type { CombinedLabel, FinancialRisk, FundamentalReportRef, FundamentalResult } from './fundamental.ts'
import type { NewsDecisionSnapshot, NewsEvent } from './news.ts'
import type { StrategyDecision, TechnicalRun } from './strategy.ts'

export const decisionPath = '/api/bist/decisions'

export type DecisionLabel = CombinedLabel | 'DEĞERLENDİRİLEMİYOR'
export type DecisionRule = 'INSUFFICIENT_DATA' | 'CRITICAL_RISK' | 'LOW_SCORES' | 'HELD_EXIT' | 'EXIT_SCORE'
  | 'DIVERGENCE' | 'AGENT_CONFLICT' | 'BUY_BLOCKED' | 'BULLETIN_CONFLICT' | 'STRONG_BUY' | 'BUY' | 'NEUTRAL'

export interface DecisionModel {
  version: string
  weights: { fundamental: number; technical: number }
  thresholds: {
    disagreement: number
    highRisk: { combined: number; component: number }
    exit: number
    strongBuy: { combined: number; fundamental: number; technical: number }
    buy: { combined: number; fundamental: number; technical: number }
  }
  minimumCoverage: number
  maxFundamentalAgeDays: number
  maxReportAgeDays: number
  newsLookbackDays: number
}

export type SignalSummary = Pick<StrategyDecision, 'id' | 'name' | 'frame' | 'status' | 'recommendation' | 'explanation' | 'candleClosedAt'>

export interface DecisionTechnicalInput {
  id: string
  ruleVersion: string
  decidedAt: string
  frame: DecisionFrame | null
  priceAt: string | null
  direction: TechnicalRun['technical_direction'] | null
  reason: string | null
  signals: Record<'supporting' | 'opposing' | 'waiting' | 'unavailable', SignalSummary[]>
}

export interface DecisionFundamentalInput extends Pick<FundamentalResult, 'coverage' | 'profile' | 'source' | 'status'> {
  id: string
  modelVersion: string
  asOf: string
  recordedAt: string
  report: FundamentalReportRef | null
  risks: FinancialRisk[]
}

export interface DecisionNewsItem {
  event: NewsEvent
  verified: boolean
  effect: 'CONTEXT' | 'ALREADY_REFLECTED' | 'SUPERSEDED' | 'BLOCK_BUY' | 'HIGH_RISK'
  reason: string
}

export interface DecisionNewsInput extends Omit<NewsDecisionSnapshot, 'events'> {
  coverage: 'AVAILABLE' | 'PARTIAL' | 'UNAVAILABLE'
  items: DecisionNewsItem[]
  affectedLabel: boolean
}

export interface DecisionRun {
  id: string
  symbol: string
  frame: DecisionFrame
  analysis_as_of: string
  recordedAt: string
  evaluationMode?: 'LIVE' | 'REPLAY'
  holding: boolean | null
  model: DecisionModel
  status: 'READY' | 'INSUFFICIENT_DATA'
  label: DecisionLabel
  rule: DecisionRule
  fundamental_score: number | null
  technical_score: number | null
  combined_score: number | null
  disagreement: number | null
  diverging: boolean
  market: BistMarketSnapshot | null
  fundamental: DecisionFundamentalInput | null
  technical: DecisionTechnicalInput | null
  news: DecisionNewsInput
  bulletins?: DecisionBulletins
  issues: string[]
  explanation: string
}

export interface DecisionPage {
  symbol: string
  frame: DecisionFrame
  canRecord: boolean
  model: DecisionModel
  run: DecisionRun | null
  history: Pick<DecisionRun, 'id' | 'analysis_as_of' | 'recordedAt' | 'label'>[]
}
