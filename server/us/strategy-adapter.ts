import { initialStrategySelection } from '../../shared/strategy.ts'
import type { AnalysisFrame } from '../../shared/strategy.ts'
import type { UsTechnicalStrategy } from '../../shared/us-market.ts'
import type { Frames } from '../strategy/data.ts'
import { donchian, meanReversion, vwapReclaim, volatilitySqueeze, priorSessionSweep } from '../strategy/simple.ts'
import { fvgRetest, fibonacci, orderBlock, supplyDemand } from '../strategy/structure.ts'
import { pivotBreakRetest, smartMoney } from '../strategy/market-structure.ts'
import { legacyRuleSettings } from '../strategy/settings.ts'
import { unavailable } from '../strategy/rules.ts'
import type { Rule, RuleEvaluation } from '../strategy/rules.ts'

interface Spec { rule: Rule; frame: AnalysisFrame; higher?: AnalysisFrame; minimum: number; upperMinimum?: number }
export const usSharedRules = {
  S03: { rule: fvgRetest, frame: '4h', minimum: 205 },
  S04: { rule: donchian, frame: '1h', minimum: 21 },
  S05: { rule: meanReversion, frame: '15m', higher: '1h', minimum: 21, upperMinimum: 28 },
  S06: { rule: vwapReclaim, frame: '15m', minimum: 2 },
  S07: { rule: volatilitySqueeze, frame: '15m', minimum: 121 },
  S09: { rule: priorSessionSweep, frame: '15m', minimum: 14 },
  S12: { rule: fibonacci, frame: '4h', minimum: 200 },
  S13: { rule: orderBlock, frame: '1h', higher: '4h', minimum: 14, upperMinimum: 200 },
  S14: { rule: supplyDemand, frame: '15m', higher: '4h', minimum: 14, upperMinimum: 200 },
  S15: { rule: pivotBreakRetest, frame: '15m', higher: '4h', minimum: 14, upperMinimum: 14 },
  S16_SMART_MONEY_STRUCTURE_LIQUIDITY: { rule: smartMoney, frame: '15m', higher: '1h', minimum: 14, upperMinimum: 8 },
} satisfies Partial<Record<UsTechnicalStrategy, Spec>>
export const usSharedRuleVersion = 'us-shared-intraday-1'
export function sharedUsSpec(id: UsTechnicalStrategy): Spec | undefined {
  return (usSharedRules as Partial<Record<UsTechnicalStrategy, Spec>>)[id]
}
export function evaluateSharedUsRule(id: UsTechnicalStrategy, frames: Frames): RuleEvaluation {
  if (id === 'S08' || id === 'S11') return unavailable('Kripto perpetual stratejisi; ABD paylarına uygulanamaz.')
  if (id === 'S10') return unavailable('Alpaca OHLCV, doğrulanmış agresif işlem yönünü sağlamıyor; CVD hesaplanmadı.')
  const spec = sharedUsSpec(id)
  if (!spec) return unavailable('Ortak strateji bulunamadı.')
  const main = frames[spec.frame]
  const end = main.bars.at(-1)?.end
  const upper = spec.higher ? frames[spec.higher] : undefined
  const higher = upper?.bars.filter(bar => end && bar.end <= end) ?? []
  if (main.failure || main.bars.length < spec.minimum) return unavailable(main.failure ?? spec.frame + ' geçmişi yetersiz: ' + main.bars.length + '/' + spec.minimum)
  if (upper && (upper.failure || higher.length < (spec.upperMinimum ?? 0))) return unavailable(upper.failure ?? spec.higher + ' geçmişi yetersiz: ' + higher.length + '/' + spec.upperMinimum)
  // US profile uses ATR buffers for structural rules without inventing historical tick sizes.
  const settings = { ...legacyRuleSettings, requireHistoricalTick: false }
  const result = spec.rule({ bars: main.bars, higher, selection: initialStrategySelection(), settings })
  // Higher-timeframe triggers are valid only on the scan's exact completed candle.
  if (end !== frames['15m'].bars.at(-1)?.end && result.side) return { ...result, side: undefined, levels: undefined, explanation: 'Üst aralık tetiği önceki kapanışa ait; yeni sinyal üretilmedi.' }
  return { ...result, explanation: result.explanation.replaceAll('BIST seansı', 'ABD normal seansı').replaceAll('BIST seansının', 'ABD normal seansının') }
}
