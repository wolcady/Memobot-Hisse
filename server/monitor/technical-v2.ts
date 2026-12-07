// Comparison policy. Promotion to live ranking requires a separate threshold policy.
export const technicalV2Version = 'technical-v2-comparison-2'
export const technicalV2Caps = {
  setup: 25,
  statistics: 15,
  levels: 25,
  market: 20,
  liquidity: 15,
} as const

type Component = Exclude<keyof typeof technicalV2Caps, 'statistics'>

const coreFamilies = [
  'RULE_SETUP', 'SUPPORT_REFERENCE', 'BREAKOUT_STRUCTURE', 'STRUCTURAL_STOP', 'RESISTANCE_ROOM',
  'BIST_TREND', 'BIST_BREADTH', 'SECTOR_STRENGTH', 'STOCK_SECTOR_STRENGTH', 'VOLUME_CONFIRMATION', 'TURNOVER',
] as const
export interface TechnicalV2Evidence {
  id: string
  family: string
  component: keyof typeof technicalV2Caps
  points: number
  observedAt: string
  sourceAt: string
  approved: boolean
  observation?: {value: number; sample: number; version: string}
}

export function technicalV2(evidence: readonly TechnicalV2Evidence[], decisionAt: string) {
  const cutoff = Date.parse(decisionAt)
  if (!Number.isFinite(cutoff)) throw new RangeError('Geçersiz karar zamanı')
  const selected = new Map<string, TechnicalV2Evidence>()
  for (const item of evidence) {
    if (!item.approved || !item.id || !item.family || !Number.isFinite(item.points)) continue
    const sourceAt = Date.parse(item.sourceAt)
    const observedAt = Date.parse(item.observedAt)
    if (!Number.isFinite(sourceAt) || !Number.isFinite(observedAt) || sourceAt > observedAt || observedAt > cutoff) continue
    const cap = technicalV2Caps[item.component]
    const points = Math.min(cap, Math.max(item.component === 'statistics' ? -cap : 0, item.points))
    const prior = selected.get(item.family)
    if (!prior || Math.abs(points) > Math.abs(prior.points) ||
      (Math.abs(points) === Math.abs(prior.points) &&
        (points < prior.points || (points === prior.points && item.id < prior.id)))) {
      selected.set(item.family, { ...item, points })
    }
  }
  const accepted = [...selected.values()].sort((left, right) => left.family.localeCompare(right.family))
  const tally = (component: keyof typeof technicalV2Caps) => accepted.filter(item => item.component === component)
    .reduce((total, item) => total + item.points, 0)
  const score = (component: Component) => Math.min(technicalV2Caps[component], tally(component))
  const setup = score('setup')
  const statistics = Math.min(15, Math.max(-15, tally('statistics')))
  const levels = score('levels')
  const market = score('market')
  const liquidity = score('liquidity')
  const strategy = Math.max(0, Math.min(40, setup + statistics))
  const missing = (['setup', 'levels', 'market', 'liquidity'] as const)
    .filter(component => !accepted.some(item => item.component === component))
  return {
    version: technicalV2Version,
    total: missing.length ? null : strategy + levels + market + liquidity,
    breakdown: { setup, statistics, strategy, levels, market, liquidity },
    missing,
    missingFamilies: coreFamilies.filter(family => !selected.has(family)),
    accepted,
  }
}
