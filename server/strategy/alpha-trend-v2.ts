import type { AnalysisFrame } from '../../shared/strategy.ts'
import type { BorsapyWorker } from '../bist/borsapy.ts'
import type { Bar, Frames } from './data.ts'
import { check, evaluate, unavailable } from './rules.ts'
import type { RuleEvaluation } from './rules.ts'

type Profile = 'default' | 'intraday' | 'daily' | 'weekly'
type Candle = [string, number, number, number, number, number | null]
type Metric = string | number | boolean | null
type Detail = Record<string, string | number>
export interface AlphaV2BatchInput {
  view: 'alpha-v2'
  asOf: string
  profile: Profile
  higherProfile: Profile
  series: Record<string, { main: Candle[]; higher: Candle[] }>
}

export interface AlphaV2Summary extends Record<string, Metric | Detail | undefined> {
  status: 'OK' | 'NO_CLOSED_BAR'
  bar_close_time?: string | null
  ready?: boolean
  signal_direction: 'BUY' | 'SELL' | 'NONE'
  final_score: number
  setup_grade: string
  action: string
  veto_status: boolean
  veto_reason: string
  close_line_confirmed?: boolean
  initial_stop_loss?: number | null
}

export const alphaV2EvidenceVersion = 'alpha-trend-v2'
export const alphaV2Minimum = 35 // MACD(12,26,9) plus the preceding histogram.
const profiles: Record<AnalysisFrame, Profile> = {
  '15m': 'intraday', '30m': 'default', '1h': 'default', '4h': 'default', '1d': 'daily', '1w': 'weekly',
}
const upperFrames: Partial<Record<AnalysisFrame, AnalysisFrame>> = {
  '15m': '1h', '30m': '4h', '1h': '1d', '4h': '1d', '1d': '1w',
}
export const alphaV2Parameters = (frame: AnalysisFrame) => ({
  AP: { intraday: 20, default: 14, daily: 14, weekly: 10 }[profiles[frame]],
  katsayı: { intraday: 1.75, default: 1, daily: 1, weekly: 0.9 }[profiles[frame]],
  ATR: 'Wilder', çizgiGecikmesi: 2, ADX: 14, MACD: '12/26/9', RVOL: 20, EMA: 200,
  genişStopATR: 2.5, tamRiskPuan: 80, yarımRiskPuan: 60,
})

export function alphaV2Higher(frames: Frames, frame: AnalysisFrame): { frame: AnalysisFrame; bars: Bar[] } | undefined {
  const higher = upperFrames[frame]
  const end = frames[frame].bars.at(-1)?.end
  if (!higher || !end || frames[higher].failure) return
  const bars = frames[higher].bars.filter(bar => bar.end <= end)
  if (bars.length >= alphaV2Parameters(higher).AP + 4) return { frame: higher, bars }
}

const candle = ({ end, open, high, low, close, volume }: Bar): Candle => [end, open, high, low, close, volume]
const metrics = {
  alpha_trend: 'AlphaTrend', alpha_trend_signal: 'AlphaTrend −2', flat_bars: 'Düz kalan mum',
  atr: 'ATR', mom: 'Momentum', momentum_mode: 'Momentum modu', adx: 'ADX', macd_line: 'MACD',
  macd_signal: 'MACD sinyali', macd_hist: 'MACD histogramı', rvol: 'RVOL', ema_200: 'EMA200',
  htf_trend: 'Gecikmeli üst mum yönü', signal_direction: 'Tetik', raw_score: 'Ham puan',
  penalty_applied: 'Uyumsuzluk cezası', final_score: 'Nihai puan', setup_grade: 'Derece',
  recommended_risk: 'Risk çarpanı', action: 'Aksiyon', veto_reason: 'Veto',
  alphatrend_score: 'AlphaTrend puanı', adx_score: 'ADX puanı', momentum_score: 'Momentum puanı',
  rvol_score: 'RVOL puanı', structure_score: 'Yapısal puan', active_stop: 'Güncel stop çizgisi',
  stop_distance_atr: 'Stop uzaklığı (ATR)', exit_signal: 'Çıkış sinyali',
  exit_long_reason: 'Long çıkış gerekçesi', exit_short_reason: 'Short çıkış gerekçesi',
}
const metricValue = (value: Metric | Detail | undefined) => typeof value === 'string' || typeof value === 'number' ? value : null

export const alphaV2Unavailable = () => unavailable('AlphaTrend V2 puanlama motoru sonuç döndürmedi.')

function toRule(summary: AlphaV2Summary | undefined, bar: Bar): RuleEvaluation {
  if (!summary || summary.status !== 'OK' || Date.parse(summary.bar_close_time ?? '') !== Date.parse(bar.end)) return alphaV2Unavailable()
  if (!summary.ready) return unavailable('AlphaTrend V2 için son kapanışta geçerli gösterge geçmişi yok.')
  const crossed = summary.signal_direction !== 'NONE'
  const accepted = crossed && (summary.action === 'EXECUTE_FULL' || summary.action === 'EXECUTE_HALF_OR_PULLBACK')
  const direction = summary.signal_direction === 'BUY' ? 'AL' : 'SAT'
  const explanation = !crossed ? 'AlphaTrend ile iki mum gecikmeli çizgisi son kapanışta kesişmedi.' :
    summary.veto_status ? `AlphaTrend V2 ${direction} kesişimi veto edildi (${summary.veto_reason}).` :
    `AlphaTrend V2 ${direction} kesişimi · ${summary.final_score}/100 · ${summary.setup_grade}.`
  const stop = summary.initial_stop_loss ?? undefined
  const side = accepted ? summary.signal_direction === 'BUY' ? 'up' : 'down' : undefined
  return evaluate(Object.fromEntries(Object.entries(metrics).map(([key, label]) => [label, metricValue(summary[key])])), [
    check('İki mum gecikmeli AlphaTrend çizgisiyle kesişim', crossed),
    check('Kapanış sinyal yönünde çizgiyi teyit etti', Boolean(summary.close_line_confirmed)),
    check('En az 60 puan ve veto yok', accepted),
  ], explanation, side, stop === undefined ? undefined :
    { stop, invalidation: stop, ...(side === 'up' && { entry: bar.close }) })
}

export async function evaluateAlphaV2Batch(worker: BorsapyWorker, inputs: ReadonlyMap<string, Frames>,
  asOf: string, frame: AnalysisFrame, signal?: AbortSignal) {
  const reports = new Map<string, RuleEvaluation>()
  const series: AlphaV2BatchInput['series'] = {}
  for (const [symbol, frames] of inputs) {
    const main = frames[frame]
    if (main.failure || main.bars.length < alphaV2Minimum) {
      reports.set(symbol, unavailable(main.failure ?? `AlphaTrend V2 için en az ${alphaV2Minimum} kapanmış mum gerekiyor.`))
    } else {
      series[symbol] = { main: main.bars.map(candle), higher: alphaV2Higher(frames, frame)?.bars.map(candle) ?? [] }
    }
  }
  if (Object.keys(series).length) {
    const higher = upperFrames[frame]
    const output = await worker({ view: 'alpha-v2', asOf, profile: profiles[frame], higherProfile: higher ? profiles[higher] : 'default', series }, signal)
    signal?.throwIfAborted()
    if (output.status === 'READY') {
      for (const symbol of Object.keys(series)) {
        reports.set(symbol, toRule(output.alphaV2?.[symbol], inputs.get(symbol)![frame].bars.at(-1)!))
      }
    }
  }
  return reports
}

