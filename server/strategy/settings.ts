import { bistSwingProfile } from '../../shared/strategy.ts'
import type { AnalysisFrame } from '../../shared/strategy.ts'

const dailyTrend = { entry: 20, fast: 50, slow: 200 }
const weeklyTrend = { entry: 4, fast: 10, slow: 40 }

export const legacyRuleSettings = {
  swing: false,
  requireHistoricalTick: true,
  atr: 14,
  upperAtr: 14,
  trend: dailyTrend,
  upperTrend: dailyTrend,
  alphaPeriod: 14,
  alphaMultiplier: 1,
  donchianPeriod: 20,
  reversionRsi: 7,
  fvgWindow: 20,
  fvgMinGap: 0.1,
  fvgStopAtr: 0.25,
  blockWindow: 48,
  supplyWindow: 30,
  pivotWindow: 60,
  pivotRetest: 8,
  smartMss: 8,
  smartRetest: 12,
  structureStop: 0.1,
}

export type RuleSettings = typeof legacyRuleSettings

export function ruleSettings(frame: AnalysisFrame | '1m', higher?: AnalysisFrame,
  profile?: typeof bistSwingProfile): RuleSettings {
  if (profile !== bistSwingProfile || (frame !== '1d' && frame !== '1w')) return legacyRuleSettings
  const weekly = frame === '1w'
  return {
    swing: true,
    requireHistoricalTick: false,
    atr: weekly ? 10 : 21,
    upperAtr: higher === '1w' ? 10 : 21,
    trend: weekly ? weeklyTrend : dailyTrend,
    upperTrend: higher === '1w' ? weeklyTrend : dailyTrend,
    alphaPeriod: weekly ? 10 : 21,
    alphaMultiplier: 1.5,
    donchianPeriod: weekly ? 20 : 55,
    reversionRsi: 14,
    fvgWindow: 30,
    fvgMinGap: 0.15,
    fvgStopAtr: 0.35,
    blockWindow: 30,
    supplyWindow: 12,
    pivotWindow: 26,
    pivotRetest: 10,
    smartMss: 5,
    smartRetest: 10,
    structureStop: 0.25,
  }
}
