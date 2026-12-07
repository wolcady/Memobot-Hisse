export const modelPortfolioPath = '/api/bist/model-portfolio'

export interface ModelPortfolioRules {
  size: number
  positionLimit: number
  sectorLimit: number
  replacementGain: number
}

export interface ModelPortfolioHolding {
  symbol: string
  sector: string
  weight: number
  score: number
}

export interface ModelPortfolioCandidate {
  symbol: string
  sector: string
  score: number | null
  decision: 'BUY' | 'HOLD' | 'EXIT' | 'WAIT_DATA'
  reason: string
}

export interface ModelPortfolioMove {
  symbol: string
  sector: string
  action: 'AL' | 'TUT' | 'ÇIKAR'
  score: number | null
  previousWeight: number
  targetWeight: number
  reason: string
}

export interface ModelPortfolioView {
  state: 'POLICY_PENDING' | 'RUNNING'
  account?: ModelPortfolioAccount
  revisions?: ModelPortfolioRevision[]
  nextReview?: { sessionDate: string; closeAt: string } | null
  preview: {
    day: string
    priceAt: string | null
    rules: ModelPortfolioRules
    decisions: ModelPortfolioMove[]
    targetCash: number
    candidateCount: number
  } | null
}


export interface ModelPortfolioPosition {
  symbol: string
  sector: string
  units: number
  unitCost: number
  entryDay: string
  stop: number | null
  mark: number
  markDay: string
  score: number
}

export interface ModelPortfolioAccount {
  cash: number
  value: number
  startingCash: number
  fees: number
  positions: ModelPortfolioPosition[]
}

export interface ModelPortfolioFill {
  symbol: string
  action: 'AL' | 'ÇIKAR'
  state: 'FILLED' | 'SKIPPED'
  units: number
  price: number | null
  fee: number
  reason: string
}

export interface ModelPortfolioLiquidity {
  symbol: string
  sample: number
  medianTurnover: number | null
  status: 'PASSED' | 'BELOW_FLOOR' | 'MISSING_HISTORY'
}

export interface ModelPortfolioRevision {
  week: string
  day: string
  executeDay: string
  recordedAt: string
  settledAt: string | null
  sourceReport: string
  sourcePolicy: 'monitor-legacy-1'
  decisions: ModelPortfolioMove[]
  liquidityChecks?: ModelPortfolioLiquidity[]
  fills: ModelPortfolioFill[]
  value: number | null
  cash: number | null
  benchmark: number | null
  settledBenchmark?: number | null
  stops: Record<string, number>
}
