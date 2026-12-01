import type { DecisionModel } from '../../shared/decision.ts'

export const decisionModel = {
  version: 'bist-decision-3',
  weights: { fundamental: 0.60, technical: 0.40 },
  thresholds: {
    disagreement: 25,
    highRisk: { combined: 30, component: 35 },
    exit: 45,
    strongBuy: { combined: 80, fundamental: 70, technical: 60 },
    buy: { combined: 65, fundamental: 55, technical: 50 },
  },
  minimumCoverage: 75,
  maxFundamentalAgeDays: 7,
  maxReportAgeDays: 185,
  newsLookbackDays: 90,
} as const satisfies DecisionModel
