import { randomUUID } from 'node:crypto'
import type {
  BacktestBenchmark, BacktestConfig, BacktestHorizon, BacktestLabel, BacktestMetric, BacktestObservation,
  BacktestOutcome, BacktestPricePoint, BacktestReadiness, BacktestResults, BacktestRun, BacktestStatus,
} from '../../shared/backtest.ts'
import { localDay } from '../bist/calendar.ts'
import type { MarketHistory, PriceRow, Session } from './history.ts'
import { observations } from './observations.ts'
import type { Candidate } from './observations.ts'
import { archiveLimit } from './store.ts'
import type { ArchiveInputs } from './store.ts'

export const backtestVersion = 'bist-signal-validation-1'
const bullish = new Set<BacktestLabel>(['AL', 'GÜÇLÜ AL'])
const bearish = new Set<BacktestLabel>(['SAT/ÇIKIŞ', 'GÜÇLÜ SAT/YÜKSEK RİSK'])

const direction = (label: BacktestLabel) => bullish.has(label) ? 'AL' : bearish.has(label) ? 'SAT/ÇIKIŞ' : label

export function selectedSymbols(config: BacktestConfig, market: MarketHistory) {
  if (config.universe === 'selected') return config.symbols
  const universe = market.universe
  if (!universe || universe.from > config.from || universe.through < config.through) return []
  return [...new Set(universe.members.filter((member) => member.from <= config.through && member.through >= config.from &&
    (!config.sector || member.sector === config.sector)).map(({ symbol }) => symbol))].sort()
}

function firstOpenAfter(sessions: Session[], at: string) {
  let low = 0
  let high = sessions.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (sessions[middle].openAt <= at) low = middle + 1
    else high = middle
  }
  return low
}

const point = (row: PriceRow, session: Session, side: 'open' | 'close'): BacktestPricePoint =>
  ({ date: row.date, at: side === 'open' ? session.openAt : session.closeAt, price: row[side], availableAt: row.availableAt })

function indexReturn(market: MarketHistory, symbol: string | null, window: Session[], gross: number): BacktestBenchmark | null {
  const index = symbol ? market.indexes.get(symbol) : undefined
  if (!symbol || !index || window.some((slot) => !index.rows.has(slot.date))) return null
  const first = window[0]
  const last = window[window.length - 1]
  const entry = point(index.rows.get(first.date)!, first, 'open')
  const exit = point(index.rows.get(last.date)!, last, 'close')
  const result = exit.price / entry.price - 1
  if (!Number.isFinite(result) || !Number.isFinite(gross - result)) return null
  return { symbol, kind: index.kind, entry, exit, gross: result, excess: gross - result }
}

function measure(candidate: Candidate, horizon: BacktestHorizon, config: BacktestConfig, market: MarketHistory, cutoff: string): BacktestOutcome {
  const base: BacktestOutcome = { horizon, entry: null, exit: null, gross: null, net: null,
    bist100: null, sector: null, issue: null, overlaps: false, overlapsUnique: false }
  const calendar = market.calendar
  const equity = market.equities.get(candidate.symbol)
  const day = localDay(Date.parse(candidate.decidedAt))
  if (!calendar || day < calendar.from || day > calendar.through) return { ...base, issue: 'Karar günü doğrulanmış seans takviminde yok.' }
  if (!equity?.adjustment) return { ...base, issue: 'Kurumsal işlem düzeltmesi doğrulanmış fiyat serisi yok.' }
  const sessions = calendar.sessions
  let start = firstOpenAfter(sessions, candidate.decidedAt)
  while (start < sessions.length && equity.noTrade.has(sessions[start].date)) start++
  const first = sessions[start]
  if (!first || first.openAt > cutoff) return { ...base, issue: 'Karar sonrasındaki seans henüz açılmadı veya takvimde yok.' }
  const firstRow = equity.rows.get(first.date)
  if (!firstRow) return { ...base, issue: `İlk uygun seansın açılışı doğrulanamadı (${first.date}).` }
  base.entry = point(firstRow, first, 'open')
  const last = sessions[start + horizon - 1]
  if (!last || last.closeAt > cutoff) return { ...base, issue: 'Ölçüm ufku kapanmadı veya takvim kapsamı dışında.' }
  const window = sessions.slice(start, start + horizon)
  const gap = window.find(({ date }) => !equity.rows.has(date))
  if (gap) return { ...base, issue: `Ölçüm ufkunda doğrulanmış fiyat eksik (${gap.date}).` }
  const exit = point(equity.rows.get(last.date)!, last, 'close')
  const gross = exit.price / base.entry.price - 1
  const fee = config.commissionBps / 10_000
  const slip = config.slippageBps / 10_000
  const net = bullish.has(candidate.label)
    ? (exit.price * (1 - slip) * (1 - fee)) / (base.entry.price * (1 + slip) * (1 + fee)) - 1 : null
  if (!Number.isFinite(gross) || (net !== null && !Number.isFinite(net))) {
    return { ...base, issue: 'Fiyat oranı güvenilir sayısal aralık dışında.' }
  }
  return { ...base, exit, gross, net,
    bist100: config.benchmark === 'sector' ? null : indexReturn(market, 'XU100', window, gross),
    sector: config.benchmark === 'bist100' ? null : indexReturn(market, candidate.benchmark, window, gross) }
}

function markOverlaps(rows: BacktestObservation[], unique: boolean) {
  const until = new Map<string, string>()
  for (const row of rows) {
    if (unique && !row.uniqueDay) continue
    for (const result of row.outcomes) {
      if (!result.entry || !result.exit) continue
      const key = JSON.stringify([row.symbol, direction(row.label), result.horizon])
      const prior = until.get(key)
      const overlap = Boolean(prior && result.entry.at <= prior)
      if (unique) result.overlapsUnique = overlap
      else result.overlaps = overlap
      if (!prior || result.exit.at > prior) until.set(key, result.exit.at)
    }
  }
}

function measureCandidates(candidates: Candidate[], config: BacktestConfig, market: MarketHistory, cutoff: string) {
  const seen = new Set<string>()
  const rows = [...candidates].sort((a, b) => a.decidedAt.localeCompare(b.decidedAt) || a.key.localeCompare(b.key))
    .map((candidate): BacktestObservation => {
      const { benchmark: _benchmark, ...result } = candidate
      const key = JSON.stringify([candidate.symbol, direction(candidate.label), localDay(Date.parse(candidate.decidedAt))])
      const uniqueDay = !seen.has(key)
      seen.add(key)
      return { ...result, uniqueDay, outcomes: config.horizons.map((horizon) => measure(candidate, horizon, config, market, cutoff)) }
    })
  markOverlaps(rows, false)
  markOverlaps(rows, true)
  return rows
}

const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
function median(values: number[]) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

function summary(group: string, horizon: BacktestHorizon, rows: BacktestObservation[], unique: boolean): BacktestMetric {
  const outcomes = rows.flatMap((row) => row.outcomes.filter((item) => item.horizon === horizon))
  const gross = outcomes.flatMap((item) => item.gross === null ? [] : [item.gross])
  const net = outcomes.flatMap((item) => item.net === null ? [] : [item.net])
  const bist100 = outcomes.flatMap((item) => item.bist100 ? [item.bist100.excess] : [])
  const sector = outcomes.flatMap((item) => item.sector ? [item.sector.excess] : [])
  return {
    group, horizon, total: outcomes.length, measured: gross.length, unavailable: outcomes.length - gross.length,
    overlapping: outcomes.filter((item) => unique ? item.overlapsUnique : item.overlaps).length,
    mean: mean(gross), median: median(gross), positive: gross.length ? gross.filter((value) => value > 0).length / gross.length : null,
    negative: gross.length ? gross.filter((value) => value < 0).length / gross.length : null,
    netMean: mean(net), bist100Excess: mean(bist100), bist100Count: bist100.length,
    sectorExcess: mean(sector), sectorCount: sector.length,
  }
}

function results(all: BacktestObservation[], horizons: BacktestHorizon[], unique: boolean): BacktestResults {
  const rows = unique ? all.filter((row) => row.uniqueDay) : all
  function grouped(keys: (row: BacktestObservation) => string[]) {
    const groups = new Map<string, BacktestObservation[]>()
    for (const row of rows) for (const key of keys(row)) {
      const list = groups.get(key) ?? []
      list.push(row)
      groups.set(key, list)
    }
    return [...groups].sort(([a], [b]) => a.localeCompare(b, 'tr')).flatMap(([key, list]) =>
      horizons.map((horizon) => summary(key, horizon, list, unique)))
  }
  return {
    overall: horizons.map((horizon) => summary('Tüm gözlemler', horizon, rows, unique)),
    labels: grouped((row) => [row.label]), symbols: grouped((row) => [row.symbol]),
    sectors: grouped((row) => [row.sector ?? 'Sektör kaydı yok']), strategies: grouped((row) => row.strategies),
  }
}

export function prepareBacktest(config: BacktestConfig, symbols: string[], market: MarketHistory, archive: ArchiveInputs, cutoff: string) {
  const inputs = observations(config, symbols, archive, market, cutoff)
  const limitExceeded = archive.truncated || inputs.candidates.length > archiveLimit
  const rows = limitExceeded ? [] : measureCandidates(inputs.candidates, config, market, cutoff)
  const measurable = rows.filter((row) => row.outcomes.some((outcome) => outcome.gross !== null)).length
  const warnings = [...market.warnings]
  const calendar = market.calendar
  const universe = market.universe
  const sessions = calendar?.sessions ?? []
  const known = sessions.filter((slot) => slot.date >= config.from && slot.date <= config.through && slot.closeAt <= cutoff)
  const after = sessions.filter((slot) => slot.date > config.through).slice(0, Math.max(...config.horizons))
  const scopeSessions = [...known, ...after.filter((slot) => slot.closeAt <= cutoff)]
  const coverage: BacktestReadiness['symbols'] = symbols.map((symbol) => {
    const series = market.equities.get(symbol)
    const days = config.universe === 'historical' ? scopeSessions.filter((day) =>
      inputs.members.get(symbol)?.some((member) => member.from <= day.date && day.date <= member.through)) : scopeSessions
    const available = days.filter(({ date }) => series?.rows.has(date)).map(({ date }) => date)
    const expected = calendar && calendar.from <= config.from && calendar.through >= config.through ? days.length : null
    return { symbol, firstPrice: available[0] ?? null, lastPrice: available.at(-1) ?? null, expected,
      prices: available.length, gaps: expected === null ? null : days.filter((slot) =>
        !series?.rows.has(slot.date) && !series?.noTrade.has(slot.date)).length,
      adjustment: series?.adjustment ?? null, ...inputs.scopeRows.get(symbol)! }
  })
  if (config.universe === 'historical' && !symbols.length) {
    warnings.push('Seçilen aralığı kapsayan tarihsel evren veya filtreye uyan tarihsel üye bulunamadı.')
  }
  if (!universe || universe.from > config.from || universe.through < config.through || !universe.includesDelisted) {
    warnings.push('Geçmiş evren ve kot dışı şirket kapsamı tam doğrulanamadı. Hayatta kalma yanlılığı olabilir.')
  }
  if (!calendar || calendar.from > config.from || calendar.through < config.through) {
    warnings.push('Doğrulanmış seans takvimi seçili dönemin tamamını kapsamıyor.')
  }
  if (coverage.some((row) => !row.adjustment)) warnings.push('Bir veya daha fazla sembolün doğrulanmış düzeltme yöntemi eksik.')
  if (coverage.some((row) => (row.gaps ?? 0) > 0)) warnings.push('Seçili fiyat serilerinde doğrulanamayan seanslar var.')
  if (coverage.some((row) => row.financialSnapshots === 0)) warnings.push('Bazı sembollerde yayımlanma zamanı doğrulanmış temel analiz kaydı bulunamadı.')
  if (coverage.some((row) => row.newsEvents === 0 && row.completeCombined === 0)) warnings.push('Bazı sembollerde tarihsel Haber/KAP kapsamı kanıtlanamadı.')
  if (limitExceeded) warnings.push(`Arşiv sınırı aşıldı. Aralığı veya filtreyi daraltın. Bir çalışmada en çok ${archiveLimit} gözlem ölçülür.`)
  if (inputs.ignoredReplay) warnings.push(`${inputs.ignoredReplay} tekrar oynatım veya özgünlüğü doğrulanamayan birleşik kayıt dışarıda bırakıldı.`)

  const combinedIncomplete = config.scope === 'combined' &&
    (inputs.incompleteCombined > 0 || !symbols.length || coverage.some((row) => row.completeCombined === 0))
  if (combinedIncomplete) warnings.push('Tam tarihsel doğrulama yapılamıyor. Özgün F, T, piyasa veya Haber/KAP anlık görüntüsü eksik.', ...inputs.combinedGaps)
  if (!inputs.candidates.length) warnings.push('Seçilen kapsam ve filtre için zaman damgası doğrulanmış gözlem yok.')
  else if (!limitExceeded && !measurable) warnings.push('Seçili hiçbir ufuk için doğrulanmış açılış ve kapanış çifti bulunamadı.')

  const codes = new Set(config.benchmark !== 'sector' ? ['XU100'] : [])
  if (config.benchmark !== 'bist100') {
    for (const candidate of inputs.candidates) if (candidate.benchmark) codes.add(candidate.benchmark)
    for (const items of inputs.members.values()) for (const member of items) if (member.benchmark) codes.add(member.benchmark)
    if (!codes.size || (codes.size === 1 && codes.has('XU100'))) warnings.push('Seçili şirketler için tarihsel sektör endeksi eşlemesi yok.')
  }
  const benchmarks = [...codes].flatMap((symbol) => {
    const data = market.indexes.get(symbol)
    if (!data) {
      warnings.push(`${symbol} endeksinin doğrulanmış açılış ve kapanış verisi yok.`)
      return []
    }
    return [{ symbol, name: data.name, kind: data.kind,
      prices: scopeSessions.filter(({ date }) => data.rows.has(date)).length, expected: scopeSessions.length }]
  })
  const benchmarkGaps = rows.some((row) => row.outcomes.some((item) => item.gross !== null &&
    ((config.benchmark !== 'sector' && !item.bist100) || (config.benchmark !== 'bist100' && !item.sector))))
  if (benchmarkGaps) warnings.push('Bazı ufuklar için aynı seanslara ait benchmark eşleşmesi eksik. Fazla getiri yalnızca eşleşen gözlemlerden hesaplandı.')
  const canRun = !combinedIncomplete && !limitExceeded && measurable > 0
  if (config.scope === 'combined' && !canRun && !combinedIncomplete) {
    warnings.push('Tam tarihsel doğrulama yapılamıyor. İstenen fiyat ufku veya arşiv kapsamı ölçülemiyor.')
  }
  const readiness: BacktestReadiness = {
    canRun, checkedAt: cutoff, scope: config.scope, source: market.source,
    calendar: calendar ? { reference: calendar.reference, from: calendar.from, through: calendar.through } : null,
    historicalUniverse: universe ? { reference: universe.reference, from: universe.from, through: universe.through,
      includesDelisted: universe.includesDelisted } : null,
    symbols: coverage, sectors: inputs.sectors, benchmarks, matched: inputs.candidates.length, measurable,
    warnings: [...new Set(warnings)], unavailableStrategies: inputs.unavailableStrategies,
  }
  const partial = benchmarkGaps || coverage.some((row) => row.matchingObservations === 0) ||
    rows.some((row) => row.outcomes.some((item) => item.gross === null))
  const status: BacktestStatus = !canRun ? 'INSUFFICIENT_DATA' : partial ? 'PARTIAL' : 'READY'
  return { status, readiness, rows: canRun ? rows : [], rules: inputs.rules, fundamentalModels: inputs.fundamentalModels }
}

export function finalizeBacktest(config: BacktestConfig, prepared: ReturnType<typeof prepareBacktest>, recordedAt: string): BacktestRun {
  const { status, readiness, rows, rules, fundamentalModels } = prepared
  return {
    id: randomUUID(), recordedAt, version: backtestVersion, config, status, readiness, rules, fundamentalModels,
    versions: [...new Set(rows.map(({ ref }) => ref.version))].sort(),
    results: { all: results(rows, config.horizons, false), unique: results(rows, config.horizons, true) },
    observations: rows,
  }
}
