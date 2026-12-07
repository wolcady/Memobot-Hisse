import type { UsMarketPulse, UsScanDecision, UsScanReport } from '../../shared/us-market.ts'
import type { Bar } from '../strategy/data.ts'

export const sectorEtfs = ['XLB', 'XLC', 'XLE', 'XLF', 'XLI', 'XLK', 'XLP', 'XLRE', 'XLU', 'XLV', 'XLY'] as const
export const pulseSymbols = [...sectorEtfs, 'IWM'] as const
type SectorEtf = typeof sectorEtfs[number]
const proxyRules: readonly [RegExp, SectorEtf][] = [
  [/^(?:13|29)/, 'XLE'], [/^(?:283|384|80)/, 'XLV'], [/^(?:357|367|737)/, 'XLK'],
  [/^(?:60|61|62|63|64)/, 'XLF'], [/^(?:65|6798)/, 'XLRE'], [/^(?:48[124]|78)/, 'XLC'],
  [/^49[1-4]/, 'XLU'], [/^(?:10|14|26|33)/, 'XLB'], [/^(?:20|21|54)/, 'XLP'],
  [/^(?:37[15]|52|53|56|57|58|70)/, 'XLY'], [/^(?:35[1-6]|372|38[12]|42|45)/, 'XLI'],
]

export function usSectorProxy(sic?: string): SectorEtf | undefined {
  return sic && /^\d{4}$/.test(sic) ? proxyRules.find(([rule]) => rule.test(sic))?.[1] : undefined
}

export function sessionPulse(bars: readonly Bar[], asOf: string | null) {
  const latest = bars.at(-1)
  const missing = { changePercent: null, volume: null, dollarVolume: null }
  if (!latest || latest.end !== asOf) return missing
  const session = bars.filter(bar => bar.session === latest.session)
  const start = session[0]
  if (!start || start.sessionIndex !== 0 || session.length !== latest.sessionIndex + 1 ||
    session.some((bar, index) => bar.sessionIndex !== index || bar.sessionSize !== latest.sessionSize ||
      !Number.isFinite(bar.open) || !Number.isFinite(bar.close) || bar.open <= 0 || bar.close <= 0 ||
      (index > 0 && bar.start !== session[index - 1].end))) return missing
  const volumeKnown = session.every(bar => bar.volume !== null && Number.isFinite(bar.volume) && bar.volume >= 0)
  return {
    changePercent: (latest.close / start.open - 1) * 100,
    volume: volumeKnown ? session.reduce((sum, bar) => sum + (bar.volume ?? 0), 0) : null,
    dollarVolume: volumeKnown ? session.reduce((sum, bar) => sum + (bar.volume ?? 0) * bar.close, 0) : null,
  }
}

export function usMarketPulse(rows: ReadonlyMap<string, readonly Bar[]>, asOf: string | null): UsMarketPulse {
  const sectors = sectorEtfs.map(symbol => ({ symbol, ...sessionPulse(rows.get(symbol) ?? [], asOf) }))
  const changes = sectors.flatMap(sector => sector.changePercent === null ? [] : [sector.changePercent])
  return {
    asOf, total: sectors.length, rising: changes.filter(value => value > 0).length, falling: changes.filter(value => value < 0).length,
    flat: changes.filter(value => value === 0).length, missing: sectors.length - changes.length, sectors,
    smallCapsPercent: sessionPulse(rows.get('IWM') ?? [], asOf).changePercent,
  }
}

/** Diagnostic only: sector ETF participation is a proxy, not stock-universe breadth. */
export function sectorParticipation(pulse: UsMarketPulse) {
  const observed = pulse.total - pulse.missing
  const coverage = pulse.total > 0 ? observed / pulse.total : 0
  if (observed < 8 || coverage < 0.7) return { coverage, netBreadthPercent: null, state: 'INSUFFICIENT' as const }
  const netBreadthPercent = 100 * (pulse.rising - pulse.falling) / observed
  const state = netBreadthPercent >= 40 ? 'POSITIVE' as const : netBreadthPercent <= -40 ? 'NEGATIVE' as const : 'MIXED' as const
  return { coverage, netBreadthPercent, state }
}


/** Signed context score: positive supports upside, negative supports downside.
 * Diagnostic only; ETF breadth is not full-market constituent breadth.
 */
export function usMarketContextPreview(input: {
  regime: UsScanReport['results'][number]['regime']
  pulse: UsMarketPulse
  marketBarEnd: string | null
  sectorChange: number | null
  relativePoints: number | null
}): NonNullable<UsScanDecision['marketContextPreview']> {
  const { regime, pulse, marketBarEnd } = input
  const participation = sectorParticipation(pulse)
  const finite = (value: number | null) => value !== null && Number.isFinite(value) ? value : null
  const fresh = marketBarEnd !== null && pulse.asOf === marketBarEnd
  const breadth = fresh ? finite(participation.netBreadthPercent) : null
  const smallCaps = fresh ? finite(pulse.smallCapsPercent) : null
  const sector = fresh ? finite(input.sectorChange) : null
  const relative = fresh ? finite(input.relativePoints) : null
  const base = { version: 'us-market-context-shadow-1', status: 'SHADOW' as const, breadth, smallCaps, sector, relative }
  if (regime === 'VERİ_EKSİK' || breadth === null || smallCaps === null || sector === null || relative === null) {
    return { ...base, state: 'INSUFFICIENT', score: null }
  }
  const clamp = (n: number) => Math.max(-1, Math.min(1, n))
  const benchmark = regime === 'ALIM_LEHİNE' ? 1 : regime === 'RİSKLİ' ? -1 : 0
  const score = Math.round(35 * benchmark + 25 * clamp(breadth / 100) + 15 * clamp(smallCaps / 1) +
    15 * clamp(sector / 1) + 10 * clamp(relative / 1))
  return { ...base, score, state: score >= 35 ? 'RISK_ON' : score <= -35 ? 'RISK_OFF' : 'MIXED' }
}
