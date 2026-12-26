import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { usTechnicalStrategies, usTechnicalStrategyLabels, usUnsupportedStrategies } from '../../shared/us-market'
import type { UsScanReport, UsScanSettings, UsScanView, UsTechnicalStrategy } from '../../shared/us-market'
import { CandleChart } from '../components/Charts'
import { UsDisclosureList } from '../components/UsDisclosures'
import { Badge, Field, PageHeader, PanelHeading } from '../components/ui'
import { usMarketRequest } from '../data/us-market'

const labels: Record<UsTechnicalStrategy, string> = usTechnicalStrategyLabels
const time = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', dateStyle: 'short', timeStyle: 'short' })
const chartTime = new Intl.DateTimeFormat('tr-TR', { timeZone: 'America/New_York', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const usd = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'USD' })
const money = (value: number | null) => value === null ? '—' : usd.format(value)
const regimes = { ALIM_LEHİNE: 'Alım lehine', RİSKLİ: 'Riskli', NÖTR: 'Nötr', VERİ_EKSİK: 'Veri eksik' } as const
const episodes = { FIRST: 'İlk kurulum', CONTINUES: 'Kurulum sürüyor', REENTRY: 'Yeni teyit' } as const
const targetSources = { STRATEGY: 'Strateji hedefi', LEVEL: 'Destek veya direnç', RISK_MULTIPLE: '2× risk hedefi' } as const
const rangeStatus = { PENDING: 'Fiyat arşivi bekleniyor', READY: 'Hazır', INSUFFICIENT: 'Günlük mum kapsamı yetersiz',
  UNAVAILABLE: 'Günlük fiyat arşivine erişilemedi' } as const
const ratio = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 })
const percent = (value: number | null) => value === null ? '—' : '%' + ratio.format(value)

export function UsTechnicalScan() {
  const [view, setView] = useState<UsScanView>()
  const [settings, setSettings] = useState<UsScanSettings>()
  const [saved, setSaved] = useState<UsScanReport>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [chartSymbol, setChartSymbol] = useState('')
  const running = view?.running ?? false
  const ranking = view?.ranking
  const rankingRunning = ranking?.running ?? false
  const report = saved ?? view?.report
  const chartRows = report?.results.filter(row => row.decision?.plan && row.chart?.length) ?? []
  const chartRow = chartRows.find(row => row.symbol === chartSymbol) ?? chartRows[0]
  const changed = JSON.stringify(settings) !== JSON.stringify(view?.settings)

  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function read() {
      try {
        const result = await usMarketRequest<UsScanView>(undefined, undefined, 'scan')
        if (!active) return
        setView(result)
        setSettings(current => current ?? result.settings)
      } catch (error) {
        if (active) setMessage(error instanceof Error ? error.message : 'Tarama durumu okunamadı.')
      } finally {
        if (active) timer = setTimeout(() => void read(), running || rankingRunning ? 4000 : 15_000)
      }
    }
    void read()
    return () => { active = false; clearTimeout(timer) }
  }, [running, rankingRunning])

  async function run(action: 'scan' | 'scanSettings' | 'scanReport', id?: string) {
    setBusy(true)
    setMessage('')
    try {
      if (action === 'scanReport') setSaved(await usMarketRequest<UsScanReport>(action, { reportId: id }))
      else {
        const result = await usMarketRequest<UsScanView>(action, action === 'scanSettings' ? { settings } : undefined)
        setView(result)
        setSettings(result.settings)
        setSaved(undefined)
        if (action === 'scanSettings') setMessage('Teknik tarama ayarları kaydedildi.')
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Teknik tarama isteği tamamlanamadı.') }
    finally { setBusy(false) }
  }

  return <div className="page-stack">
    <PageHeader title="ABD Teknik Tarama" actions={<>
      <Link className="button secondary" to="/abd-temel-filtre">Temel filtre</Link>
      <Link className="button secondary" to="/abd-paper-risk">PAPER risk kontrolü</Link>
      <Link className="button secondary" to="/abd-bildirimler">Telegram</Link>
      <Link className="button secondary" to="/strateji-tekrar?piyasa=us">Strateji doğrulama</Link>
    </>} />
    <section className="panel">
      <PanelHeading title="Tarama ayarları" description="Normal seansın tamamlanmış 15 dakikalık mumları · Otomatik Top 100 ve korunan aktif takipler" />
      <div className="settings-body">
        {settings && <form onSubmit={event => { event.preventDefault(); void run('scanSettings') }}>
          <div className="settings-fields">
            <Field label="Fiyat akışı"><select value={settings.feed} disabled={busy || running}
              onChange={event => setSettings({ ...settings, feed: event.target.value === 'sip' ? 'sip' : 'iex' })}>
              <option value="iex">IEX</option><option value="sip">SIP · 15 dakika beklemeli</option>
            </select></Field>
            <Field label="Strateji işlem paketi (hisse)"><input type="number" min="1" max="24" required
              disabled={busy || running} value={settings.maxSymbols || ''} onChange={event => setSettings({ ...settings, maxSymbols: Number(event.target.value) })} /></Field>
          </div>
          <fieldset disabled={busy || running}><legend>Stratejiler</legend>
            {usTechnicalStrategies.map(strategy => <p key={strategy}><label>
              <input type="checkbox" checked={settings.strategies.includes(strategy)} disabled={usUnsupportedStrategies.some(id => id === strategy)} onChange={event => setSettings({
                ...settings, strategies: event.target.checked ? [...settings.strategies, strategy] : settings.strategies.filter(item => item !== strategy),
              })} /> {labels[strategy]}
            </label></p>)}
          </fieldset>
          <p><label><input type="checkbox" checked={settings.automatic} disabled={busy || running}
            onChange={event => setSettings({ ...settings, automatic: event.target.checked })} /> Normal seansta otomatik tarama</label></p>
          <div className="settings-connection-actions">
            <button type="submit" className="button secondary small" disabled={busy || running || !changed || !settings.strategies.length}>Ayarları kaydet</button>
            
          </div>
        </form>}
        <p role="status">{running ? 'Teknik tarama çalışıyor…' : message || view?.error}</p>
      </div>
    </section>
    <section className="panel">
      <PanelHeading title="Otomatik Top 100" description="Geniş evren teknik puanlaması · Açılış ve kapanış · Tek başına AL sinyali değildir." />
      <div className="settings-body">
        {rankingRunning && <p role="status">Geniş evren puanlanıyor: {ranking?.progress?.processed ?? 0}/{ranking?.progress?.total ?? '—'}</p>}
        {ranking?.error && <p role="alert">{ranking.error}</p>}
        {ranking?.latest ? <>
          <p>{ranking.latest.tradingDay} · {ranking.latest.phase === 'open' ? 'Açılış' : 'Kapanış'} · {ranking.latest.feed.toUpperCase()} · {time.format(new Date(ranking.latest.observedAt))}</p>
          <p>{ranking.latest.rankedCount}/{ranking.latest.eligible} puanlandı · {ranking.latest.unavailableCount} veri eksik · {ranking.latest.top.length} takip adayı</p>
          <details><summary>Teknik sıralama ve 52 haftalık seviyeler</summary>
            <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Teknik sıralama ve 52 haftalık seviyeler"><table className="fundamental-table">
              <thead><tr><th>Sıra</th><th>Hisse</th><th>Puan</th><th>Günlük / Açılış</th><th>52 hafta zirve / dip</th><th>Zirveden / dipten uzaklık</th><th>52 hafta puanı</th><th>MA50 / MA200</th></tr></thead>
              <tbody>{ranking.latest.top.map((row, index) => <tr key={row.symbol}>
                <td>{index + 1}</td><th scope="row">{row.symbol}</th><td>{row.score}/100</td>
                <td>{row.dailyScore ?? row.score} / {row.openingReturn === undefined ? '—' : percent(row.openingReturn * 100)}</td>
                <td>{money(row.high52)} / {money(row.low52)}</td>
                <td>{percent(row.distanceFromHigh52 === null ? null : row.distanceFromHigh52 * 100)} / {percent(row.distanceFromLow52 === null ? null : row.distanceFromLow52 * 100)}</td>
                <td>{row.range52Score}/15 · {row.range52State}</td><td>{row.above50 ? 'Üstünde' : 'Altında'} / {row.above200 ? 'Üstünde' : 'Altında'}</td>
              </tr>)}</tbody>
            </table></div>
          </details>
        </> : <p>İlk otomatik geniş evren puanlaması bekleniyor.</p>}
      </div>
    </section>
    <section className="panel">
      <PanelHeading title="Tarama arşivi" />
      <div className="settings-body">
        {Boolean(view?.archive.length) && <Field label="Tarama kaydı"><select disabled={busy} value={saved?.id ?? ''} onChange={event => {
          if (event.target.value) void run('scanReport', event.target.value)
          else setSaved(undefined)
        }}>
          <option value="">Son tarama</option>
          {view?.archive.map(row => <option key={row.id} value={row.id}>{time.format(new Date(row.at))}</option>)}
        </select></Field>}
        {report ? <>
          <p>{time.format(new Date(report.at))} · {report.settings.feed.toUpperCase()} · {report.results.length}/{report.eligible} aday · {report.policyVersion}</p>
          <p>Rapor yayımlanma zamanı: {report.publishedAt ? time.format(new Date(report.publishedAt)) : '—'}
            {' · '}{saved ? 'Arşiv kaydı — canlı sinyal değil' : 'Son tarama kaydı'}</p>
          {report.performance && <details>
            <summary>Tarama performansı · {ratio.format(report.performance.totalMs / 1000)} sn</summary>
            <p>Ön tarama havuzu {report.performance.previewCandidates} · Derin tarama {report.performance.deepCandidates}
              {' · Ön tarama ' + ratio.format(report.performance.previewMs / 1000) + ' sn'}
              {' · Derin tarama ' + ratio.format(report.performance.deepMs / 1000) + ' sn'}</p>
            <p>Mum veri paketleri {report.performance.intradayBatches} · Takvim çağrıları {report.performance.calendarCalls}
              {' · Alınan mum ' + report.performance.returnedBars}
              {' · Önbellek isabet / eksik ' + report.performance.cacheHits + ' / ' + report.performance.cacheMisses}</p>
            <p>Paket sayısı HTTP sayfalama dahil gerçek istek adedi değildir.
              {report.performance.previewFallback && ' · Ön tarama başarısız; normal aday sırası kullanıldı.'}</p>
          </details>}
          <p>SPY ve QQQ kısa vadeli rejim göstergesi · Son tamamlanmış mum {report.marketBarEnd ? time.format(new Date(report.marketBarEnd)) : '—'}</p>
          {report.benchmarks?.map(item => <p key={item.symbol}>{item.symbol} · 50/200 EMA {money(item.fast)} / {money(item.slow)}
            {' · EMA eğimi ' + money(item.slope) + ' · ATR ' + (item.volatilityPercent === null ? '—' : '%' + ratio.format(item.volatilityPercent))
              + ' · Ortalama işlem tutarı ' + money(item.averageDollarVolume)}</p>)}
          {report.marketPulse && <details>
            <summary>Sektör ETF katılımı · {report.marketPulse.total - report.marketPulse.missing}/{report.marketPulse.total} gözlem</summary>
            <p>{report.marketPulse.rising} yükselen · {report.marketPulse.falling} düşen · {report.marketPulse.flat} yatay
              {' · '}IWM açılıştan {percent(report.marketPulse.smallCapsPercent)}</p>
            {report.sectorParticipation && <p>ETF katılım göstergesi (gölge mod) · Kapsam %{ratio.format(report.sectorParticipation.coverage * 100)}
              {' · Net katılım ' + percent(report.sectorParticipation.netBreadthPercent)}
              {' · ' + ({ INSUFFICIENT: 'Yetersiz veri', POSITIVE: 'Pozitif', NEGATIVE: 'Negatif', MIXED: 'Karışık' }[report.sectorParticipation.state])}
              {' · Karar puanına dahil değil'}</p>}
            <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Sektör ETF katılımı"><table className="fundamental-table">
              <thead><tr><th scope="col">ETF</th><th scope="col">Açılıştan değişim</th>
                <th scope="col">Hacim</th><th scope="col">Yaklaşık işlem tutarı</th></tr></thead>
              <tbody>{report.marketPulse.sectors.map(item => <tr key={item.symbol}>
                <th scope="row">{item.symbol}</th><td>{percent(item.changePercent)}</td>
                <td>{item.volume === null ? '—' : ratio.format(item.volume)}</td><td>{money(item.dollarVolume)}</td>
              </tr>)}</tbody>
            </table></div>
          </details>}
          {report.decisionVersion && <>
            <h3>Hisse kararları</h3>
            <p>{report.decisionVersion} · 15 dakika · {report.settings.feed === 'sip' ? '15 dakika gecikmeli SIP' : 'IEX'}</p>
            <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Hisse kararları"><table className="fundamental-table">
              <thead><tr><th scope="col">Sembol</th><th scope="col">Karar ve puan</th><th scope="col">Puan bileşenleri</th>
                <th scope="col">USD işlem planı</th><th scope="col">Ana gerekçe</th></tr></thead>
              <tbody>{report.results.map(row => {
                const decision = row.decision
                if (!decision) return null
                const { plan, episode, breakdown } = decision
                return <tr key={row.symbol}>
                  <th scope="row">{row.symbol}<span>{row.exchange}</span></th>
                  <td><Badge tone={decision.direction === 'AL' ? 'teal' : 'muted'}>{decision.direction}</Badge>
                    <span>Teknik {decision.score ?? '—'}/85{decision.threshold !== null ? ' · eşik ' + decision.threshold : ''}</span>
                    {decision.combinedPreview && <span>Birleşik {decision.combinedPreview.score}/100 · Gölge mod (emir kararına dahil değil)</span>}
                    {episode && <span>{episodes[episode.state]} · {time.format(new Date(episode.since))}</span>}</td>
                  <td>Kurulum {breakdown.setup} · Seviyeler {breakdown.levels} · Piyasa {breakdown.market} · Hacim {breakdown.liquidity}
                    <span>İstatistik 0 · Onay bekliyor</span><span>Temel filtre geçti · Temel puan {decision.fundamentalScore ?? '—'}</span>
                    {decision.fundamentals?.latestFiling && <span>SEC finansal kaydı {decision.fundamentals.latestFiling}</span>}
                    {decision.disclosures && <details>
                      <summary>{decision.disclosures.filings.some(item => item.important) ? 'Önemli SEC bildirimi' : 'Tarama anındaki SEC bildirimleri'}</summary>
                      {decision.disclosures.observedAt && <p>SEC sorgusu {time.format(new Date(decision.disclosures.observedAt))}
                        {decision.disclosures.status === 'STALE' && ' · Arşiv gözlemi'}</p>}
                      <UsDisclosureList view={decision.disclosures} compact />
                    </details>}</td>
                  <td>{plan ? <>
                    {money(plan.entry)} giriş · {money(plan.stop)} zarar kes · {money(plan.target)} kâr al
                    <span>Kâr/risk {ratio.format(plan.rewardRisk)} · {targetSources[plan.targetSource]}</span>
                    <span>{labels[plan.strategy]} · {plan.version}</span>
                  </> : '—'}
                    {row.range52 ? <span>52 hafta {money(row.range52.high)} / {money(row.range52.low)}</span> :
                      row.rangeArchive?.status === 'READY' ? <span>52 hafta {money(row.rangeArchive.high)} / {money(row.rangeArchive.low)}
                        {row.rangeArchive.observedAt && ' · Arşiv gözlemi ' + time.format(new Date(row.rangeArchive.observedAt))}</span> :
                        row.rangeArchive && <span>52 hafta · {rangeStatus[row.rangeArchive.status]}</span>}</td>
                  <td>{decision.reason}<span>{regimes[row.regime]} · Hacim {decision.volumeRatio === null ? '—' : ratio.format(decision.volumeRatio) + '×'}</span>
                    {decision.marketContextPreview && <span>Piyasa bağlamı (gölge mod) {decision.marketContextPreview.score ?? '—'}/±100 · {({ RISK_ON: 'Alım lehine', RISK_OFF: 'Riskli', MIXED: 'Karışık', INSUFFICIENT: 'Yetersiz veri' })[decision.marketContextPreview.state]}</span>}
                    {row.sectorContext && <span>Sektör göstergesi {row.sectorContext.proxy} {percent(row.sectorContext.changePercent)}
                      {row.sectorContext.relativePoints !== null && ' · Hisse farkı ' + ratio.format(row.sectorContext.relativePoints) + ' yüzde puan'}</span>}</td>
                </tr>
              })}</tbody>
            </table></div>
            {chartRow && <>
              <Field label="İşlem planı grafiği"><select value={chartRow.symbol} onChange={event => setChartSymbol(event.target.value)}>
                {chartRows.map(row => <option key={row.symbol} value={row.symbol}>{row.symbol}</option>)}
              </select></Field>
              <UsDecisionChart key={chartRow.symbol} row={chartRow} />
            </>}
            <h3>Strateji tetikleri</h3>
          </>}
          <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Strateji tetikleri"><table className="fundamental-table">
            <thead><tr><th scope="col">Sembol</th><th scope="col">Strateji ve sürüm</th><th scope="col">Tetik ve puan</th>
              <th scope="col">Destek / direnç</th><th scope="col">Giriş / zarar kes / kâr al referansı</th><th scope="col">Rejim ve gerekçe</th></tr></thead>
            <tbody>{report.results.flatMap(row => row.signals.map(signal => <tr key={row.symbol + '/' + signal.strategy}>
              <td>{row.symbol}<span>{row.exchange}</span></td>
              <td>{labels[signal.strategy]}<span>{signal.version}</span></td>
              <td><Badge tone={signal.direction === 'AL' ? 'teal' : 'muted'}>{signal.direction}</Badge><span>{signal.score ?? '—'}</span></td>
              <td>{money(row.support)} / {money(row.resistance)}</td>
              <td>{money(signal.entry)} / {money(signal.stop)} / {money(signal.target)}</td>
              <td>{regimes[row.regime]}<span>{row.reason ?? signal.reason}</span></td>
            </tr>))}</tbody>
          </table></div>
        </> : <p>İlk teknik tarama bekleniyor.</p>}
      </div>
    </section>
  </div>
}

function UsDecisionChart({ row }: { row: UsScanReport['results'][number] }) {
  const plan = row.decision?.plan
  const chart = row.chart
  if (!plan || !chart?.length) return null
  const annual = row.range52 ?? row.rangeArchive
  const levels = [
    { label: 'Destek', value: row.support }, { label: 'Direnç', value: row.resistance },
    { label: 'Giriş', value: plan.entry }, { label: 'Zarar kes', value: plan.stop }, { label: 'Kâr al', value: plan.target },
    { label: labels[plan.strategy], value: plan.indicatorLevel },
    { label: '52 hafta tepe', value: annual?.high }, { label: '52 hafta dip', value: annual?.low },
  ].filter((item): item is { label: string; value: number } => typeof item.value === 'number')
  return <CandleChart candles={chart} indicators={[]} price={chart[chart.length - 1].close}
    label={row.symbol + ' · 15 dakikalık USD işlem planı'} levels={levels} formatTime={value => chartTime.format(new Date(value))} />
}
