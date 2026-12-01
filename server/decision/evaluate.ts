import { randomUUID } from 'node:crypto'
import type { BistMarketSnapshot, DecisionFrame } from '../../shared/bist.ts'
import { bulletinSources } from '../../shared/bulletins.ts'
import type { DecisionBulletins } from '../../shared/bulletins.ts'
import type { DecisionLabel, DecisionRule, DecisionRun, DecisionTechnicalInput } from '../../shared/decision.ts'
import type { FundamentalRun } from '../../shared/fundamental.ts'
import type { NewsDecisionSnapshot } from '../../shared/news.ts'
import type { StrategyDecision, TechnicalRun } from '../../shared/strategy.ts'
import { localDay } from '../bist/calendar.ts'
import { validateStoredCandle } from '../bist/candles.ts'
import { marketCoversCutoff, marketQualityReady } from '../bist/decision-market.ts'
import { decisionModel as model } from './config.ts'
import { decisionNews } from './news.ts'

const dayMs = 86_400_000
const scores = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 })
const nonBistStrategies = new Set(['S08', 'S11'])

export interface DecisionRequest {
  symbol: string
  frame: DecisionFrame
  analysis_as_of: string
  holding: boolean | null
}

export interface DecisionEvidence {
  market: BistMarketSnapshot | null
  technical: TechnicalRun | null
  fundamental: FundamentalRun | null
  news: NewsDecisionSnapshot
  bulletins?: DecisionBulletins
}

const knownBy = (time: string | null | undefined, cutoff: string) =>
  typeof time === 'string' && Number.isFinite(Date.parse(time)) && Date.parse(time) <= Date.parse(cutoff)
const validScore = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100 ? value : null

function timelySignal(signal: StrategyDecision, run: TechnicalRun) {
  if (signal.symbol !== run.symbol || !knownBy(signal.decisionAt, run.decidedAt) ||
    !knownBy(signal.candleClosedAt, signal.decisionAt) || !knownBy(signal.asOf, signal.decisionAt) ||
    signal.status !== 'READY' || nonBistStrategies.has(signal.id) || !marketQualityReady(signal.sourceQuality) ||
    !signal.provider || signal.frame === '1m' || !['AL', 'SAT/ÇIKIŞ', 'BEKLE'].includes(signal.recommendation)) return false
  const main = signal.inputs.find((input) => input.frame === signal.frame)
  return Boolean(main && main.count >= 1 && main.through === signal.candleClosedAt &&
    signal.inputs.every((input) => input.count >= 1 && knownBy(input.through, input.asOf ?? '') &&
      knownBy(input.asOf, input.receivedAt ?? '') && knownBy(input.receivedAt, signal.decisionAt)))
}

function technicalView(run: TechnicalRun, frame: DecisionFrame, market: BistMarketSnapshot | null) {
  const signals: DecisionTechnicalInput['signals'] = { supporting: [], opposing: [], waiting: [], unavailable: [] }
  const eligible: StrategyDecision[] = []
  for (const signal of run.decisions) {
    if (signal.symbol !== run.symbol || !knownBy(signal.decisionAt, run.decidedAt) ||
      (signal.candleClosedAt && !knownBy(signal.candleClosedAt, run.decidedAt)) ||
      (signal.asOf && !knownBy(signal.asOf, run.decidedAt))) continue
    const { id, name, status, recommendation, explanation } = signal
    const summary = { id, name, status, recommendation, explanation, frame: signal.frame, candleClosedAt: signal.candleClosedAt }
    if (!timelySignal(signal, run)) {
      signals.unavailable.push(summary)
      continue
    }
    eligible.push(signal)
    if (recommendation === 'AL') signals.supporting.push(summary)
    else if (recommendation === 'SAT/ÇIKIŞ') signals.opposing.push(summary)
    else signals.waiting.push(summary)
  }

  const selected = eligible.filter((signal) => signal.frame === frame)
  const matching = selected.filter((signal) => market?.candle && signal.provider === market.candle.provider &&
    signal.candleClosedAt === market.candle.end &&
    signal.inputs.some((input) => input.frame === frame &&
      input.asOf === market.candle?.sourceAt && input.receivedAt === market.candle?.receivedAt))
  const recordedFrame = run.technical_frame ?? (selected.length ? frame : null)
  const view: DecisionTechnicalInput = {
    id: run.id, decidedAt: run.decidedAt, ruleVersion: run.ruleVersion, frame: recordedFrame,
    direction: run.technical_direction ?? null, reason: run.technical_reason ?? null,
    priceAt: (matching[0] ?? selected[0])?.candleClosedAt ?? null, signals,
  }
  return { view, matching, synchronized: selected.length > 0 && matching.length === selected.length,
    hasInvalidSignals: eligible.length !== run.decisions.filter((signal) => signal.status === 'READY').length }
}

type Classification = { label: DecisionLabel; rule: DecisionRule; reason: string }
function classify(f: number, t: number, s: number, diverging: boolean, verifiedCritical: boolean,
  buyBlocked: boolean, heldExit: boolean, conflict: boolean): Classification {
  const { highRisk, exit, strongBuy, buy } = model.thresholds
  if (verifiedCritical) return { label: 'GÜÇLÜ SAT/YÜKSEK RİSK', rule: 'CRITICAL_RISK', reason: 'Doğrulanmış ciddi risk, yüksek risk sınıfını belirledi.' }
  if (s < highRisk.combined && Math.min(f, t) < highRisk.component) {
    return { label: 'GÜÇLÜ SAT/YÜKSEK RİSK', rule: 'LOW_SCORES', reason: 'Birleşik puan ve bir bileşen yüksek risk eşiklerinin altında.' }
  }
  if (heldExit) return { label: 'SAT/ÇIKIŞ', rule: 'HELD_EXIT', reason: 'Eldeki pozisyon için güncel teknik çıkış sinyali var.' }
  if (s < exit) return { label: 'SAT/ÇIKIŞ', rule: 'EXIT_SCORE', reason: 'Birleşik puan çıkış değerlendirme eşiğinin altında.' }
  if (diverging) return { label: 'NÖTR', rule: 'DIVERGENCE', reason: 'Temel ve teknik puanların ayrışması alım teyidini engelliyor.' }
  if (conflict) return { label: 'NÖTR', rule: 'AGENT_CONFLICT', reason: 'Güncel teknik yön veya karşıt strateji sinyalleri alım teyidini engelliyor.' }
  if (buyBlocked) return { label: 'NÖTR', rule: 'BUY_BLOCKED', reason: 'Kayıtlı risk alım etiketlerini engelliyor.' }
  if (s >= strongBuy.combined && f >= strongBuy.fundamental && t >= strongBuy.technical) {
    return { label: 'GÜÇLÜ AL', rule: 'STRONG_BUY', reason: 'Güçlü alım için üç puan eşiği ve veri kapsamı karşılandı.' }
  }
  if (s >= buy.combined && f >= buy.fundamental && t >= buy.technical) {
    return { label: 'AL', rule: 'BUY', reason: 'Alım için üç puan eşiği ve veri kapsamı karşılandı.' }
  }
  return { label: 'NÖTR', rule: 'NEUTRAL', reason: 'Puanlar alım veya çıkış koşullarını karşılamıyor.' }
}

function fundamentalIssues(run: FundamentalRun | null, cutoff: string) {
  if (!run) return ['Analiz anında kayıtlı Temel Ajan değerlendirmesi bulunamadı.']
  const result = run.fundamental
  if (result.status === 'SECTOR_PROFILE_REQUIRED' || !result.profile) return ['Doğrulanmış bir temel sektör profili bulunamadı.']
  const issues: string[] = []
  if (result.status !== 'READY' || result.source !== 'CONFIGURED' || validScore(result.fundamental_score) === null ||
    !Number.isFinite(result.coverage) || result.coverage < Math.max(model.minimumCoverage, run.weights.minCoverage) ||
    result.categories.some(({ score }) => validScore(score) === null) || result.categories.length !== 5) {
    issues.push(`Temel puan veya gösterge kapsamı yetersiz (${result.status}).`)
  }
  const report = result.report
  const end = report ? Date.parse(report.periodEnd) : NaN
  const periodAge = Date.parse(localDay(Date.parse(cutoff))) - end
  if (!report || report.source !== 'KAP' || !knownBy(report.publishedAt, report.updatedAt) ||
    !knownBy(report.updatedAt, run.asOf) || !Number.isFinite(end) || periodAge < 0) {
    issues.push('Finansal raporun dönemi, yayını veya kaynak sürümü doğrulanamadı.')
  } else if (periodAge > model.maxReportAgeDays * dayMs) {
    issues.push(`KAP finansal raporunun dönem sonu ${model.maxReportAgeDays} günden eski.`)
  }
  if (Date.parse(cutoff) - Date.parse(run.asOf) > model.maxFundamentalAgeDays * dayMs) {
    issues.push(`Kayıtlı temel değerlendirme ${model.maxFundamentalAgeDays} günden eski.`)
  }
  return issues
}

export function evaluateDecision(request: DecisionRequest, evidence: DecisionEvidence, recordedAt: string): DecisionRun {
  const { symbol, frame, analysis_as_of: cutoff, holding } = request
  const market = evidence.market?.symbol === symbol && evidence.market.frame === frame && knownBy(evidence.market.observedAt, cutoff)
    ? evidence.market : null
  const inputFundamental = evidence.fundamental
  const inputReport = inputFundamental?.fundamental.report
  const fRun = inputFundamental?.symbol === symbol && knownBy(inputFundamental.asOf, inputFundamental.recordedAt) &&
    knownBy(inputFundamental.recordedAt, cutoff) &&
    (!inputReport || (knownBy(inputReport.publishedAt, cutoff) && knownBy(inputReport.updatedAt, cutoff))) ? inputFundamental : null
  const tRun = evidence.technical?.symbol === symbol && knownBy(evidence.technical.decidedAt, cutoff) ? evidence.technical : null
  const f = validScore(fRun?.fundamental.fundamental_score)
  const t = validScore(tRun?.technical_score)
  const technical = tRun ? technicalView(tRun, frame, market) : null
  const fundamentals = fRun?.fundamental
  const report = fundamentals?.report ?? null
  const risks = fundamentals?.risks ?? []
  const news = decisionNews(evidence.news, symbol, cutoff, report, risks)
  const bulletins = evidence.bulletins && {
    items: evidence.bulletins.items.filter(({ source, receivedAt, observedAt }) =>
      source === 'osmanli' && knownBy(receivedAt, cutoff) && knownBy(observedAt, cutoff) &&
      localDay(Date.parse(receivedAt)) === localDay(Date.parse(cutoff))),
    affectedLabel: false,
  }
  const disagreement = f === null || t === null ? null : Math.abs(f - t)
  const diverging = disagreement !== null && disagreement >= model.thresholds.disagreement
  const issues = fundamentalIssues(fRun, cutoff)

  if (!tRun) issues.push('Analiz anında kayıtlı Teknik Ajan değerlendirmesi bulunamadı.')
  else if (t === null) issues.push('Teknik Ajan kaydında geçerli technical_score bulunmuyor.')
  else if (technical?.hasInvalidSignals) issues.push('Teknik Ajanın etkin sinyallerinde aralık, kaynak veya zaman tutarsızlığı var.')
  else if (technical?.view.frame !== frame || !technical.synchronized) {
    issues.push('Seçili aralığın son kapanışı ile eşleşen Teknik Ajan kanıtı bulunamadı.')
  }
  if (!market) issues.push('Analiz anına ait kayıtlı sembol bazlı piyasa görüntüsü bulunamadı.')
  else if (!marketQualityReady(market.quality) || !marketQualityReady(market.status.quality)) {
    issues.push(`Veri Ajanı nihai değerlendirmeye uygun değil (${market.quality}).`)
  } else if (!marketCoversCutoff(market, cutoff) || market.missingCandles !== 0 || market.invalidCandles !== 0 ||
    !market.status.provider || !market.candle || market.candle.timeframe !== frame || market.expectedCloseAt !== market.candle.end ||
    !validateStoredCandle(market.candle, market.status.provider, symbol, market.observedAt)) {
    issues.push('Seçili aralığın kapanmış piyasa verisi eski, eksik veya doğrulanamadı.')
  }

  const criticalFinancial = risks.filter((risk) => risk.severity === 'CRITICAL')
  const severeNews = news.items.find(({ effect }) => effect === 'HIGH_RISK')
  const blockingNews = news.items.find(({ effect }) => effect === 'BLOCK_BUY')
  const exits = technical?.matching.filter((signal) => signal.recommendation === 'SAT/ÇIKIŞ') ?? []
  const ups = technical?.matching.some((signal) => signal.recommendation === 'AL')
  const exitDirection = technical?.view.direction === 'SAT/ÇIKIŞ'
  const conflict = exitDirection || Boolean(ups && exits.length)
  const heldExit = holding === true && (exits.length > 0 || exitDirection)
  const serious = criticalFinancial.some(({ verifiedSerious }) => verifiedSerious)
  let combined: number | null = null
  let outcome: Classification = {
    label: 'DEĞERLENDİRİLEMİYOR', rule: 'INSUFFICIENT_DATA', reason: issues[0] ?? 'Birleşik karar için iki geçerli puan gerekli.',
  }
  if (!issues.length && f !== null && t !== null) {
    combined = model.weights.fundamental * f + model.weights.technical * t
    outcome = classify(f, t, combined, diverging, serious || Boolean(severeNews),
      criticalFinancial.length > 0 || Boolean(blockingNews), heldExit, conflict)
    if (severeNews || blockingNews) {
      const baseline = classify(f, t, combined, diverging, serious, criticalFinancial.length > 0, heldExit, conflict)
      news.affectedLabel = outcome.label !== baseline.label
    }
  }

  const lines: string[] = []
  if (f !== null) {
    const best = (fundamentals?.indicators ?? []).filter((indicator) => indicator.state === 'SCORED' && indicator.indicator_score !== null)
      .sort((a, b) => b.indicator_score! - a.indicator_score!)[0]
    lines.push(`Temel puan ${scores.format(f)} ve veri kapsamı %${scores.format(fundamentals!.coverage)}.`)
    if (best) lines.push(`Kayıtlı göstergelerde en yüksek puan ${best.name} için.`)
  }
  if (t !== null) lines.push(`Teknik puan ${scores.format(t)}.`)
  if (technical?.view.reason) lines.push(technical.view.reason)
  if (disagreement !== null && diverging) {
    lines.push(`Puanlar ${scores.format(disagreement)} puan ayrışıyor. ${f! > t! ? 'Temel puan daha yüksek.' : 'Teknik puan daha yüksek.'}`)
  }
  if (criticalFinancial.length) lines.push(...criticalFinancial.map(({ message }) => message))
  else {
    const warning = risks.find(({ effect }) => effect === 'DIVIDEND_CAP' || effect === 'CONTEXT')
    if (warning) lines.push(warning.message)
  }
  for (const item of [severeNews, blockingNews]) {
    if (item) lines.push(item.reason)
  }
  if (news.coverage !== 'AVAILABLE') lines.push(news.coverage === 'PARTIAL' ? 'Haber/KAP kapsamı kısmi.' : 'Haber/KAP verisi alınamadı.')
  if (bulletins?.items.length) {
    const quotes = bulletins.items.flatMap(({ points }) => points.map(({ text }) => '“' + text + '”'))
    if (quotes.length) lines.push(bulletinSources.osmanli + ' bülteni — ' + quotes.join(' · '))
  }
  lines.push(outcome.reason)
  if (outcome.rule === 'HELD_EXIT') lines.push(exits.length > 0
    ? `Çıkış sinyali ${exits.map((signal) => signal.name).join(', ')} kaydına dayanıyor.`
    : 'Teknik Ajan genel yönü SAT/ÇIKIŞ olarak kaydetti.')
  if (outcome.label === 'SAT/ÇIKIŞ' || outcome.label === 'GÜÇLÜ SAT/YÜKSEK RİSK') {
    if (holding === null) lines.push('Yeni alım önerisi yok. Elde varsa çıkış değerlendir.')
    else if (!holding) lines.push('Yeni alım önerisi yok.')
  }

  return {
    id: randomUUID(), symbol, frame, analysis_as_of: cutoff, recordedAt, holding, model,
    status: combined === null ? 'INSUFFICIENT_DATA' : 'READY', label: outcome.label, rule: outcome.rule,
    fundamental_score: f, technical_score: t, combined_score: combined, disagreement, diverging, market,
    fundamental: fRun && {
      id: fRun.id, modelVersion: fRun.modelVersion, asOf: fRun.asOf, recordedAt: fRun.recordedAt, report, risks,
      source: fRun.fundamental.source, status: fRun.fundamental.status, coverage: fRun.fundamental.coverage, profile: fRun.fundamental.profile,
    },
    technical: technical?.view ?? null, news, ...(bulletins ? { bulletins } : {}), issues, explanation: lines.join(' '),
  }
}
