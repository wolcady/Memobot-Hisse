import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { usExchanges } from '../../shared/us-market'
import type { UsExchange, UsFundamental, UsMarketView, UsPaperPortfolio, UsPriceHistory, UsStockFeed } from '../../shared/us-market'
import { CandleChart } from '../components/Charts'
import { UsFundamentalResearch } from '../components/UsFundamentalResearch'
import { UsDisclosures } from '../components/UsDisclosures'
import { Badge, PageHeader, PanelHeading } from '../components/ui'
import { usMarketRequest } from '../data/us-market'

const time = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', dateStyle: 'short', timeStyle: 'short' })
const currency = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'USD' })
const money = (value: number | null) => value === null ? '—' : currency.format(value)
const percent = new Intl.NumberFormat('tr-TR', { style: 'percent', maximumFractionDigits: 2 })
const pageSize = 40

export function UsMarket() {
  const [state, setState] = useState<UsMarketView>()
  const [portfolio, setPortfolio] = useState<UsPaperPortfolio>()
  const account = portfolio?.account
  const [fundamental, setFundamental] = useState<UsFundamental>()
  const [history, setHistory] = useState<UsPriceHistory>()
  const [feed, setFeed] = useState<UsStockFeed>('iex')
  const [selection, setSelection] = useState<UsExchange[]>([])
  const [params] = useSearchParams()
  const selectedSymbol = params.get('symbol') ?? ''
  const [query, setQuery] = useState(selectedSymbol)
  const [page, setPage] = useState(0)
  useEffect(()=>{setQuery(selectedSymbol);setPage(0)},[selectedSymbol])
  const [busy, setBusy] = useState(true)
  const [message, setMessage] = useState('')
  const batch = state?.fundamentals.batch
  const batchActive = batch?.state === 'running' || batch?.state === 'stopping'

  useEffect(() => {
    let active = true
    void usMarketRequest<UsMarketView>().then(result => {
      if (!active) return
      setState(result)
      setSelection(result.exchanges)
    }).catch((error: Error) => { if (active) setMessage(error.message) })
      .finally(() => { if (active) setBusy(false) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!batchActive) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      try {
        const fundamentals = await usMarketRequest<UsMarketView['fundamentals']>(undefined, undefined, 'progress')
        if (!active) return
        setState(current => current ? { ...current, fundamentals } : current)
        if (fundamentals.batch?.state !== 'running' && fundamentals.batch?.state !== 'stopping') return
      } catch { /* Retry the progress query without restarting the batch. */ }
      if (active) timer = setTimeout(() => void poll(), 5000)
    }
    timer = setTimeout(() => void poll(), 5000)
    return () => { active = false; clearTimeout(timer) }
  }, [batchActive])

  async function run(action: 'exchanges' | 'refresh' | 'account' | 'fundamental' | 'history' | 'fundamentalBatch' | 'refreshFundamentals' | 'stopFundamentalBatch' | 'fundamentalAutoUpdates', symbol?: string) {
    setBusy(true)
    setMessage('')
    try {
      if (action === 'account') {
        setPortfolio(undefined)
        setPortfolio(await usMarketRequest<UsPaperPortfolio>('account'))
      } else if (action === 'fundamental') {
        setFundamental(undefined)
        setFundamental(await usMarketRequest<UsFundamental>('fundamental', { symbol }))
      } else if (action === 'history') {
        setHistory(undefined)
        setHistory(await usMarketRequest<UsPriceHistory>('history', { symbol, feed }))
      } else {
        const result = await usMarketRequest<UsMarketView>(action, {
          exchanges: selection, enabled: action === 'fundamentalAutoUpdates' ? !state?.fundamentals.autoUpdates : undefined,
        })
        setState(result)
        if (action === 'exchanges') setSelection(result.exchanges)
        setPage(0)
        if (action === 'exchanges') setMessage('Borsa seçimi kaydedildi.')
        if (action === 'refresh') setMessage('Varlık listesi güncellendi.')
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : 'İşlem tamamlanamadı.') }
    finally { setBusy(false) }
  }

  const search = query.trim().toUpperCase()
  const assets = state?.assets.filter(asset => asset.symbol.includes(search) || asset.name.toUpperCase().includes(search)) ?? []
  const changed = selection.some(exchange => !state?.exchanges.includes(exchange)) || selection.length !== state?.exchanges.length
  return <div className="page-stack">
    <PageHeader title="ABD Piyasası" actions={<>
      <Link className="button secondary" to="/abd-teknik-tarama">Teknik tarama</Link>
      <Link className="button secondary" to="/ayarlar">Bağlantı ayarları</Link>
    </>} />
    <p aria-live="polite" role="status">{busy ? 'İşlem sürüyor…' : message}</p>
    <div className="two-col settings-grid">
      <section className="panel">
        <PanelHeading title="Borsa seçimi" />
        <div className="settings-body">
          {usExchanges.map(exchange => <p key={exchange}><label>
            <input type="checkbox" checked={selection.includes(exchange)} disabled={!state || busy}
              onChange={event => setSelection(event.target.checked ? [...selection, exchange] : selection.filter(item => item !== exchange))} />
            {' '}{exchange === 'NASDAQ' ? 'Nasdaq' : exchange}{state?.exchangeCounts ? ' · ' + state.exchangeCounts[exchange] + ' varlık' : ''}
          </label></p>)}
          <button type="button" className="button secondary small" disabled={busy || !selection.length || !changed}
            onClick={() => void run('exchanges')}>Borsa seçimini kaydet</button>
        </div>
      </section>
      <section className="panel">
        <PanelHeading title="Alpaca PAPER" actions={<>
          <Link className="button secondary small" to="/abd-paper-risk">Risk limitleri</Link>
          <Badge tone="muted">LIVE kilitli</Badge>
        </>} />
        <div className="settings-body">
          <p>{state?.paperConfigured ? 'PAPER anahtarları kayıtlı.' : 'PAPER anahtarlarını Ayarlar → Bağlantılar bölümünde ekle.'}</p>
          <button type="button" className="button secondary small" disabled={busy || !state?.paperConfigured}
            onClick={() => void run('account')}>Hesap ve seansı kontrol et</button>
          {account && <dl>
            <dt>Hesap</dt><dd>{account.accountStatus}{account.blocked ? ' · işlemlere kapalı' : ''}</dd>
            <dt>Nakit / alım gücü</dt><dd>{money(account.cashUsd)} / {money(account.buyingPowerUsd)}</dd>
            <dt>Normal seans</dt><dd>{account.session.open ? 'Açık · kapanış ' + time.format(new Date(account.session.nextClose)) :
              'Kapalı · açılış ' + time.format(new Date(account.session.nextOpen))}</dd>
          </dl>}
        </div>
      </section>
    </div>
    {portfolio && <section className="panel">
      <PanelHeading title="PAPER pozisyonları ve açık emirler" />
      <div className="settings-body">
        <h3>Pozisyonlar</h3>
        {portfolio.positions.length ? <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Pozisyonlar"><table className="fundamental-table">
          <thead><tr><th scope="col">Sembol</th><th scope="col">Yön</th><th scope="col">Miktar</th><th scope="col">Değer</th><th scope="col">Açık kâr / zarar</th></tr></thead>
          <tbody>{portfolio.positions.map(row => <tr key={row.symbol}><td>{row.symbol}</td><td>{row.side === 'long' ? 'Uzun' : row.side === 'short' ? 'Kısa' : row.side}</td>
            <td>{row.quantity ?? '—'}</td><td>{money(row.marketValueUsd)}</td><td>{money(row.unrealizedUsd)}</td></tr>)}</tbody>
        </table></div> : <p>Açık PAPER hisse pozisyonu yok.</p>}
        <h3>Açık emirler</h3>
        {portfolio.orders.length ? <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Açık emirler"><table className="fundamental-table">
          <thead><tr><th scope="col">Sembol</th><th scope="col">Yön</th><th scope="col">Durum</th><th scope="col">Miktar</th><th scope="col">Dolan miktar</th></tr></thead>
          <tbody>{portfolio.orders.map(row => <tr key={row.id}><td>{row.symbol}</td><td>{row.side === 'buy' ? 'Alış' : row.side === 'sell' ? 'Satış' : row.side}</td>
            <td>{row.status}</td><td>{row.quantity ?? '—'}</td><td>{row.filledQuantity ?? '—'}</td></tr>)}</tbody>
        </table></div> : <p>Açık PAPER hisse emri yok.</p>}
        {portfolio.orderLimitReached && <p>Alpaca en çok 500 açık emir döndürdü. Liste eksik olabilir.</p>}
      </div>
    </section>}
    <section className="panel">
      <PanelHeading title="SEC finansal arşivi" actions={<Link className="button secondary small" to="/abd-temel-filtre">Temel filtre</Link>} />
      <div className="settings-body">
        <p>Seçili evrende kayıtlı finansal: {state?.fundamentals.stored ?? 0} / {state?.assets.length ?? 0}</p>
        <button type="button" className="button secondary small" disabled={busy || batchActive || !state?.secConfigured || !state.assets.length}
          onClick={() => void run('fundamentalBatch')}>Eksik finansalları indir</button>
        {' '}<button type="button" className="button secondary small" disabled={busy || batchActive || !state?.secConfigured || !state.fundamentals.stored}
          onClick={() => void run('refreshFundamentals')}>Yeni bildirimleri kontrol et</button>
        {batchActive && <button type="button" className="button secondary small" disabled={busy || batch.state !== 'running'}
          onClick={() => void run('stopFundamentalBatch')}>Yüklemeyi durdur</button>}
        {batch && <p role="status">{batch.processed} / {batch.total} sorgu · {batch.stored} kayıt · {batch.unavailable} sonuçsuz
          {batch.state === 'stopping' ? ' · Duruyor' : batch.state === 'stopped' ? ' · Durduruldu' :
            batch.state === 'completed' ? ' · Tamamlandı' : ' · Çalışıyor'}{batch.message ? ' · ' + batch.message : ''}</p>}
        <p><label><input type="checkbox" checked={state?.fundamentals.autoUpdates ?? false}
          disabled={busy || !state?.secConfigured} onChange={() => void run('fundamentalAutoUpdates')} />
          {' '}Her işlem günü seans açılışında yeni SEC bildirimlerini otomatik kontrol et</label></p>
      </div>
    </section>
    <section className="panel">
      <PanelHeading title="Alpaca varlık listesi" description={state?.refreshedAt ? 'Güncellendi · ' + time.format(new Date(state.refreshedAt)) : undefined}
        actions={<button type="button" className="button secondary small" disabled={busy || !state?.paperConfigured}
          onClick={() => void run('refresh')}>Varlık listesini güncelle</button>} />
      <div className="settings-body">
        <label>Sembol veya şirket <input type="search" value={query} onChange={event => { setQuery(event.target.value); setPage(0) }} /></label>
        <label> Fiyat akışı <select value={feed} disabled={busy} onChange={event => setFeed(event.target.value === 'sip' ? 'sip' : 'iex')}>
          <option value="iex">IEX</option><option value="sip">SIP</option>
        </select></label>
        {assets.length > 0 ? <>
          <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Alpaca varlık listesi"><table className="fundamental-table">
            <thead><tr><th scope="col">Sembol</th><th scope="col">Şirket / varlık</th><th scope="col">Kotasyon</th><th scope="col">PAPER erişimi</th><th scope="col">İncele</th></tr></thead>
            <tbody>{assets.slice(page * pageSize, (page + 1) * pageSize).map(asset =>
              <tr key={asset.symbol}><td>{asset.symbol}</td><td>{asset.name}</td><td>{asset.exchange}</td><td>{asset.paperTradable ? 'Açık' : 'Kapalı'}</td>
                <td><button type="button" className="button secondary small" disabled={busy || !state?.secConfigured}
                  aria-label={asset.symbol + ' finansallarını aç'} onClick={() => void run('fundamental', asset.symbol)}>Finansallar</button>{' '}
                  <button type="button" className="button secondary small" disabled={busy || !state?.paperConfigured}
                    aria-label={asset.symbol + ' grafiğini aç'} onClick={() => void run('history', asset.symbol)}>Grafik</button>{' '}
                  <Link className="button secondary small" aria-label={asset.symbol + ' opsiyon zincirini aç'}
                    to={'/abd-opsiyon?sembol=' + encodeURIComponent(asset.symbol)}>Opsiyonlar</Link></td></tr>)}</tbody>
          </table></div>
          <div className="settings-connection-actions">
            <button type="button" className="button secondary small" disabled={!page} onClick={() => setPage(page - 1)}>Önceki</button>
            <span>{page * pageSize + 1}–{Math.min((page + 1) * pageSize, assets.length)} / {assets.length}</span>
            <button type="button" className="button secondary small" disabled={(page + 1) * pageSize >= assets.length}
              onClick={() => setPage(page + 1)}>Sonraki</button>
          </div>
        </> : <p>{state?.refreshedAt ? 'Bu seçimde eşleşen varlık bulunamadı.' : 'Varlık listesini güncelleyerek başlayabilirsin.'}</p>}
        {state && !state.secConfigured && <p>Finansallar için <Link className="text-link" to="/ayarlar">Ayarlar → Bağlantılar</Link> bölümünden SEC iletişim adresini ekle.</p>}
      </div>
    </section>
    {history && <section className="panel" aria-label="ABD fiyat grafiği">
      <PanelHeading title={history.symbol + ' · Günlük fiyat ve hacim'}
        description={history.feed.toUpperCase() + ' · USD · bölünme düzeltilmiş · ' + time.format(new Date(history.observedAt))} />
      <div className="settings-body">
        <p>52 haftalık tepe {money(history.high52)} · 52 haftalık dip {money(history.low52)}</p>
        {history.missingSessions > 0 && <p>Bu fiyat akışında {history.missingSessions} beklenen seansın mumu bulunamadı.</p>}
        <CandleChart candles={history.bars.slice(-90)} indicators={[]} price={history.bars.at(-1)!.close} label={history.symbol + ' USD mum grafiği'}
          levels={history.high52 !== null && history.low52 !== null ? [
            { label: '52 haftalık tepe', value: history.high52 }, { label: '52 haftalık dip', value: history.low52 },
          ] : []} />
      </div>
    </section>}
    {fundamental && <section className="panel" aria-label="SEC finansalları">
      <PanelHeading title={fundamental.symbol + ' · SEC finansalları'} description={fundamental.fiscalEnd ?
        'Yıllık dönem sonu · ' + fundamental.fiscalEnd : 'Karşılaştırılabilir yıllık USD tablosu bulunamadı.'} />
      <div className="settings-body">
        <dl>
          <dt>SIC sektörü</dt><dd>{fundamental.sic ? [fundamental.sic, fundamental.sicDescription].filter(Boolean).join(' · ') : '—'}</dd>
          <dt>Gelir</dt><dd>{money(fundamental.annual.revenue)}</dd>
          <dt>Yıllık gelir değişimi</dt><dd>{fundamental.annual.revenueGrowth === null ? '—' : percent.format(fundamental.annual.revenueGrowth)}</dd>
          <dt>Net kâr</dt><dd>{money(fundamental.annual.netIncome)}</dd>
          <dt>Faaliyet nakit akışı</dt><dd>{money(fundamental.annual.operatingCashFlow)}</dd>
          <dt>Nakit ve nakit benzerleri</dt><dd>{money(fundamental.annual.cashAndEquivalents)}</dd>
          <dt>Varlıklar</dt><dd>{money(fundamental.annual.assets)}</dd>
          <dt>Yükümlülükler</dt><dd>{money(fundamental.annual.liabilities)}</dd>
        </dl>
        {fundamental.sources.length > 0 && <ul>{fundamental.sources.map(source =>
          <li key={source.accession}><a href={source.url} target="_blank" rel="noreferrer">SEC bildirimi · {source.filed}</a></li>)}</ul>}
        <UsDisclosures key={'disclosures/' + fundamental.symbol} symbol={fundamental.symbol} refreshAllowed={Boolean(state?.secConfigured)} />
        <UsFundamentalResearch key={fundamental.symbol} symbol={fundamental.symbol} fiscalEnd={fundamental.fiscalEnd} />
      </div>
    </section>}
  </div>
}
