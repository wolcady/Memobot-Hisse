import type { AnalysisFrame } from '../../shared/strategy.ts'
import type { BorsapyWorker } from '../bist/borsapy.ts'
import type { Bar, Frames } from './data.ts'
import { check, evaluate, unavailable } from './rules.ts'
import type { RuleEvaluation } from './rules.ts'

export const supertrendEvidenceVersion = 'supertrend-scoring-v1'

type Candle = [string, number, number, number, number, number | null]
export interface SupertrendBatchInput {
  view: 'supertrend'
  asOf: string
  series: Record<string, { main: Candle[]; higher: Candle[] }>
}

export interface SupertrendSummary {
  status: 'OK' | 'NO_CLOSED_BAR'
  bar_close_time: string | null
  signal: 'BUY' | 'SELL' | 'NONE'
  breakout_score: number
  adx_score: number
  rsi_score: number
  rvol_score: number
  structure_score: number
  raw_score: number
  penalty: number
  final_score: number
  grade: 'A+' | 'B' | 'C' | 'VETOED'
  action: 'EXECUTE_FULL' | 'EXECUTE_HALF_OR_PULLBACK' | 'NO_TRADE'
  veto_reason: string
  risk_multiplier: number
  stop_loss_price: number | null
  stop_distance_atr: number | null
  st_line?: number | null
  atr?: number | null
  adx?: number | null
  rsi?: number | null
  rvol?: number | null
  ema_200?: number | null
  htf_st_trend?: number | null
}

const candle = ({ end, open, high, low, close, volume }: Bar): Candle => [end, open, high, low, close, volume]
const riskAccepted = (summary: SupertrendSummary) => summary.action === 'EXECUTE_FULL' || summary.action === 'EXECUTE_HALF_OR_PULLBACK'
const vetoLabels: Record<string, string> = {
  VETO_WIDE_STOP: 'geniş stop', VETO_CHOPPY_MARKET: 'testere piyasa',
}

export function supertrendRule(summary?: SupertrendSummary, bar?: Bar): RuleEvaluation {
  if (!summary) return unavailable('SuperTrend puanlama motoru sonuç döndürmedi.')
  if (!bar || summary.status !== 'OK' || Date.parse(summary.bar_close_time ?? '') !== Date.parse(bar.end) ||
    [summary.atr, summary.adx, summary.rsi, summary.rvol, summary.ema_200, summary.htf_st_trend].some(value => value == null)) {
    return unavailable('Son kapanış için geçerli SuperTrend göstergeleri veya gecikmeli üst mum yönü yok.')
  }
  const flip = summary.signal !== 'NONE'
  const accepted = flip && riskAccepted(summary)
  const direction = summary.signal === 'BUY' ? 'AL' : 'SAT/ÇIKIŞ'
  const veto = summary.veto_reason.split(',').filter(Boolean).map(code => vetoLabels[code] ?? code).join(', ')
  const explanation = !flip ? 'Son kapanışta SuperTrend yön değişimi yok.' :
    veto ? `${direction} dönüşü veto edildi (${veto}).` :
    accepted ? `${direction} dönüşü · ${summary.final_score}/100 · ${summary.grade}.` :
    `${direction} dönüşü ${summary.final_score}/100 puan aldı. İşlem eşiği 60.`
  const stop = summary.stop_loss_price ?? undefined
  return evaluate({
    Sinyal: flip ? direction : 'Yok', 'Ham puan': summary.raw_score, 'Uyumsuzluk cezası': summary.penalty,
    'Nihai puan': summary.final_score, Derece: summary.grade, Aksiyon: summary.action,
    'Risk çarpanı': summary.risk_multiplier, Veto: veto || null,
    'Kırılım puanı': summary.breakout_score, 'ADX puanı': summary.adx_score, 'RSI puanı': summary.rsi_score,
    'RVOL puanı': summary.rvol_score, 'Yapısal puan': summary.structure_score,
    'SuperTrend çizgisi': summary.st_line ?? null, 'Stop uzaklığı (ATR)': summary.stop_distance_atr,
    ATR: summary.atr ?? null, ADX: summary.adx ?? null, RSI: summary.rsi ?? null,
    RVOL: summary.rvol ?? null, EMA200: summary.ema_200 ?? null, 'Gecikmeli üst mum yönü': summary.htf_st_trend ?? null,
  }, [
    check('Kapanışta SuperTrend yön değişimi', flip), check('En az 60 puan ve veto yok', accepted),
  ], explanation, accepted ? (summary.signal === 'BUY' ? 'up' : 'down') : undefined,
  stop === undefined ? undefined : { stop, invalidation: stop, ...(accepted && summary.signal === 'BUY' && { entry: bar.close }) })
}

export async function evaluateSupertrendBatch(worker: BorsapyWorker, framesBySymbol: ReadonlyMap<string, Frames>,
  asOf: string, main: AnalysisFrame, higher: AnalysisFrame, signal?: AbortSignal) {
  const reports = new Map<string, RuleEvaluation>()
  const series: SupertrendBatchInput['series'] = {}
  for (const [symbol, frames] of framesBySymbol) {
    const base = frames[main]
    const upper = frames[higher]
    if (base.failure || upper.failure || base.bars.length < 29 || upper.bars.length < 11) {
      reports.set(symbol, unavailable(base.failure ?? upper.failure ?? 'SuperTrend için kapanmış mum geçmişi yetersiz.'))
    } else {
      series[symbol] = { main: base.bars.map(candle), higher: upper.bars.map(candle) }
    }
  }
  if (Object.keys(series).length) {
    const response = await worker({ view: 'supertrend', series, asOf }, signal)
    signal?.throwIfAborted()
    if (response.status === 'READY') {
      for (const symbol of Object.keys(series)) {
        reports.set(symbol, supertrendRule(response.supertrend?.[symbol], framesBySymbol.get(symbol)?.[main].bars.at(-1)))
      }
    }
  }
  return reports
}

