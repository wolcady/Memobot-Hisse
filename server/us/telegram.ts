import type { DatabaseSync } from 'node:sqlite'
import { usDecisionSignals } from '../../shared/us-market.ts'
import type {
  UsDailyBar, UsExchange, UsNoticePreferences, UsNoticeView, UsOptionRecommendation, UsPaperOrder, UsPriceHistory, UsScanReport, UsStockFeed, UsTechnicalSignal,
} from '../../shared/us-market.ts'
import type { MonitorTelegram } from '../monitor/telegram.ts'
import { renderPicture } from '../research/picture.ts'

export const usNoticeSchema = [
  'CREATE TABLE IF NOT EXISTS us_notice_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS us_notice_outbox (id TEXT PRIMARY KEY, kind TEXT NOT NULL, target TEXT NOT NULL, label TEXT NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL, due INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, detail TEXT NOT NULL, value TEXT NOT NULL)',
  'CREATE INDEX IF NOT EXISTS us_notice_due ON us_notice_outbox(state, due)',
].join('; ')

type ScanRow = UsScanReport['results'][number]
type Payload = {
  symbol: string
  exchange: UsExchange
  feed: UsStockFeed
  at: string
  chart?: UsDailyBar[]
  entry: number | null
  stop: number | null
  target: number | null
  support: number | null
  resistance: number | null
  indicator?: number
  indicatorLabel?: string
  premium?: UsOptionRecommendation['history']
  range52?: { high: number | null; low: number | null }
  lines: string[]
}

const fmt = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 3 })
const time = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', dateStyle: 'short', timeStyle: 'short' })
const chartTime = new Intl.DateTimeFormat('tr-TR', { timeZone: 'America/New_York', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const price = (value: number | null) => value === null || !Number.isFinite(value) ? '—' : fmt.format(value)
const defaultPreferences: UsNoticePreferences = { signals: false, paper: false, options: false }

function statistics(orders: readonly UsPaperOrder[], signal?: UsTechnicalSignal) {
  const closed = orders.filter(order => order.state === 'CLOSED' && order.realizedGrossUsd !== null && Number.isFinite(order.realizedGrossUsd) &&
    (!signal || (order.plan.strategy === signal.strategy && order.plan.strategyVersion === signal.version)))
  const count = closed.length
  if (count < 3) return 'PAPER kapanış istatistiği · n=' + count + ' · örnek yetersiz'
  const wins = closed.filter(order => (order.realizedGrossUsd ?? 0) > 0).length
  const unit = closed.map(order => order.entryAvg && order.filledQty ? (order.realizedGrossUsd ?? 0) /
    (order.entryAvg * order.filledQty) * 100 : null).filter((value): value is number => value !== null)
  const gross = unit.length ? fmt.format(unit.reduce((a, b) => a + b, 0) / unit.length) + '%' : '—'
  return 'PAPER kapanış · n=' + count + ' · başarı ' + fmt.format(wins / count * 100) + '% · ort. brüt ' + gross
}

function details(row: ScanRow, report: UsScanReport) {
  const range52 = row.range52 ?? (row.rangeArchive?.status === 'READY' ? row.rangeArchive : undefined)
  return {
    symbol: row.symbol, exchange: row.exchange, feed: report.settings.feed, at: row.barEnd ?? report.at,
    support: row.support, resistance: row.resistance, chart: row.chart, range52,
  }
}

export function startUsNotices(database: () => DatabaseSync, telegram?: MonitorTelegram) {
  function config(): UsNoticePreferences {
    const row = database().prepare("SELECT value FROM us_notice_settings WHERE key = 'preferences'").get()
    return row ? { ...defaultPreferences, ...JSON.parse(String(row.value)) } : { ...defaultPreferences }
  }
  function setting(key: string, value: object) {
    database().prepare('INSERT INTO us_notice_settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
      .run(key, JSON.stringify(value))
  }
  function save(value: unknown) {
    const parsed = value as Partial<UsNoticePreferences> | null
    if (!parsed || typeof parsed.signals !== 'boolean' || typeof parsed.paper !== 'boolean' || typeof parsed.options !== 'boolean') return false
    setting('preferences', { signals: parsed.signals, paper: parsed.paper, options: parsed.options })
    return true
  }
  function view(): UsNoticeView {
    const labels: Record<string, string> = { pending: 'Bekliyor', sending: 'Gönderiliyor', sent: 'Gönderildi',
      failed: 'Başarısız', uncertain: 'Teslim belirsiz', skipped: 'Atlandı' }
    return {
      preferences: config(), configured: Boolean(telegram?.target()),
      records: database().prepare('SELECT id, label, state, detail, at FROM us_notice_outbox ORDER BY at DESC, rowid DESC LIMIT 30').all()
        .map(row => ({ id: String(row.id), label: String(row.label), state: labels[String(row.state)] ?? String(row.state),
          detail: String(row.detail), at: new Date(Number(row.at)).toISOString() })),
    }
  }
  function enqueue(id: string, kind: keyof UsNoticePreferences, label: string, payload: Payload) {
    const target = telegram?.target()
    if (!target) return
    const now = Date.now()
    database().prepare("INSERT OR IGNORE INTO us_notice_outbox(id, kind, target, label, state, at, due, detail, value) VALUES (?, ?, ?, ?, 'pending', ?, ?, '', ?)")
      .run(id, kind, target, label, now, now, JSON.stringify(payload))
  }

  function signals(report: UsScanReport, orders: readonly UsPaperOrder[]) {
    if (!config().signals || !telegram?.target()) return
    const db = database()
    db.exec('BEGIN IMMEDIATE')
    try {
      for (const row of report.results) {
        if (!row.barEnd || row.barEnd !== report.marketBarEnd || row.reason) continue
        const prefix = 'signal/' + row.symbol + '/' + row.exchange + '/' + report.settings.feed + '/' + report.policyVersion + '/'
        const recent = row.decision?.disclosures?.filings.find(filing => filing.important &&
          Date.parse(filing.filed) >= Date.parse(row.barEnd!) - 7 * 86_400_000)
        for (const signal of usDecisionSignals(row)) {
          if (signal.direction === 'BEKLE') continue
          if (row.decision && !row.decision.episode) continue
          if (![signal.entry, signal.stop, signal.target].every(value => typeof value === 'number' && Number.isFinite(value) && value > 0)) continue
          const key = prefix + (row.decision ? 'decision' : signal.strategy)
          const episode = row.decision?.episode?.id ?? [signal.direction, signal.strategy, signal.version].join('/')
          const level = (value: number | null) => value === null ? '' : value.toFixed(value >= 1 ? 2 : 4)
          const plan = [episode, signal.strategy, signal.version, level(signal.entry), level(signal.stop), level(signal.target)].join('/')
          const previous = db.prepare('SELECT value FROM us_notice_settings WHERE key = ?').get(key)
          const prior = previous ? JSON.parse(String(previous.value)) as { plan: string; episode?: string; barEnd?: string } : undefined
          if (prior?.barEnd && prior.barEnd >= row.barEnd) continue
          if (prior?.plan === plan) {
            setting(key, { ...prior, barEnd: row.barEnd })
            continue
          }
          // Existing episode-only records are migrated without replaying an old notification.
          if (prior?.plan === episode && !prior.episode) {
            setting(key, { plan, episode, barEnd: row.barEnd })
            continue
          }
          const changed = prior?.episode === episode
          setting(key, { plan, episode, barEnd: row.barEnd })
          const label = row.symbol + (row.decision ? ' · Karar V2 ' : ' · Teknik ') + signal.direction +
            (changed ? ' · İşlem planı güncellendi' : '')
          enqueue(key + '/' + row.barEnd + '/' + plan, 'signals', label, {
            ...details(row, report), entry: signal.entry, stop: signal.stop, target: signal.target, indicator: signal.indicatorLevel,
            lines: [label, signal.strategy + ' · ' + signal.version + ' · puan ' + price(signal.score),
              '15 dk mum · ' + row.regime.replaceAll('_', ' '), statistics(orders, signal),
              'Veri zamanı: ' + time.format(new Date(row.barEnd)),
              'Yayım gecikmesi: ' + (Number.isFinite(Date.parse(report.publishedAt ?? report.at) - Date.parse(row.barEnd)) ? Math.max(0, Math.round((Date.parse(report.publishedAt ?? report.at) - Date.parse(row.barEnd)) / 1000)) + ' sn' : '—'),
              ...(row.sectorContext?.changePercent != null ? [
                'Sektör göstergesi ' + row.sectorContext.proxy + ' · %' + price(row.sectorContext.changePercent),
              ] : []), ...(recent ? ['SEC ' + recent.form + ' · ' + recent.headline + ' · ' + recent.filed] : []),
              signal.reason.slice(0, 140)],
          })
        }
      }
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  function paper(order: UsPaperOrder, report: UsScanReport, orders: readonly UsPaperOrder[]) {
    if (!config().paper) return
    const row = report.results.find(result => result.symbol === order.symbol)
    if (!row) return
    const signal = usDecisionSignals(row).find(value => value.strategy === order.plan.strategy)
    const events = [
      { qty: order.filledQty, at: order.fillObservedAt, name: 'PAPER giriş dolumu', value: order.entryAvg },
      { qty: order.exitQty, at: order.exitObservedAt, name: 'PAPER çıkış dolumu', value: order.exitAvg },
    ]
    for (const event of events) {
      if (!event.at || !Number.isFinite(Date.parse(event.at)) || !event.qty || Date.parse(event.at) > Date.now() || Date.now() - Date.parse(event.at) > 60 * 60_000) continue
      const label = order.symbol + ' · ' + event.name
      enqueue(order.id + '/' + event.name + '/' + event.qty, 'paper', label, {
        ...details(row, report), at: event.at, entry: order.plan.limit, stop: order.plan.stop, target: order.plan.target,
        indicator: signal?.indicatorLevel,
        lines: [label, (order.plan.strategy ?? 'Strateji') + ' · ' + (order.plan.strategyVersion ?? '—'),
          'Gerçekleşen ' + event.qty + ' pay · Ortalama ' + price(event.value) + ' USD',
          ...(order.realizedGrossUsd === null ? [] : ['Brüt gerçekleşen sonuç ' + price(order.realizedGrossUsd) + ' USD']),
          statistics(orders, signal), order.detail.slice(0, 140)],
      })
    }
  }
  function option(record: UsOptionRecommendation) {
    if (!config().options || (record.status === 'EXPIRED_UNMEASURED') ||
      Date.now() - Date.parse(record.closedAt ?? record.at) > 30 * 60_000) return
    const phase = record.status === 'OPEN' ? 'Sanal öneri' : record.status === 'TARGET' ? 'Sanal kâr al' :
      record.status === 'STOP' ? (record.exitPlan?.reason==='TRAILING_STOP'?'Sanal trailing stop':record.exitPlan?.reason==='BREAK_EVEN'?'Sanal break-even':'Sanal zarar kes') :
      record.status==='TIME_EXIT'?'Sanal süre çıkışı':record.status==='EXPIRY_EXIT'?'Sanal vade öncesi çıkış':'Dayanak geçersizleşti'
    const label = record.symbol + ' · ' + record.contract.side + ' · ' + phase
    enqueue(record.id + '/' + record.status, 'options', label, {
      symbol: record.symbol, exchange: record.exchange, feed: record.stockFeed, at: record.closedAt ?? record.at,
      chart: record.chart, entry: null, stop: null, target: null, support: record.support, resistance: record.resistance,
      indicator: record.invalidation, indicatorLabel: 'Dayanak bozulma', premium: record.history,
      range52: { high: record.high52, low: record.low52 },
      lines: [
        label, record.contract.expiration + ' · Kullanım ' + price(record.contract.strike) + ' USD · ' + record.strategy + ' ' + record.strategyVersion,
        'Prim giriş / stop / hedef ' + [record.entry, record.exitPlan?.activeStop??record.stop, record.target].map(price).join(' / ') + ' USD',
        'Opsiyon akışı ' + (record.optionFeed === 'opra' ? 'OPRA' : 'Gösterge') + ' · Spread ' + price(record.spreadPercent) + '%',
        record.observedWinPercent === null ? 'Sanal ölçüm · n=' + record.cohortSample + ' · örnek yetersiz' :
          'Sanal ölçüm · n=' + record.cohortSample + ' · başarı ' + price(record.observedWinPercent) + '% · ort. ' + price(record.observedMeanReturn) + '%',
        ...(record.returnPercent === null ? [] : ['Sanal gerçekleşen sonuç ' + price(record.returnPercent) + '%']),
        record.reason.slice(0, 140),
      ],
    })
  }

  async function send(history: (payload: Payload) => Promise<UsPriceHistory>, signal: AbortSignal) {
    const endpoint = telegram?.target()
    if (!endpoint || !telegram?.notify) return
    const db = database()
    const now = Date.now()
    db.prepare("UPDATE us_notice_outbox SET state='uncertain', detail='Kesintiden sonra teslim doğrulanamadı.' WHERE state='sending' AND due < ?").run(now - 150_000)
    const row = db.prepare("SELECT * FROM us_notice_outbox WHERE state='pending' AND due<=? ORDER BY due, rowid LIMIT 1").get(now)
    if (!row) return
    const id = String(row.id)
    const mark = (state: string, detail: string, due = Date.now()) => db.prepare('UPDATE us_notice_outbox SET state=?, detail=?, due=? WHERE id=?')
      .run(state, detail, due, id)
    if (!db.prepare("UPDATE us_notice_outbox SET state='sending', attempts=attempts+1, due=? WHERE id=? AND state='pending'").run(now, id).changes) return
    if (endpoint !== row.target || !config()[String(row.kind) as keyof UsNoticePreferences] || now - Number(row.at) > 60 * 60_000) {
      mark('skipped', 'Bildirim hedefi, tercih veya gönderim süresi değişti.')
      return
    }
    const payload = JSON.parse(String(row.value)) as Payload
    const annual = payload.range52 ? null : await history(payload).catch(() => null)
    const high = payload.range52?.high ?? annual?.high52 ?? null
    const low = payload.range52?.low ?? annual?.low52 ?? null
    const levels = [
      '52 hafta tepe / dip ' + price(high) + ' / ' + price(low) + ' USD',
      'Destek / direnç ' + price(payload.support) + ' / ' + price(payload.resistance) + ' USD',
      ...(row.kind === 'options' ? ['Dayanak bozulma ' + price(payload.indicator ?? null) + ' USD'] :
        ['Giriş / stop / kâr al ' + [payload.entry, payload.stop, payload.target].map(price).join(' / ') + ' USD']),
      payload.feed.toUpperCase() + ' · ' + time.format(new Date(payload.at)),
    ]
    const bars = payload.chart ?? annual?.bars.slice(-60) ?? []
    let picture: Buffer | undefined
    if (bars.length) {
      const marks = [
        { label: '52H tepe', value: high, color: '#71baff' }, { label: '52H dip', value: low, color: '#71baff' },
        { label: 'Destek', value: payload.support, color: '#43dbb2' }, { label: 'Direnç', value: payload.resistance, color: '#ff7584' },
        { label: payload.indicatorLabel ?? 'Strateji', value: payload.indicator, color: '#f0c166' },
      ].filter(item => typeof item.value === 'number')
      picture = await renderPicture(JSON.stringify({
        symbol: payload.symbol, subtitle: payload.lines[0] + ' · USD',
        bars: bars.map(bar => ({ ...bar, date: chartTime.format(new Date(bar.at)) })),
        entry: payload.entry, stop: payload.stop, target: payload.target,
        marks, notes: [...payload.lines.slice(1), ...levels], premium: payload.premium?.slice(-60),
        premiumStart: payload.premium?.length ? chartTime.format(new Date(payload.premium.slice(-60)[0].at)) : '',
        premiumEnd: payload.premium?.length ? chartTime.format(new Date(payload.premium.at(-1)!.at)) : '',
      })).catch(() => undefined)
    }
    if (signal.aborted || telegram.target() !== endpoint || !config()[String(row.kind) as keyof UsNoticePreferences]) {
      mark('skipped', 'Gönderimden önce bağlantı, tercih veya çalışma durumu değişti.')
      return
    }
    let result: Awaited<ReturnType<NonNullable<MonitorTelegram['notify']>>>
    try {
      result = await telegram.notify([...payload.lines, ...levels, picture ? '' : 'Grafik verisi kullanılamadı.'].filter(Boolean).join('\n'), signal, picture)
    } catch {
      mark('uncertain', 'Telegram teslimi doğrulanamadı; tekrar gönderilmeyecek.')
      return
    }
    if (result === 'sent') mark('sent', '')
    else if (result.uncertain) mark('uncertain', result.reason ?? 'Telegram teslimi doğrulanamadı.')
    else if (result.permanent || Number(row.attempts) >= 4) mark('failed', result.reason ?? 'Telegram isteği tamamlanamadı.')
    else mark('pending', result.reason ?? 'Telegram yeniden denenecek.', Date.now() + Math.max(60_000, result.retryAfterMs))
  }
  return { save, view, signals, paper, option, send }
}
