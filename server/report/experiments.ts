import type { DailyAnalysisView } from '../../shared/daily-analysis.ts'
import type { TradeRecord } from '../../shared/monitor.ts'
import type { SignalJournalRow } from '../../shared/signal-journal.ts'
import { modelStrategyId } from '../../shared/models.ts'

interface Sample { signal: SignalJournalRow; value: number; baselineOrder: number }
const feeRate = 0.001
const minimumResolved = 30
const trainingSessions = 20
const blockSessions = 5

function modelResults(rows: Sample[]) {
  const realized = rows.flatMap(({ signal }) => {
    const trade = signal.trade
    if (!trade?.entry || !trade.exitPrice || !trade.exitDate || !['TARGET', 'STOP', 'TIMEOUT'].includes(trade.status)) return []
    const net = trade.exitPrice * (1 - feeRate) - trade.entry * (1 + feeRate)
    return [{ trade, fraction: net / (trade.entry * (1 + feeRate)), r: trade.risk > 0 ? net / trade.risk : null }]
  })
  const dayResult = new Map<string, number[]>()
  for (const row of realized) {
    const day = row.trade.exitDate!
    dayResult.set(day, [...dayResult.get(day) ?? [], row.fraction])
  }
  let equity = 1, peak = 1, maxDrawdown = 0
  const average = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
  const sessionCurve = [...dayResult].sort(([a], [b]) => a.localeCompare(b)).map(([day, fractions]) => {
    equity *= 1 + average(fractions)!
    peak = Math.max(equity, peak)
    const drawdown = (equity / peak - 1) * 100
    maxDrawdown = Math.min(drawdown, maxDrawdown)
    return { day, returnPercent: (equity - 1) * 100, drawdownPercent: drawdown }
  })
  return { sample: realized.length, signals: rows.length, unresolved: rows.length - realized.length,
    meanNetPercent: average(realized.map(row => row.fraction * 100)),
    expectancyR: average(realized.flatMap(row => row.r === null ? [] : [row.r])),
    netReturnPercent: sessionCurve.at(-1)?.returnPercent ?? null, maxDrawdownPercent: realized.length ? maxDrawdown : null,
    curve: sessionCurve, signalIds: rows.map(row => row.signal.signal_id) }
}

function walkForward(rows: Sample[], select: (eligible: Sample[]) => Sample[], windowEligible: (t: TradeRecord) => boolean) {
  const byDay = new Map<string, Sample[]>()
  for (const row of rows) byDay.set(row.signal.day, [...byDay.get(row.signal.day) ?? [], row])
  const sessions = [...byDay.keys()].sort()
  const windows = []
  const baselineRows: Sample[] = [], shadowRows: Sample[] = []
  for (let i = trainingSessions; i < sessions.length; i += blockSessions) {
    const testDates = sessions.slice(i, i + blockSessions)
    const trainDates = sessions.slice(i - trainingSessions, i)
    const train = trainDates.flatMap(day => byDay.get(day) ?? [])
      .filter(row => row.signal.trade?.exitDate && row.signal.trade.exitDate < testDates[0] && windowEligible(row.signal.trade))
    if (train.length < minimumResolved) continue
    const eligible = testDates.flatMap(day => byDay.get(day) ?? [])
    const shadow = testDates.flatMap(day => select(byDay.get(day) ?? []))
    windows.push({ trainingFrom: trainDates[0], trainingThrough: trainDates.at(-1), trainingResolved: train.length,
      testFrom: testDates[0], testThrough: testDates.at(-1)! , baseline: modelResults(eligible), shadow: modelResults(shadow) })
    baselineRows.push(...eligible)
    shadowRows.push(...shadow)
  }
  const baseline = modelResults(baselineRows), shadow = modelResults(shadowRows)
  const diff = (a: number | null, b: number | null) => a === null || b === null ? null : b - a
  return { status: baseline.sample >= minimumResolved && shadow.sample >= minimumResolved ? 'MEASURED' : 'INSUFFICIENT',
    availableCandidates: rows.length, availableSessions: sessions.length, windows, baseline, shadow,
    difference: { signals: shadow.signals - baseline.signals, meanNetPercent: diff(baseline.meanNetPercent, shadow.meanNetPercent),
      expectancyR: diff(baseline.expectancyR, shadow.expectancyR), netReturnPercent: diff(baseline.netReturnPercent, shadow.netReturnPercent),
      maxDrawdownPercent: diff(baseline.maxDrawdownPercent, shadow.maxDrawdownPercent) } }
}

export function shadowExperiments(signals: SignalJournalRow[], viewOf?: (day: string) => DailyAnalysisView) {
  const eligible = (trade: TradeRecord) => trade.entry != null && trade.exitPrice != null && trade.rMultiple != null &&
    ['TARGET', 'STOP', 'TIMEOUT'].includes(trade.status)
  const covered = signals.filter(signal => Boolean(signal.candidate.signal_id))
  const evidenceDays = [...new Set(covered.map(row => row.day))]
  const tech = covered.flatMap(signal => {
    const strategy = [signal.primaryStrategy, ...signal.supportingStrategies].find(row =>
      row && modelStrategyId(row.strategy_id) === 'S02' && row.timeframe === '1d' &&
      row.candleClosedAt && row.candleClosedAt <= signal.candidate.publishedAt)
    const volume = signal.candidate.technicalEvidence?.relativeDailyVolume
    return strategy && volume != null ? [{ signal, value: volume, baselineOrder: -signal.candidate.combinedScore }] : []
  })
  const timestamped = covered.filter(row => {
    const report = row.candidate.fundamentalEvidence
    return row.candidate.sector && report?.value != null && report.publishedAt && report.observedAt &&
      report.publishedAt <= report.observedAt && report.observedAt <= row.candidate.publishedAt
  })
  const fundamentals = timestamped.flatMap(signal => {
    const cohort = timestamped.filter(row => row.day === signal.day && row.candidate.sector === signal.candidate.sector &&
      row.candidate.publishedAt <= signal.candidate.publishedAt)
    if (cohort.length < 3) return []
    const report = signal.candidate.fundamentalEvidence!
    const percentile = cohort.filter(row => row.candidate.fundamentalEvidence!.value! <= report.value!).length / cohort.length
    const age = (Date.parse(signal.candidate.publishedAt) - Date.parse(report.publishedAt!)) / 86400000
    return [{ signal, value: age >= 0 && age <= 120 ? percentile : 0, baselineOrder: -signal.candidate.combinedScore }]
  })
  const rank = evidenceDays.flatMap(day => {
    const dayView = viewOf?.(day)
    const preopen = dayView?.reports.find(row => row.kind === 'PREOPEN')
    const ranking = dayView?.preopenComparison
    if (!preopen || !ranking || ranking.dataDate >= day) return []
    return ranking.rows.flatMap(row => {
      const signal = covered.find(record => record.day === day && record.candidate.symbol === row.symbol &&
        record.candidate.publishedAt <= preopen.publishedAt)
      return signal && row.shadowCandidateRank != null && row.baselineRank != null ?
        [{ signal, value: row.shadowCandidateRank, baselineOrder: row.baselineRank }] : []
    })
  })
  const top = (rows: Sample[], field: 'baselineOrder' | 'value') =>
    [...rows].sort((a, b) => a[field] - b[field] || a.signal.signal_id.localeCompare(b.signal.signal_id)).slice(0, 5)
  // Ranking comparisons use the same daily candidate universe and select equal numbers in each arm.
  const rankedDays = new Map<string, Sample[]>()
  for (const row of rank) rankedDays.set(row.signal.day, [...rankedDays.get(row.signal.day) ?? [], row])
  const rankWalk = walkForward(rank, rows => top(rows, 'value'), eligible)
  const baseIds = new Set([...rankedDays.values()].flatMap(rows => top(rows, 'baselineOrder').map(row => row.signal.signal_id)))
  const correctedWindows = rankWalk.windows.map(window => ({ ...window,
    baseline: modelResults(rank.filter(row => row.signal.day >= window.testFrom && row.signal.day <= window.testThrough && baseIds.has(row.signal.signal_id))) }))
  const testedIds = new Set(correctedWindows.flatMap(window => window.baseline.signalIds))
  const rankBaseline = modelResults(rank.filter(row => testedIds.has(row.signal.signal_id)))
  const rankDiff = (a: number | null, b: number | null) => a == null || b == null ? null : b - a
  return {
    mode: 'SHADOW', method: 'Sabit kurallar · kayan 20 sinyal seansı / sonraki 5 seans · eğitimde kapanışı testten önce olan en az 30 işlem',
    minimumOutOfSampleClosedPerArm: minimumResolved, feeBpsEachSide: feeRate * 10000,
    curveMethod: 'Araştırma endeksi: çıkış günü eşit ağırlıklı net sonuçlar zincirlenir. Gerçek portföy sermaye eğrisi ayrı hesaplanır.',
    hypotheses: [
      { id: 'S02_RELATIVE_VOLUME', title: 'EMA trend ve göreli hacim', rule: 'Kapanmış günlük hacim / önceki 20 seansın ortalaması ≥ 1',
        required: 'S02 ve kapanmış günlük göreli hacim', ...walkForward(tech, rows => rows.filter(row => row.value >= 1), eligible) },
      { id: 'FUNDAMENTAL_SECTOR_FRESHNESS', title: 'Temel puan, sektör sırası ve güncellik', rule: 'En az üç zaman uyumlu sektör eşi · üst yarı · açıklama yaşı en fazla 120 gün',
        required: 'Doğrulanmış finansal açıklama tarihi ve karar anında görülmüş sektör eşleri',
        ...walkForward(fundamentals, rows => rows.filter(row => row.value >= 0.5), eligible) },
      { id: 'S19_RANKING', title: 'S19 gölge sıralaması', rule: 'Aynı açılış öncesi aday havuzunda iki sıralamanın ilk beşi',
        required: 'Açılıştan önce görülmüş önceki kapanış sıralaması ve doğrulanmış sinyal geçmişi',
        ...rankWalk, windows: correctedWindows, baseline: rankBaseline,
        status: rankBaseline.sample >= minimumResolved && rankWalk.shadow.sample >= minimumResolved ? 'MEASURED' : 'INSUFFICIENT',
        difference: { signals: rankWalk.shadow.signals - rankBaseline.signals,
          meanNetPercent: rankDiff(rankBaseline.meanNetPercent, rankWalk.shadow.meanNetPercent),
          expectancyR: rankDiff(rankBaseline.expectancyR, rankWalk.shadow.expectancyR),
          netReturnPercent: rankDiff(rankBaseline.netReturnPercent, rankWalk.shadow.netReturnPercent),
          maxDrawdownPercent: rankDiff(rankBaseline.maxDrawdownPercent, rankWalk.shadow.maxDrawdownPercent) } },
    ],
  }
}
