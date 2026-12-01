import type { BacktestConfig, BacktestLabel, BacktestObservation, BacktestReadiness, BacktestRun } from '../../shared/backtest.ts'
import type { DecisionRun } from '../../shared/decision.ts'
import type { FundamentalRun } from '../../shared/fundamental.ts'
import type { NewsDirection, NewsEvent } from '../../shared/news.ts'
import type { StrategyDecision, StrategyId } from '../../shared/strategy.ts'
import { localDay } from '../bist/calendar.ts'
import { isTradeSide } from '../bist/candles.ts'
import { marketQualityReady } from '../bist/decision-market.ts'
import type { Bar } from '../strategy/data.ts'
import type { HistoricalMember, MarketHistory } from './history.ts'
import type { ArchiveInputs } from './store.ts'

export interface Candidate extends Omit<BacktestObservation, 'outcomes' | 'uniqueDay'> {
  benchmark: string | null
}

const unsupported = new Set<StrategyId>(['S08', 'S11'])
const eventLabels: Record<NewsDirection, BacktestLabel> = {
  olumlu: 'OLUMLU', olumsuz: 'OLUMSUZ', nötr: 'NÖTR OLAY', karma: 'KARMA', belirsiz: 'BELİRSİZ',
}
const validScore = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100

function atOrBefore(time: string | null | undefined, cutoff: string) {
  return typeof time === 'string' && Number.isFinite(Date.parse(time)) && Date.parse(time) <= Date.parse(cutoff)
}
const dayOf = (time: string) => localDay(Date.parse(time))

function canUseFundamental(run: FundamentalRun, cutoff: string) {
  const result = run.fundamental
  const report = result.report
  return Boolean(result.status === 'READY' && result.profile && validScore(result.fundamental_score) &&
    result.source === 'CONFIGURED' && result.coverage >= run.weights.minCoverage && report?.source === 'KAP' &&
    atOrBefore(report.publishedAt, report.updatedAt) && atOrBefore(report.updatedAt, run.asOf) &&
    atOrBefore(run.asOf, run.recordedAt) && atOrBefore(run.recordedAt, cutoff))
}

function visibleNews(event: NewsEvent, at: string, cutoff: string) {
  return event.market === 'BIST' && event.publishedAt && atOrBefore(at, cutoff) &&
    [event.publishedAt, event.availableAt, event.updatedAt, event.firstSeenAt, event.receivedAt, event.lastSeenAt]
      .every((time) => time === null || atOrBefore(time, at))
}

function canUseTechnical(decision: StrategyDecision, symbol: string, recordedAt: string) {
  return decision.symbol === symbol && decision.status === 'READY' && !unsupported.has(decision.id) &&
    atOrBefore(decision.decisionAt, recordedAt) && atOrBefore(decision.candleClosedAt, decision.decisionAt) &&
    atOrBefore(decision.asOf, decision.decisionAt) &&
    decision.inputs.some((input) => input.frame === decision.frame && input.count > 0 && input.through === decision.candleClosedAt) &&
    decision.inputs.every((input) => input.count > 0 && atOrBefore(input.through, input.asOf ?? '') &&
      atOrBefore(input.asOf, input.receivedAt ?? '') && atOrBefore(input.receivedAt, decision.decisionAt))
}

function canUseCvd(decision: StrategyDecision | null, bars: Bar[] | null) {
  if (!decision || !bars?.length) return false
  const input = decision.inputs.find((item) => item.frame === '15m')
  return decision.id === 'S10' && decision.status === 'READY' && input?.count === bars.length &&
    input.from === bars[0].start && input.through === bars.at(-1)?.end &&
    bars.every((bar) => bar.volume !== null && isTradeSide(bar.aggressor, bar.volume) && atOrBefore(bar.receivedAt, decision.decisionAt))
}

function originalCombined(run: DecisionRun, cutoff: string) {
  if (!atOrBefore(run.analysis_as_of, run.recordedAt) || !atOrBefore(run.recordedAt, cutoff) ||
    run.evaluationMode === 'REPLAY') return false
  return run.evaluationMode === 'LIVE' ||
    (run.market?.observedAt === run.analysis_as_of && dayOf(run.analysis_as_of) === dayOf(run.recordedAt))
}

function completeCombined(run: DecisionRun, record: ArchiveInputs['combined'][number]) {
  const at = run.analysis_as_of
  const report = run.fundamental?.report
  const tech = run.technical
  const ready = tech ? [tech.signals.supporting, tech.signals.opposing, tech.signals.waiting].flat() : []
  return run.status === 'READY' && run.label !== 'DEĞERLENDİRİLEMİYOR' &&
    validScore(run.fundamental_score) && validScore(run.technical_score) && validScore(run.combined_score) &&
    run.model?.version && run.model.thresholds && run.model.weights &&
    run.market?.symbol === run.symbol && marketQualityReady(run.market.quality) && atOrBefore(run.market.observedAt, at) &&
    run.market.candle?.instrument.symbol === run.symbol && atOrBefore(run.market.candle.receivedAt, at) &&
    atOrBefore(run.market.candle.end, run.market.candle.sourceAt) && atOrBefore(run.market.candle.sourceAt, run.market.candle.receivedAt) &&
    run.fundamental?.status === 'READY' && run.fundamental.profile && report?.source === 'KAP' &&
    atOrBefore(run.fundamental.recordedAt, at) && atOrBefore(run.fundamental.asOf, run.fundamental.recordedAt) &&
    atOrBefore(report.publishedAt, report.updatedAt) && atOrBefore(report.updatedAt, run.fundamental.asOf) &&
    tech && atOrBefore(tech.decidedAt, at) && atOrBefore(tech.priceAt, tech.decidedAt) &&
    (record.technicalRecordedAt == null || (atOrBefore(tech.decidedAt, record.technicalRecordedAt) && atOrBefore(record.technicalRecordedAt, at))) &&
    ready.every((signal) => !unsupported.has(signal.id) && atOrBefore(signal.candleClosedAt, tech.decidedAt)) &&
    (!ready.some((signal) => signal.id === 'S10') || canUseCvd(record.cvdDecision, record.cvd)) &&
    run.news.coverage === 'AVAILABLE' && !run.news.truncated && run.news.sources.some((source) => source.kind === 'kap' &&
      (source.quality === 'READY' || source.quality === 'SOURCE_DELAYED') && atOrBefore(source.lastSuccessAt, at)) &&
    run.news.sources.every(({ lastCheckAt, lastSuccessAt, lastPublishedAt }) => [lastCheckAt, lastSuccessAt, lastPublishedAt]
      .every((time) => time === null || atOrBefore(time, at))) &&
    run.news.items.every(({ event }) => event.issuers.some(({ symbol }) => symbol === run.symbol) &&
      visibleNews(event, event.lastSeenAt, at))
}

export function observations(config: BacktestConfig, symbols: string[], archive: ArchiveInputs, market: MarketHistory, cutoff: string) {
  const selected = new Set(symbols)
  const members = new Map<string, HistoricalMember[]>()
  for (const member of market.universe?.members ?? []) {
    if (selected.has(member.symbol)) members.set(member.symbol, [...(members.get(member.symbol) ?? []), member])
  }
  const scopeRows = new Map<string, Pick<BacktestReadiness['symbols'][number],
    'financialSnapshots' | 'firstFinancialSnapshot' | 'newsEvents' | 'firstNewsEvent' | 'completeCombined' | 'matchingObservations'>>()
  for (const symbol of symbols) scopeRows.set(symbol, { financialSnapshots: 0, firstFinancialSnapshot: null, newsEvents: 0,
    firstNewsEvent: null, completeCombined: 0, matchingObservations: 0 })

  function context(symbol: string, at: string, suppliedSector: string | null) {
    const when = dayOf(at)
    if (!selected.has(symbol) || when < config.from || when > config.through) return null
    const member = members.get(symbol)?.find((item) => item.from <= when && item.through >= when)
    if (!member && config.universe === 'historical') return null
    const sector = suppliedSector ?? member?.sector ?? null
    return { sector, benchmark: member?.benchmark ?? null }
  }

  const candidates: Candidate[] = []
  const sectors = new Set<string>()
  const rules = new Map<string, DecisionRun['model']>()
  const fundamentalModels = new Map<string, BacktestRun['fundamentalModels'][number]>()
  const unavailable = new Map<StrategyId, BacktestReadiness['unavailableStrategies'][number]>()
  const combinedGaps = new Set<string>()
  let incompleteCombined = 0
  let ignoredReplay = 0

  function add(candidate: Candidate) {
    if (candidate.sector) sectors.add(candidate.sector)
    if (config.label && config.label !== candidate.label) return
    if (config.strategy && !candidate.strategies.includes(config.strategy)) return
    if (config.sector && config.sector !== candidate.sector) return
    if (config.minScore !== null && (candidate.score === null || candidate.score < config.minScore)) return
    if (config.maxScore !== null && (candidate.score === null || candidate.score > config.maxScore)) return
    candidates.push(candidate)
    scopeRows.get(candidate.symbol)!.matchingObservations++
  }

  function unmeasurable(id: StrategyId, reason: string) {
    const previous = unavailable.get(id)
    unavailable.set(id, { id, reason: previous?.reason ?? reason, count: (previous?.count ?? 0) + 1 })
  }

  const financialSectors = new Map<string, { at: string; sector: string }[]>()
  for (const { snapshot: run, sector } of archive.fundamental) {
    if (!canUseFundamental(run, cutoff)) continue
    const knownSector = sector ?? run.fundamental.subsector
    const group = context(run.symbol, run.recordedAt, knownSector)
    if (!group) continue
    const coverage = scopeRows.get(run.symbol)!
    coverage.financialSnapshots++
    if (!coverage.firstFinancialSnapshot || run.recordedAt < coverage.firstFinancialSnapshot) coverage.firstFinancialSnapshot = run.recordedAt
    if (knownSector) {
      const previous = financialSectors.get(run.symbol) ?? []
      previous.push({ at: run.recordedAt, sector: knownSector })
      financialSectors.set(run.symbol, previous)
      sectors.add(knownSector)
    }
    if (config.scope !== 'fundamental') continue
    const ref = { scope: 'fundamental' as const, id: run.id, version: run.modelVersion, observedAt: run.recordedAt }
    add({ ...group, key: run.id, symbol: run.symbol, label: 'TEMEL PUAN', decidedAt: run.recordedAt, analysisAsOf: run.asOf,
      score: run.fundamental.fundamental_score, ref, strategies: [] })
    fundamentalModels.set(`${run.modelVersion}/${run.fundamental.profile}`, { modelVersion: run.modelVersion, profile: run.fundamental.profile,
      categories: run.fundamental.categories.map(({ id, weight }) => ({ id, weight })) })
  }
  for (const entries of financialSectors.values()) entries.sort((a, b) => b.at.localeCompare(a.at))

  const knownSectorAt = (symbol: string, at: string) =>
    financialSectors.get(symbol)?.find((item) => atOrBefore(item.at, at))?.sector ?? null

  for (const record of archive.combined) {
    const run = record.snapshot
    if (!originalCombined(run, cutoff)) {
      if (config.scope === 'combined') ignoredReplay++
      continue
    }
    const group = context(run.symbol, run.recordedAt, record.sector)
    if (!group) continue
    const ready = completeCombined(run, record)
    if (ready) scopeRows.get(run.symbol)!.completeCombined++
    if (config.scope !== 'combined') continue
    if (group.sector) sectors.add(group.sector)
    if ((config.sector && group.sector !== config.sector) || (config.label && run.label !== config.label) ||
      (config.minScore !== null && (!validScore(run.combined_score) || run.combined_score < config.minScore)) ||
      (config.maxScore !== null && (!validScore(run.combined_score) || run.combined_score > config.maxScore))) continue
    const ids = run.technical ? Object.entries(run.technical.signals).flatMap(([key, values]) => key === 'unavailable' ? [] :
      values.filter((signal) => signal.status === 'READY').map((signal) => signal.id)) : []
    if (config.strategy && !ids.includes(config.strategy)) continue
    if (!ready || run.label === 'DEĞERLENDİRİLEMİYOR') {
      incompleteCombined++
      if (!validScore(run.fundamental_score) || !run.fundamental?.report) combinedGaps.add('Bazı birleşik kayıtlarda temel puan veya KAP rapor sürümü eksik.')
      if (!validScore(run.technical_score) || !run.technical) combinedGaps.add('Bazı birleşik kayıtlarda kayıtlı technical_score veya teknik görüntü eksik.')
      if (run.news.coverage !== 'AVAILABLE' || run.news.truncated) combinedGaps.add('Bazı birleşik kayıtlarda karar anındaki Haber/KAP kapsamı doğrulanamadı.')
      if (!run.market?.candle) combinedGaps.add('Bazı birleşik kayıtlarda karar anındaki piyasa görüntüsü eksik.')
      if (ids.includes('S10') && !canUseCvd(record.cvdDecision, record.cvd)) unmeasurable('S10', 'Arşivde gerçek işlem yönü doğrulanamadı.')
      continue
    }
    rules.set(JSON.stringify(run.model), run.model)
    if (run.fundamental && record.fundamentalCategories) {
      const { modelVersion, profile } = run.fundamental
      fundamentalModels.set(`${modelVersion}/${profile}`, { modelVersion, profile,
        categories: record.fundamentalCategories.map(({ id, weight }) => ({ id, weight })) })
    }
    add({ ...group, key: run.id, symbol: run.symbol, label: run.label, decidedAt: run.recordedAt,
      analysisAsOf: run.analysis_as_of, score: run.combined_score, strategies: [...new Set(ids)],
      ref: { scope: 'combined', id: run.id, version: run.model.version, observedAt: run.recordedAt } })
  }

  for (const { snapshot: run, cvd } of archive.technical) {
    const recordedAt = run.recordedAt ?? run.decidedAt
    if (!atOrBefore(run.decidedAt, recordedAt) || !atOrBefore(recordedAt, cutoff)) continue
    const group = context(run.symbol, recordedAt, knownSectorAt(run.symbol, recordedAt))
    if (!group) continue
    for (const decision of run.decisions) {
      if (config.strategy && decision.id !== config.strategy) continue
      if (unsupported.has(decision.id)) {
        unmeasurable(decision.id, 'BIST spot hisselerine uygulanmaz.')
        continue
      }
      if (decision.frame !== config.frame) continue
      if (decision.id === 'S10' && !canUseCvd(decision, cvd)) {
        unmeasurable(decision.id, 'Gerçek agresif alış ve satış hacmi arşivde doğrulanamadı.')
        continue
      }
      if (!canUseTechnical(decision, run.symbol, run.decidedAt)) {
        unmeasurable(decision.id, decision.refusal ?? decision.status)
        continue
      }
      const recommendation = decision.recommendation
      if (recommendation !== 'AL' && recommendation !== 'SAT/ÇIKIŞ' && recommendation !== 'BEKLE') continue
      const score = (!run.technical_frame || run.technical_frame === decision.frame) && validScore(run.technical_score)
        ? run.technical_score : null
      const ref = { scope: 'technical' as const, id: run.id, version: run.ruleVersion, observedAt: recordedAt, strategy: decision.id }
      add({ ...group, key: `${run.id}:${decision.id}`, symbol: run.symbol, label: recommendation === 'BEKLE' ? 'NÖTR' : recommendation,
        decidedAt: recordedAt, analysisAsOf: decision.decisionAt, score, ref, strategies: [decision.id] })
    }
  }

  const seen = new Set<string>()
  for (const { snapshot: event, observedAt } of archive.news) {
    if (!visibleNews(event, observedAt, cutoff) || event.revision === 'cancellation') continue
    for (const { symbol } of event.issuers) {
      const group = context(symbol, observedAt, knownSectorAt(symbol, observedAt))
      if (!group) continue
      const key = JSON.stringify([event.source.kind === 'kap' && event.kapDisclosureId ? 'kap' : event.source.id,
        event.kapDisclosureId ?? event.id, symbol])
      if (seen.has(key)) continue
      seen.add(key)
      const coverage = scopeRows.get(symbol)!
      coverage.newsEvents++
      if (!coverage.firstNewsEvent || observedAt < coverage.firstNewsEvent) coverage.firstNewsEvent = observedAt
      if (config.scope !== 'news') continue
      add({ ...group, key, symbol, label: eventLabels[event.direction], decidedAt: observedAt, analysisAsOf: event.publishedAt!,
        score: null, strategies: [], ref: { scope: 'news', id: event.id, sourceId: event.source.id,
          observedAt, version: 'MODEL_VERSION_NOT_RECORDED' } })
    }
  }
  return { candidates, members, scopeRows, incompleteCombined, combinedGaps: [...combinedGaps], ignoredReplay, sectors: [...sectors].sort(),
    rules: [...rules.values()], fundamentalModels: [...fundamentalModels.values()], unavailableStrategies: [...unavailable.values()] }
}
