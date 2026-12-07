import type { ModelPortfolioAccount, ModelPortfolioRevision, ModelPortfolioView } from '../../shared/model-portfolio.ts'
import type { UsModelState } from '../us/model-portfolio.ts'

export interface ModelMark { day: string; value: number; benchmark: number | null; complete: boolean }
export function modelSummary(currency: 'USD' | 'TRY', day: string, account: ModelPortfolioAccount | undefined, marks: readonly ModelMark[],
  revisions: readonly Pick<ModelPortfolioRevision, 'day' | 'executeDay' | 'settledAt' | 'decisions' | 'fills'>[]) {
  const valid = marks.filter(row => row.complete && row.day <= day && Number.isFinite(row.value) && row.value > 0)
    .sort((a,b) => a.day.localeCompare(b.day))
  const end = valid.at(-1)
  const shift = (n: number) => new Date(Date.parse(day + 'T12:00:00Z') + n * 86400000).toISOString().slice(0,10)
  const compare = (start?: ModelMark) => start && end && end.day === day && start.day < end.day ? {
    from: start.day, through: end.day, portfolio: end.value / start.value - 1,
    benchmark: start.benchmark && end.benchmark && start.benchmark > 0 && end.benchmark > 0 ? end.benchmark / start.benchmark - 1 : null,
  } : null
  const daily = compare(valid.filter(row => row.day < day).at(-1))
  const weekly = compare(valid.filter(row => row.day <= shift(-7)).at(-1))
  const monthly = compare(valid.filter(row => row.day <= shift(-30)).at(-1))
  let peak = 0, drawdown = 0
  for (const row of valid) { peak = Math.max(peak, row.value); drawdown = Math.max(drawdown, 1 - row.value / peak) }
  return { currency, day, markedDay: end?.day ?? null, complete: end?.day === day,
    value: end?.day === day ? end.value : null, cash: account?.cash ?? null, fees: account?.fees ?? null,
    daily, weekly, monthly, sinceInception: account && end?.day === day && account.startingCash > 0 ? end.value / account.startingCash - 1 : null,
    commonPeriod: compare(valid[0]), maxDrawdown: valid.length > 1 ? drawdown : null,
    observations: valid.length, positions: account?.positions ?? [],
    revisions: revisions.filter(row => row.day <= day).slice(-52), benchmarkName: currency === 'USD' ? 'SPY' : 'XU100' }
}
export function usModelSummary(day: string, model: UsModelState) {
  return modelSummary('USD', day, model.account, model.marks, model.revisions)
}
export function bistModelSummary(day: string, model: ModelPortfolioView) {
  const marks = (model.revisions ?? []).filter(row => row.settledAt && row.value !== null)
    .map(row => ({ day: row.executeDay, value: row.value!, benchmark: row.settledBenchmark ?? null, complete: true }))
  return modelSummary('TRY', day, model.account, marks, model.revisions ?? [])
}
export function modelMarkdown(label: string, report: ReturnType<typeof modelSummary>) {
  const pct = (n: number | null | undefined) => n == null ? '—' : (n * 100).toFixed(2) + '%'
  return ['', '### ' + label + ' · ' + report.currency,
    'Değerleme: ' + (report.markedDay ?? '—') + ' · ' + (report.complete ? 'Tam' : 'Güncel doğrulanmış değerleme yok'),
    'Değer: ' + (report.value ?? '—') + ' · Nakit: ' + (report.cash ?? '—'),
    '| Dönem | Portföy | ' + report.benchmarkName + ' |', '| --- | --- | --- |',
    ...([['Günlük', report.daily], ['7 gün', report.weekly], ['30 gün', report.monthly], ['Ortak dönem', report.commonPeriod]] as const)
      .map(([name, row]) => '| ' + name + ' | ' + pct(row?.portfolio) + ' | ' + pct(row?.benchmark) + ' |'),
    'Başlangıçtan beri: ' + pct(report.sinceInception) + ' · Azami gözlenen düşüş: ' + pct(report.maxDrawdown),
    ...report.positions.map(row => '- ' + row.symbol + ' · ' + row.units + ' adet · Son fiyat ' + row.mark + ' (' + row.markDay + ')'),
    ...report.revisions.slice(-1).flatMap(row => row.decisions.map(move => '- ' + row.day + ' · ' + move.symbol + ' · ' + move.action + ' · ' + move.reason)),
    'Eksik dönemler hesaplanmaz; kur dönüşümü uygulanmaz.'].join('\n')
}
