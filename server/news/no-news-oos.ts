export type NewsOosState = 'no-news' | 'pass' | 'veto'

export interface NewsOosObservation {
  candidateId: string
  partition: 'locked-oos'
  decisionAt: string
  outcomeAt: string
  coverageComplete: true
  state: NewsOosState
  newsAvailableAt?: string
  forwardNetReturn: number
}

export interface NewsOosComparison {
  protocol: 'news-overlay-vs-no-news-v1'
  observations: number
  control: { candidates: number; profitable: number; netReturn: number }
  newsOverlay: { executed: number; vetoed: number; netReturn: number }
  falseVetoes: number
  profitableOpportunities: number
  missedOpportunityRate: number | null
  vetoPrecision: number | null
  lossesAvoided: number
  incrementalNetReturn: number
}

const validTime = (value: string) => {
  const time = Date.parse(value)
  if (!Number.isFinite(time) || new Date(time).toISOString() !== value) throw new Error('invalid UTC timestamp')
  return time
}

/**
 * Paired, locked-OOS estimate of a news veto overlay against the same no-news
 * candidate set. Returns must be realized net of the predeclared costs.
 * This descriptive evaluator does not establish statistical significance.
 */
export function compareNewsOverlayToNoNews(input: readonly NewsOosObservation[]): NewsOosComparison {
  if (!Array.isArray(input) || input.length === 0 || input.length > 1_000_000) {
    throw new Error('invalid OOS observations')
  }
  const ids = new Set<string>()
  let controlReturn = 0
  let overlayReturn = 0
  let vetoes = 0
  let falseVetoes = 0
  let profitable = 0
  let lossesAvoided = 0
  let executed = 0

  for (const row of input) {
    if (!row || typeof row.candidateId !== 'string' || !row.candidateId.trim() || ids.has(row.candidateId) ||
        row.partition !== 'locked-oos' || row.coverageComplete !== true ||
        !['no-news', 'pass', 'veto'].includes(row.state) ||
        typeof row.forwardNetReturn !== 'number' || !Number.isFinite(row.forwardNetReturn) ||
        row.forwardNetReturn <= -1) throw new Error('invalid or non-comparable OOS observation')
    ids.add(row.candidateId)
    const decision = validTime(row.decisionAt)
    const outcome = validTime(row.outcomeAt)
    if (outcome <= decision) throw new Error('outcome must follow decision')
    if (row.state === 'no-news') {
      if (row.newsAvailableAt !== undefined) throw new Error('no-news row cannot have a news timestamp')
    } else {
      if (typeof row.newsAvailableAt !== 'string' || validTime(row.newsAvailableAt) > decision) {
        throw new Error('news must be available by the decision time')
      }
    }

    controlReturn += row.forwardNetReturn
    if (row.forwardNetReturn > 0) profitable += 1
    if (row.state === 'veto') {
      vetoes += 1
      if (row.forwardNetReturn > 0) falseVetoes += 1
      if (row.forwardNetReturn < 0) lossesAvoided += 1
    } else {
      executed += 1
      overlayReturn += row.forwardNetReturn
    }
  }

  return {
    protocol: 'news-overlay-vs-no-news-v1',
    observations: input.length,
    control: { candidates: input.length, profitable, netReturn: controlReturn },
    newsOverlay: { executed, vetoed: vetoes, netReturn: overlayReturn },
    falseVetoes,
    profitableOpportunities: profitable,
    missedOpportunityRate: profitable ? falseVetoes / profitable : null,
    vetoPrecision: vetoes ? lossesAvoided / vetoes : null,
    lossesAvoided,
    incrementalNetReturn: overlayReturn - controlReturn,
  }
}
