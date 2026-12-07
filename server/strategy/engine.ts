import type { BistAgentStatus } from '../../shared/bist.ts'
import { modelObservations } from '../statistics/observations.ts'
import { bistSwingProfile, bistSwingStrategies, isVersionedStrategy, strategyCatalog, supertrendId } from '../../shared/strategy.ts'
import type {
  AnalysisFrame, DecisionStatus, EvaluationInput, StrategyDecision, StrategyDefinition, StrategyId, StrategySelection,
} from '../../shared/strategy.ts'
import type { Bar, Frames } from './data.ts'
import { closedIndex } from './indicators.ts'
import { alphaTrend, cvdDivergence, donchian, emaBreakout, meanReversion, priorSessionSweep, volatilitySqueeze, vwapReclaim } from './simple.ts'
import { fibonacci, fvgRetest, orderBlock, supplyDemand } from './structure.ts'
import { pivotBreakRetest, smartMoney } from './market-structure.ts'
import { alphaV2Higher, alphaV2Minimum, alphaV2Parameters, alphaV2Unavailable } from './alpha-trend-v2.ts'
import { emaV2Higher, emaV2Minimum, emaV2Parameters, emaV2Unavailable } from './ema-v2.ts'
import { supertrendRule } from './supertrend.ts'
import type { Rule, RuleEvaluation } from './rules.ts'
import { ruleSettings } from './settings.ts'
import type { RuleSettings } from './settings.ts'

interface RuleSpec {
  apply: Rule
  bars: number | ((settings: RuleSettings, selection: StrategySelection) => number)
  upperBars?: number | ((settings: RuleSettings) => number)
}

const rules: Partial<Record<StrategyId, RuleSpec>> = {
  [supertrendId]: { apply: ({ supertrend }) => supertrend ?? supertrendRule(), bars: 29, upperBars: 11 },
  S01: { apply: alphaTrend, bars: ({ alphaPeriod }) => alphaPeriod + 4 },
  S02: { apply: emaBreakout, bars: ({ trend }) => trend.slow + 1 },
  S03: { apply: fvgRetest, bars: ({ trend }) => trend.slow + 5 },
  S04: { apply: donchian, bars: ({ donchianPeriod }) => donchianPeriod + 1 },
  S05: { apply: meanReversion, bars: 21, upperBars: 28 },
  S06: { apply: vwapReclaim, bars: 2 },
  S07: { apply: volatilitySqueeze, bars: 121 },
  S09: { apply: priorSessionSweep, bars: 14 },
  S10: { apply: cvdDivergence, bars: (_, { parameters }) => Math.max(14, parameters.cvdPivotBars * 3 + 3) },
  S12: { apply: fibonacci, bars: ({ trend }) => trend.slow },
  S13: { apply: orderBlock, bars: ({ atr }) => atr, upperBars: ({ upperTrend }) => upperTrend.slow },
  S14: { apply: supplyDemand, bars: ({ atr }) => atr, upperBars: ({ upperTrend }) => upperTrend.slow },
  S15: { apply: pivotBreakRetest, bars: ({ atr }) => atr, upperBars: ({ upperAtr }) => upperAtr },
  S16_SMART_MONEY_STRUCTURE_LIQUIDITY: { apply: smartMoney, bars: ({ atr }) => atr, upperBars: 8 },
}

export const ruleVersion = 'bist-technical-1'
export const bistSwingRuleVersion = 'bist-swing-1'

function parametersFor(id: StrategyId, selection: StrategySelection, settings: RuleSettings): StrategyDecision['parameters'] {
  const p = selection.parameters
  const { atr, trend, upperTrend } = settings
  switch (id) {
    case 'S01': return { AP: settings.alphaPeriod, katsayı: settings.alphaMultiplier, ATR: 'SMA True Range', MFI: 'HLC3', çizgiGecikmesi: 2 }
    case 'S02': return { girişEMA: trend.entry, hızlıEMA: trend.fast, yavaşEMA: trend.slow,
      mevcutLong: selection.holding ? 'Var' : 'Bildirilmedi' }
    case 'S03': return { ATR: atr, EMA: trend.slow, eğimMumu: 5, gövdeATR: 0.5, boşlukATR: settings.fvgMinGap,
      geçerliMum: settings.fvgWindow, stopATR: settings.fvgStopAtr, hedefR: 2 }
    case 'S04': return { kanal: settings.donchianPeriod, ATR: atr, stopATR: p.donchianStopAtr, hedefR: p.donchianTargetR }
    case 'S05': return { Bollinger: 20, sapma: 2, RSI: settings.reversionRsi, ADX: 14, ADXeşiği: 20, ATR: atr,
      düşükRSI: p.reversionLowRsi, yüksekRSI: p.reversionHighRsi, stopATR: p.reversionStopAtr }
    case 'S06': return { fiyat: 'HLC3', VWAP: 'BIST seansı' }
    case 'S07': return { Bollinger: 20, sapma: 2, genişlikMumu: 100, yüzdelik: p.squeezePercentile, hacimMumu: 20,
      hacimOranı: p.squeezeVolumeRatio, ATR: atr, stopATR: p.squeezeStopAtr }
    case 'S09': return { ATR: 14, stopATR: p.sweepStopAtr, teyitMumu: p.sweepConfirmBars }
    case 'S10': return { ATR: 14, pivotSolSağ: p.cvdPivotBars, stopATR: p.cvdStopAtr, CVD: 'Gerçek işlem yönü' }
    case 'S12': return { hızlıEMA: trend.fast, yavaşEMA: trend.slow, pivotSolSağ: 3, alanAlt: 0.382, alanÜst: 0.618, teyit: 0.5,
      ...(settings.swing ? { ATR: atr, stopATR: settings.structureStop } : {}) }
    case 'S13': return { hızlıEMA: upperTrend.fast, yavaşEMA: upperTrend.slow, pivotSolSağ: 3, ATR: atr,
      gövdeATR: 1, karşıtMum: 5, geçerliMum: settings.blockWindow, stopATR: p.blockStopAtr }
    case 'S14': return { hızlıEMA: upperTrend.fast, yavaşEMA: upperTrend.slow, pivotSolSağ: p.supplyPivotBars, ATR: atr,
      ...(settings.swing ? { üstATR: settings.upperAtr } : {}), baseEnAz: 1, baseEnÇok: 4,
      baseATR: 1.25, gövdeATR: 0.8, yönlüUç: 0.25, hareketATR: 1, geçerliMum: settings.supplyWindow,
      stopATR: settings.structureStop, stopMinTick: settings.swing ? 'Doğrulanmışsa 1 adım' : 1 }
    case 'S15': return { pivotSolSağ: 3, ATR: atr, ...(settings.swing ? { üstATR: settings.upperAtr } : {}),
      pivotSayısı: 2, pivotMumAralığı: 3, kümelenmeATR: 0.25,
      bölgeTamponATR: 0.05, genişlikATR: 0.60, geçerliMum: settings.pivotWindow, kırılımTamponATR: 0.05, gövdeATR: 0.60,
      yönlüUç: 0.25, retestMumu: settings.pivotRetest, stopATR: settings.structureStop,
      stopMinTick: settings.swing ? 'Doğrulanmışsa 1 adım' : 1, yapısalMesafeR: 1.5 }
    case 'S16_SMART_MONEY_STRUCTURE_LIQUIDITY':
      return { pivotSolSağ: 3, ATR: atr, MSSmumu: settings.smartMss, MSSgövdeATR: 1,
        retestMumu: settings.smartRetest, stopATR: settings.structureStop }
    case supertrendId: return { ATR: 10, katsayı: 3, ADX: 14, RSI: 14, RVOL: 20, EMA: 200, minimumPuan: 60, stopATR: 2.5 }
    case 'S08': return { piyasa: 'Binance perpetual', girdi: 'Funding ve açık pozisyon' }
    case 'S11': return { piyasa: 'Binance USDT perpetual', evren: 100, hacimGünü: 30, eğitimSaati: 12,
      tahminDakikası: 10, model: 'Adaptive LASSO', yüzdelik: 0.20, özellikDakikaları: '1, 2, 5, 10' }
  }
}

export function effectiveFrame(item: StrategyDefinition, selection: StrategySelection) {
  return (item.eod && selection.eodFrames[item.id as StrategyId]) || item.frame
}

function inputSummary(frame: AnalysisFrame, bars: Bar[]): EvaluationInput {
  const last = bars.at(-1)
  return {
    frame, count: bars.length, from: bars[0]?.start ?? null, through: last?.end ?? null,
    asOf: last?.sourceAt ?? null, receivedAt: last?.receivedAt ?? null, delaySeconds: last?.delaySeconds ?? null,
  }
}

const versionRules = {
  S01: { higher: alphaV2Higher, minimum: () => alphaV2Minimum, parameters: alphaV2Parameters, unavailable: alphaV2Unavailable },
  S02: { higher: emaV2Higher, minimum: emaV2Minimum, parameters: emaV2Parameters, unavailable: emaV2Unavailable },
}

export function evaluateStrategies(args: {
  symbol: string
  decisionAt: string
  source: BistAgentStatus
  frames: Frames
  selection: StrategySelection
  profile?: typeof bistSwingProfile
  supertrend?: RuleEvaluation
  versionsV2?: Partial<Record<keyof typeof versionRules, { report?: RuleEvaluation; frames: Frames }>>
}) {
  const used: Partial<Record<AnalysisFrame, Bar[]>> = {}
  const catalog = args.profile === bistSwingProfile ? bistSwingStrategies : strategyCatalog
  const decisions = catalog.map((item): StrategyDecision => {
    const id = item.id as StrategyId
    const frame = effectiveFrame(item, args.selection)
    const versioned = isVersionedStrategy(id)
    const selected = versioned ? args.versionsV2?.[id] : undefined
    const v2 = versioned && selected ? versionRules[id] : undefined
    const frames = selected?.frames ?? args.frames
    const upper = v2 && frame !== '1m' ? v2.higher(frames, frame) : undefined
    const higher = upper?.frame ?? item.higher
    const settings = ruleSettings(frame, higher, args.profile)
    const base = {
      id, name: item.name, symbol: args.symbol, frame, decisionAt: args.decisionAt,
      provider: args.source.provider, sourceQuality: args.source.quality, sourceReasons: args.source.reasons,
      parameters: v2 && frame !== '1m' ? v2.parameters(frame) : parametersFor(id, args.selection, settings),
      ...(versioned ? { version: v2 ? 'V2' as const : 'V1' as const } : {}),
      ...(item.structure ? { evidenceGroup: 'PRICE_STRUCTURE' as const } : {}),
    }
    const rule = rules[id]
    const enabled = args.selection.enabled.includes(id)
    const main = !enabled || frame === '1m' ? undefined : frames[frame]
    const end = main?.bars.at(-1)?.end
    const aligned = main && higher ? (upper?.bars ?? frames[higher].bars.slice(0,
      end ? closedIndex(frames[higher].bars, end) + 1 : 0)) : []
    const inputs = main && frame !== '1m' ? [
      inputSummary(frame, main.bars), ...(higher ? [inputSummary(higher, aligned)] : []),
    ] : []
    const latest = inputs.reduce<EvaluationInput | undefined>((previous, value) =>
      value.asOf && (!previous?.asOf || value.asOf > previous.asOf) ? value : previous, undefined)
    const details = {
      ...base, inputs, candleClosedAt: end ?? null,
      asOf: latest?.asOf ?? null, delaySeconds: latest?.delaySeconds ?? null,
    }

    if (main && frame !== '1m') {
      if (main.bars.length >= (used[frame]?.length ?? 0)) used[frame] = main.bars
      if (higher && aligned.length > (used[higher]?.length ?? 0)) used[higher] = aligned
    }
    function reject(status: DecisionStatus, message: string, report?: RuleEvaluation): StrategyDecision {
      return {
        ...details, status, recommendation: status === 'NOT_APPLICABLE' ? 'UYGULANAMAZ' : status === 'DISABLED' ? 'BEKLE' : 'VERİ YETERSİZ',
        refusal: message, explanation: message, indicators: report?.indicators ?? {}, conditions: report?.conditions ?? [], levels: {},
      }
    }

    if (item.unavailable) return reject('NOT_APPLICABLE', item.unavailable)
    if (!enabled) return reject('DISABLED', 'Strateji kapalı.')
    if (id === 'S10' && (!main?.bars.length || main.bars.some((bar) => !bar.aggressor))) {
      return reject('DATA_UNAVAILABLE', main?.failure ?? 'Kaynak, gerçek agresif alış/satış işlemlerini ayıran 15 dakikalık CVD girdisini sağlamıyor.')
    }
    if (!main || main.failure || !main.bars.length || !rule) return reject('DATA_UNAVAILABLE', main?.failure ?? 'Karar aralığında kapanmış veri yok.')
    if (item.higher && (args.frames[item.higher].failure || !aligned.length)) {
      return reject('DATA_UNAVAILABLE', args.frames[item.higher].failure ?? 'Karar kapanışına kadar doğrulanmış üst mum yok.')
    }
    const minimum = v2 && frame !== '1m' ? v2.minimum(frame) : typeof rule.bars === 'number' ? rule.bars : rule.bars(settings, args.selection)
    if (main.bars.length < minimum) return reject('INSUFFICIENT_HISTORY', `Karar aralığında ${minimum} kapanmış mum gerekiyor. Hazır ${main.bars.length}.`)
    const upperMinimum = typeof rule.upperBars === 'function' ? rule.upperBars(settings) : rule.upperBars
    if (upperMinimum && aligned.length < upperMinimum) {
      return reject('INSUFFICIENT_HISTORY', `Karar anındaki üst aralıkta ${upperMinimum} kapanmış mum gerekiyor. Hazır ${aligned.length}.`)
    }
    const result = v2 ? selected?.report ?? v2.unavailable() :
      rule.apply({ bars: main.bars, higher: aligned, selection: args.selection, settings, supertrend: args.supertrend })
    if (result.failure) return reject('DATA_UNAVAILABLE', result.failure, result)
    return {
      ...details, status: 'READY', recommendation: result.side === 'up' ? 'AL' : result.side === 'down' ? 'SAT/ÇIKIŞ' : 'BEKLE',
      ...(v2 ? {} : { observations: modelObservations(main.bars, id) }),
      indicators: result.indicators, conditions: result.conditions, levels: result.levels ?? {}, explanation: result.explanation,
      refusal: result.side ? null : result.explanation,
    }
  })
  return { decisions, used }
}
