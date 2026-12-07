import type { DailyAnalysisView } from '../../shared/daily-analysis.ts'
import type { MonitorEvaluation, TradeRecord } from '../../shared/monitor.ts'
import type { SignalJournalRow } from '../../shared/signal-journal.ts'
import { signalStatusLabels } from '../../shared/signal-journal.ts'
import { attributionLabels, portfolioOperationLabels } from '../../shared/portfolio.ts'
import type { PortfolioView, PortfolioTrade } from '../../shared/portfolio.ts'
import { modelDefinitions, modelStrategyId, modelVersion, strategyModelNames, strategyModels } from '../../shared/models.ts'
import { shiftDay } from '../bist/calendar.ts'
import { performanceStats } from '../monitor/ledger.ts'
import { signalJournal, strategyJournal } from '../monitor/signal-journal.ts'
import { auditSignal,ownership } from '../research/audit.ts'
import { charts } from './evidence.ts'
import type { CandleSource, SnapshotSource } from './evidence.ts'
import { shadowExperiments } from './experiments.ts'

export interface ReportInput {
  research?: ReturnType<ReturnType<typeof import('../research/runtime.ts').startResearch>['report']>
  day: string
  generatedAt: string
  view: DailyAnalysisView
  evaluations: MonitorEvaluation[]
  trades: TradeRecord[]
  manual: PortfolioTrade[]
  portfolio: unknown
  signals?: SignalJournalRow[]
  snapshot?: SnapshotSource
  candles?: CandleSource
  historyView?: (day: string) => DailyAnalysisView
}
const mean = (nums: number[]) => nums.length ? nums.reduce((sum, value) => sum + value, 0) / nums.length : null

export function buildReport({ day, research:extraResearch, generatedAt, view, evaluations, trades, manual, portfolio, signals, snapshot, candles, historyView }: ReportInput) {
  const close = view.reports.find(report => report.kind === 'CLOSE')
  if (!close || view.date !== day) throw new Error('No closing report for session')
  const outcomes = close.outcomes
  const candidates = new Map(view.reports.flatMap(report => report.entries).map(row => [row.symbol, row]))
  for (const row of close.candidates) if (!candidates.has(row.symbol)) candidates.set(row.symbol, row)
  const proposals = [...candidates.values()]
  const reportedTrades = trades.filter(trade => trade.sessionDate <= day && (trade.exitDate === null || trade.exitDate <= day))
  const sentToday = manual.filter(row => row.date === day)
  const strategies = Object.entries(strategyModelNames).map(([id, name]) => {
    const names = new Set(proposals.filter(row => row.signals?.some(signal => modelStrategyId(signal) === id)).map(row => row.symbol))
    const history = reportedTrades.filter(row => row.signals.some(signal => modelStrategyId(signal) === id))
    const periods = [7, 30, 90].map(days => ({ days,
      ...performanceStats(history.filter(row => row.exitDate && row.exitDate >= shiftDay(day, 1 - days))) }))
    return { id, name, models: strategyModels[id as keyof typeof strategyModels], candidates: names.size,
      triggered: outcomes.filter(row => names.has(row.symbol) && row.modelEntry !== null).length,
      meanCloseReturnPct: mean(outcomes.flatMap(row => names.has(row.symbol) && row.returnPercent !== null ? [row.returnPercent] : [])),
      periods,
    }
  })
  const journal = signals ?? signalJournal(view.reports, reportedTrades, day)
  const todaySignals = journal.filter(row => row.day === day)
  const confirmedStats = strategyJournal(journal, day)
  const positions = portfolio as PortfolioView | null
  const visual = charts(day, generatedAt, view, todaySignals, positions, snapshot, candles)
  const research = shadowExperiments(journal, historyView)
  const marketCount = view.market ? view.market.rising + view.market.falling + view.market.flat : null
  const summary = {
    scans: view.reports.filter(row => row.kind !== 'CLOSE').length,
    evaluated: close.coverage.evaluated, universe: close.coverage.total,
    candidates: proposals.length, outcomes: outcomes.length, triggered: outcomes.filter(row => row.modelEntry !== null).length,
    targets: outcomes.filter(row => row.status === 'TARGET_SEEN').length,
    stops: outcomes.filter(row => row.status === 'STOP_SEEN').length,
    noTrigger: outcomes.filter(row => row.status === 'NO_TRIGGER').length,
    cancelled: outcomes.filter(row => row.status === 'CANCELLED').length,
    unavailable: outcomes.filter(row => row.status === 'DATA_MISSING').length,
    marketCount, marketUniverse: view.market?.total ?? null,
    modeledOpen: todaySignals.filter(row => row.status === 'OPEN' || row.status === 'TRIGGERED').length,
    modeledClosed: reportedTrades.filter(row => row.exitDate === day && ['TARGET','STOP','TIMEOUT'].includes(row.status)).length,
    ambiguous: todaySignals.filter(row => row.status === 'AMBIGUOUS').length,
    manualTrades: sentToday.length,
    realizedTodayTl: Math.round(sentToday.reduce((sum, row) => sum + (row.realized ?? 0), 0) * 100) / 100,
  }
  return {
    report_type: 'memobot_bist_daily_v1', schema_version: 2, day, timezone: 'Europe/Istanbul', market_close_at: close.dataAt,
    close_report_at: close.publishedAt, generated_at: generatedAt, source_environment: 'BIST_MARKET_AND_MANUAL_LEDGER',
    records: { closing: close, timeline: view.reports, proposals, evaluations, outcomes,
      completedToday: reportedTrades.filter(row => row.exitDate === day), disclosures: view.disclosures ?? [] },
    summary, source_quality: { market: view.status, brokerMail: view.brokerMail ?? null, missingEvaluation: close.coverage.missing,
      unverifiedStrategyRecords: todaySignals.filter(row => !row.primaryStrategy?.strategy_version).map(row => row.signal_id),
      missingFinancialPublication: todaySignals.filter(row => !row.candidate.fundamentalEvidence?.publishedAt).map(row => row.signal_id),
      missingKapPublication: visual.kap.filter(row => !row.publishedAt).map(row => row.id) },
    research:extraResearch??null, signal_journal: todaySignals, execution_audit: todaySignals.map(row=>auditSignal(row,manual)), ownership_evidence: ownership,
    candidate_evidence: todaySignals.map(row => {
      const evidence = row.candidate.fundamentalEvidence
      const strategies = [row.primaryStrategy, ...row.supportingStrategies].filter(item => item !== null)
      return { signal_id: row.signal_id, symbol: row.candidate.symbol,
        priceAt: row.candidate.priceAt, price: row.candidate.price, entry: row.candidate.entry,
        stop: row.candidate.stop, target: row.candidate.target,
        technical: row.candidate.technicalEvidence ?? null, strategies,
        failedFilters: row.candidate.technicalEvidence?.failedFilters ?? strategies.flatMap(item =>
          (item.conditions ?? []).filter(condition => !condition.passed).map(condition => ({ strategy: item.strategy_id, label: condition.label }))),
        priceDataStatus: row.candidate.technicalEvidence ? 'CAPTURED' : 'MISSING',
        fundamental: { source: 'İş Yatırım', score: row.candidate.fundamentalScore, report: evidence ?? null,
          periodEnd: evidence?.periodEnd ?? row.candidate.fundamentalQuarter,
          publishedAt: evidence?.publishedAt ?? null, observedAt: evidence?.observedAt ?? null,
          status: evidence ? evidence.rules.some(rule => rule.status === 'INVALID') ? 'INVALID' : evidence.issue ? 'PARTIAL' : evidence.availableWeight < evidence.applicableWeight ? 'PARTIAL' : 'CAPTURED' : 'MISSING' } }
    }),
    strategy_statistics: confirmedStats, chart_data: {
      sectors: visual.sectors, portfolio: visual.portfolio, candidates: visual.candidates,
      strategies: { source: 'Sinyal ve model işlem günlüğü', timeframe: '7/30/90 calendar days', updatedAt: generatedAt,
        units: { expectancy: 'R', bounds: 'proportion', sample: 'count' }, series: confirmedStats },
    },
    portfolio_views: positions?.analytics ?? null, kap_events: visual.kap, shadow_experiments: research,
    watch_plan: todaySignals.filter(row => ['CANDIDATE', 'OPEN', 'TRIGGERED', 'NO_TRIGGER', 'DATA_MISSING'].includes(row.status)).map(row => ({
      signal_id: row.signal_id, symbol: row.candidate.symbol,
      trigger: row.outcome?.modelEntry != null ? 'Açık model sinyali · stop ve hedefi izle' : 'Fiyat giriş seviyesine ulaştığında koşulları yeniden doğrula',
      entry: row.candidate.entry, invalidation: row.candidate.stop, target: row.candidate.target, reason: row.candidate.reasons[0] ?? null })),
    development_findings: [
      { observation: 'Eski adaylarda strateji kimliği eksik olabilir.',
        evidence: todaySignals.filter(row => !row.primaryStrategy?.strategy_version).map(row => row.signal_id),
        test: 'İlk aday kaydından sonuca kadar aynı kimlik ve sürüm taşınmalı.',
        criterion: 'Yeni doğrulanmış adayların tamamında strateji kimliği, sürüm ve periyot dolu.' },
      { observation: 'Açık sinyal ve kapanmış model sonucu farklı ölçümlerdir.',
        evidence: { open: summary.modeledOpen, closed: summary.modeledClosed, ambiguous: summary.ambiguous },
        test: 'AT_CLOSE ve aynı mumda çift temas senaryolarını işleme dahil et.',
        criterion: 'Açık veya sıra belirsiz sinyal, kazanma ve kapalı getiri örneklemine girmez.' },
      ...research.hypotheses.map(row => ({ observation: row.title, evidence: { status: row.status, candidates: row.availableCandidates,
        baseline: row.baseline.sample, shadow: row.shadow.sample }, test: row.rule,
        criterion: 'Her kolda en az 30 örneklem dışı kapanış, pozitif net getiri ve R farkı, daha kötü olmayan düşüş.' })),
    ],
    market: view.market, preopen_shadow_comparison: view.preopenComparison,
    strategies, statistical_models: { version: modelVersion, models: modelDefinitions },
    manual_trades: sentToday, portfolio,
    notes: ['Bot öneri getirileri izleme modelidir. Kesinleşmiş kullanıcı işlemleri manuel defterde bulunur.',
      'Bot performansında komisyon veya alış-satış maliyeti doğrulanmadığında maliyet sonrası sonuç hesaplanmaz.',
      'Aynı öneri birden fazla stratejide bulunabilir. Strateji satırları portföy toplamı olarak toplanamaz.',
      'KAP e-postası yorumu kural tabanlıdır ve resmi bildirim bağlantısına dayanır. Yön belirsizse ayrı raporlanır.',
      'Kapanış gölge sıralaması ve açılış öncesi tarihçe karşılaştırması ayrı zamanlarda gözlenmiştir.'],
  }
}

const num = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 3 })
const value = (input: number | null | undefined) => input === undefined || input === null ? '—' : num.format(input)
const cell = (input: unknown) => String(input ?? '—').replace(/[|\r\n]/g, ' ').replace(/[<>]/g, '')
const table = (titles: string[], rows: unknown[][]) => rows.length ? [
  '| ' + titles.join(' | ') + ' |', '| ' + titles.map(() => '---').join(' | ') + ' |',
  ...rows.map(row => '| ' + row.map(cell).join(' | ') + ' |')
] : ['Bu bölüm için kayıt yok.']

export function markdownReport(doc: ReturnType<typeof buildReport>) {
  const { summary, records, market } = doc
  const groups = doc.portfolio_views
  const tradeRows = (rows: PortfolioTrade[]) => rows.map(row => [row.symbol,
    row.operation ? portfolioOperationLabels[row.operation] : row.side, row.quantity, value(row.price), value(row.fee),
    [row.actor, attributionLabels[row.attribution ?? 'UNKNOWN'], row.match?.strategy].filter(Boolean).join(' · '), row.recordedBy,
    row.executedAt ?? row.date, value(row.realized), row.positionId])
  const tradeTitles = ['Hisse','İşlem','Adet','Fiyat','Komisyon','Karar kaynağı','Kaydı giren','Zaman','Gerçekleşen TL','Pozisyon']
  const lines = [
    '# MemoBot Hisse Günlük Strateji Raporu · ' + doc.day, '',
    'Saat dilimi Europe/Istanbul · Kapanış kaydı ' + doc.close_report_at + ' · Oluşturma ' + doc.generated_at, '',
    '## 1. Piyasa ve sektörler', '',
    ...table(['Tarama','Değerlendirilen','Aday','Tetik','Hedef','Stop','Tetik yok','Veri eksik','Manuel kayıt'], [[summary.scans,
      summary.evaluated + '/' + summary.universe, summary.candidates, summary.triggered, summary.targets, summary.stops,
      summary.noTrigger, summary.unavailable, summary.manualTrades]]), '',
    ...(market ? [
      'BIST 100 günlük değişim %' + value(market.indexDay) + '. Kapanış kıyası ' + summary.marketCount + '/' + market.total +
        ' pay. Yükselen ' + market.rising + ', düşen ' + market.falling + ', sabit ' + market.flat + '.',
      market.index.length ? 'Endeks kapanışı ' + value(market.index.at(-1)?.close) + '. Verinin arşiv saati ' + market.observedAt + '.' : '',
      '', ...table(['Sektör', 'Pay kapsamı', 'Günlük medyan %', '5 seans %', 'BIST 100 farkı'],
        market.sectors.map(row => [row.sector,row.covered + '/' + row.total,value(row.day),value(row.week),value(row.relativeWeek)])),
    ] : ['Bu seans için doğrulanmış piyasa tablosu eksik.']), '',
    '## 2. Adaylar ve karar gerekçeleri', '',
    ...table(['Hisse','Sektör','Temel','Teknik','Birleşik','Tetik seviyesi','Stop','Hedef','Strateji'],
      doc.signal_journal.map(({ candidate: row, primaryStrategy, legacyStrategyLabels }) => [row.symbol,row.sector,row.fundamentalScore,
        row.technicalScore,row.combinedScore,value(row.entry),value(row.stop),value(row.target),primaryStrategy?.strategy_id ??
        (legacyStrategyLabels.length ? legacyStrategyLabels.join(', ') + ' (doğrulanmadı)' : 'Bilinmiyor')])), '',
    ...records.proposals.flatMap(row => ['### ' + row.symbol + ' · Karar gerekçesi', '',
      ...row.reasons.map(reason => '- ' + cell(reason)),
      ...(row.strategyModels ?? []).flatMap(model => model.observations.map(observation =>
        '- ' + model.strategy + ' / ' + observation.id + ' · ' + observation.metric + ' ' + observation.value + ' · N=' + observation.sample)), '']),
    ...doc.candidate_evidence.filter(row => row.fundamental.report).flatMap(row => [
      '#### ' + row.symbol + ' · Temel puan kanıtı', '',
      'Dönem ' + (row.fundamental.periodEnd ?? '—') + ' · Resmî açıklanma ' + (row.fundamental.publishedAt ?? 'bilinmiyor') +
        ' · Bot gözlemi ' + (row.fundamental.observedAt ?? 'bilinmiyor'), '',
      ...table(['Ölçüt','Değer','Birim','Eşik','Durum'], row.fundamental.report!.rules.map(rule =>
        [rule.indicator,value(rule.value),rule.unit,value(rule.threshold),rule.status])), '']),
    '## 3. Gerçek portföy PnL’si', '',
    'Günlük gerçekleşen ' + value(summary.realizedTodayTl) + ' TL · Birikimli gerçekleşen ' +
      value((doc.portfolio as PortfolioView | null)?.realized) + ' TL · Açık pozisyon PnL ' +
      value((doc.portfolio as PortfolioView | null)?.unrealized) + ' TL.', '',
    'Bilinen piyasa değeri ' + value((doc.portfolio as PortfolioView | null)?.knownValue) + ' TL · Nakit ' +
      value(groups?.cash) + ' TL · Akış etkisinden arındırılmış getiri %' + value(groups?.portfolioReturn) + '.',
    '', 'Maliyet yöntemi ' + (groups?.costMethod ?? 'Komisyon dahil hareketli ağırlıklı ortalama') +
      ' · Fiyat kapsamı ' + (groups ? groups.coverage.priced + '/' + groups.coverage.holdings : 'bilinmiyor') + '.', '',
    '### Kendi kararıyla açılan gerçek işlemler', '', ...table(tradeTitles, tradeRows(groups?.own.filter(r => r.date === doc.day) ?? [])), '',
    '### MemoBot önerisiyle açılan gerçek işlemler', '', ...table(tradeTitles, tradeRows(groups?.botSupported.filter(r => r.date === doc.day) ?? [])), '',
    '### Kökeni bilinmeyen gerçek işlemler', '', ...table(tradeTitles, tradeRows(groups?.unknown.filter(r => r.date === doc.day) ?? [])), '',
    '### Doğrulanmış model ve gerçekleşme farkı', '',
    ...table(['Hisse','Sinyal','Model girişi','Gerçek fiyat','Gecikme (sn)','Fiyat farkı %','Satılan adet','Gerçek net %','Model brüt %','Gerçek R','Model R','R farkı'],
      (groups?.matches ?? []).map(row => [row.symbol,row.signalId,value(row.modelEntry),value(row.executedPrice),value(row.delaySeconds),
        value(row.priceDifferencePercent),row.realizedQuantity,value(row.actualNetPercent),value(row.modelGrossPercent),value(row.actualR),value(row.modelR),value(row.rDifference)])), '',
    '## 4. Bot sinyal sonuçları', '',
    'Kapanışta açık ' + summary.modeledOpen + ' · Bugün kapanan ' + summary.modeledClosed + ' · Sıra belirsiz ' + summary.ambiguous + '.', '',
    ...table(['Hisse','Sinyal','Strateji','Durum','Model giriş','Tetik zamanı','Açık kapanış getiri %','Kapalı model getiri %'],
      doc.signal_journal.map(row => [row.candidate.symbol,row.signal_id,row.primaryStrategy?.strategy_id,signalStatusLabels[row.status],
        value(row.trade?.entry ?? row.outcome?.modelEntry),row.trade?.activatedAt ?? row.outcome?.activatedAt,
        value(row.trade?.openCloseReturnPercent ?? (row.outcome?.status === 'AT_CLOSE' ? row.outcome.returnPercent : null)),
        value(row.trade?.returnPercent)])), '',
    '### Yalnızca modelde kalan sinyaller', '',
    ...table(['Hisse','Sinyal','Strateji','Durum','Kapalı model %','Açık kapanış %'],
      groups ? groups.modelOnly.filter(row => row.day === doc.day).map(row =>
        [row.symbol,row.id,row.strategy,signalStatusLabels[row.status as keyof typeof signalStatusLabels],value(row.returnPercent),value(row.openCloseReturnPercent)]) :
        doc.signal_journal.map(row => [row.candidate.symbol,row.signal_id,row.primaryStrategy?.strategy_id,signalStatusLabels[row.status],
          value(row.trade?.returnPercent),value(row.outcome?.status === 'AT_CLOSE' ? row.outcome.returnPercent : null)])), '',
    '## 5. Strateji istatistikleri', '',
    ...table(['Strateji','Gün','Aday','Tetik','Açık','Kapalı','Belirsiz','Başarı % [%95]','Ort./medyan %','R / PF','MFE / MAE (R)','Ort. seans'],
      doc.strategy_statistics.flatMap(row => row.periods.map(p => [row.id,p.days,p.candidates,p.triggered,p.open,p.closed,p.ambiguous,
        p.winRate === null ? 'Hesaplanamadı' : value(p.winRate * 100) + ' [' + value(p.winRateLow! * 100) + '–' + value(p.winRateHigh! * 100) + '] N=' + p.samples.r,
        value(p.averageReturn) + ' / ' + value(p.medianReturn) + ' N=' + p.samples.return,
        value(p.expectancyR) + ' / ' + value(p.profitFactor) + ' N=' + p.samples.r,
        value(p.averageMfeR) + ' / ' + value(p.averageMaeR) + ' N=' + p.samples.mfe + '/' + p.samples.mae,
        value(p.averageSessions) + ' N=' + p.samples.holding]))),
    '', '## 6. BorsaDirekt KAP yön analizi', '',
    'Posta tarama durumu ' + (doc.source_quality.brokerMail?.state ?? 'Bilinmiyor') + '.',
    '', ...table(['Hisse','Açıklanma','İlk görülme','Etki / kategori','Yorum','BIST farkı (puan)','Bildirim'],
      doc.kap_events.flatMap(event => event.symbols.map(row => [row.symbol,event.publishedAt ?? 'Bilinmiyor',event.firstSeenAt,
        row.impact + ' · ' + row.category,row.reason,value(row.relativeAfterAnnouncement?.excessPctPoints),
        '[KAP ' + event.id + '](' + event.url + ')']))),
    '', '## 7. Sonraki seans izleme planı', '',
    ...table(['Hisse','Tetik koşulu','Giriş seviyesi','Geçersizleşme','Hedef','Gerekçe'],
      doc.watch_plan.map(row => [row.symbol,row.trigger,value(row.entry),value(row.invalidation),value(row.target),row.reason])),
    '', '## 8. Bot geliştirme ve veri denetimi', '',
    ...table(['Gözlem','Kanıt','Test önerisi','Başarı ölçütü'], doc.development_findings.map(row =>
      [row.observation,JSON.stringify(row.evidence),row.test,row.criterion])),
    '', ...table(['Hipotez','Durum','Temel/gölge N','Net getiri farkı %','R farkı','Düşüş farkı','Sinyal farkı'],
      doc.shadow_experiments.hypotheses.map(row => [row.title,row.status === 'MEASURED' ? 'Ölçüldü' : 'Örneklem yetersiz',
        row.baseline.sample + '/' + row.shadow.sample,value(row.difference.netReturnPercent),value(row.difference.expectancyR),
        value(row.difference.maxDrawdownPercent),row.difference.signals])),
    '', doc.shadow_experiments.method + ' · Her yönde ' + doc.shadow_experiments.feeBpsEachSide + ' baz puan varsayımsal maliyet.', '',
    '### Seans akışı', '',
    ...table(['Saat (UTC)','Tür','Aktif aday','Yeni','Çıkan','Mali güncelleme','KAP güncelleme'],
      records.timeline.map(row => [row.publishedAt,row.kind,row.activeCount,row.entries.map(item => item.symbol).join(', '),
        row.exits.map(item => item.symbol).join(', '),row.financialUpdates?.length ?? 0,row.disclosureUpdates?.length ?? 0])),
    '',
    ...doc.notes.map(note => '- ' + note),
    '- JSON eki tüm tarama paketlerini, hisse değerlendirmelerini, 7/30/90 günlük ölçümleri ve kaynak durumunu içerir.',
  ]
  lines.push('', '## Giriş ve zaman denetimi', ...doc.execution_audit.map(a=>'- '+a.signal_id+' · Plan R/R '+(a.plannedRR?.toFixed(3)??'—')+' · Model R/R '+(a.modelRR?.toFixed(3)??'—')+' · Fark %'+(a.modelGapPercent?.toFixed(3)??'—')+' · Veri gecikmesi '+(a.dataDelaySeconds??'—')+' sn · Eşleşen işlem '+a.fills.length))
  if(doc.research){
    const r=doc.research,m=r.statistics.all
    lines.push('', '## Tahmin ve strateji takibi','Kapanan canlı tahmin '+m.closed+' · Ortalama net %'+(m.net?.toFixed(2)??'—')+' · Brier '+(m.brier?.toFixed(4)??'—'),
      'Geçmişten oluşturulan '+r.statistics.reconstructed+' kayıt başarı hesabının dışında. S20 yalnızca araştırma amaçlı.',
      'Açılış öncesi sıralama kaydı '+(r.rankObserved??'bulunamadı')+' · İleri getiri izlenen gözlem '+r.forward.length,
      ...r.predictions.map(x=>'- '+x.symbol+' · '+x.state.status+' · '+x.original.forecast.followSessions+' seans · Hedef olasılığı '+(x.original.forecast.plan?.point.target?.toFixed(3)??'—')+' · '+(x.original.analysis?.explanation??'Veri eksik')))
  }
  return lines.join('\n') + '\n'
}
