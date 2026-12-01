import { ExternalLink, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { bist100PilotSymbols } from '../../shared/bist100'
import { borsapyPath } from '../../shared/borsapy'
import type { BorsapyCatalog } from '../../shared/borsapy'
import { eodPricesPath } from '../../shared/eod-prices'
import type { EodPrices, EodPricesStatus } from '../../shared/eod-prices'
import { isMarketCandleFrame, marketCandleFrames } from '../../shared/market-candles'
import type { MarketCandleFrame } from '../../shared/market-candles'
import { BistMarketCandles } from '../components/BistMarketCandles'
import { BorsapyCompany } from '../components/BorsapyCompany'
import { BistMarketEod } from '../components/BistMarketEod'
import { Badge, Field, LoadingState, PageHeader, PanelHeading, Select } from '../components/ui'
import { dateText, integer, number, shortTime } from '../data/format'
import type { Tone } from '../data/types'
import { useWorkspace } from '../workspace'

const validSymbol = (symbol: string) => /^[A-Z0-9]{1,16}$/.test(symbol)
const frameOptions = (Object.keys(marketCandleFrames) as MarketCandleFrame[]).map(value => ({
  value, label: marketCandleFrames[value].label,
}))
const sourceInfo: Record<EodPricesStatus, { label: string; detail?: string; tone: Tone }> = {
  SOURCE_NOT_CONFIGURED: { label: 'Bağlantı bekleniyor', tone: 'muted' },
  READY: { label: 'Veri alındı', tone: 'teal' },
  STALE: { label: 'Eski kayıt', detail: 'Kaynağın son kaydı bir haftadan eski.', tone: 'orange' },
  ACCESS_UNVERIFIED: { label: 'Anahtar biçimi geçersiz', detail: 'API anahtarını Ayarlar ekranında kontrol et.', tone: 'orange' },
  ACCESS_DENIED: { label: 'Erişim reddedildi', detail: 'EODHD bu isteği reddetti. Hesabın BIST günlük veri yetkisini ve API anahtarını kontrol et.', tone: 'red' },
  RATE_LIMITED: { label: 'İstek sınırı', detail: 'Günlük istek sınırına ulaşıldı veya sağlayıcı bekleme süresi bildirdi.', tone: 'orange' },
  SOURCE_UNAVAILABLE: { label: 'Bağlantı kurulamadı', detail: 'EODHD yanıt vermedi veya bağlantı kesildi.', tone: 'red' },
  NO_DATA: { label: 'Kayıt bulunamadı', detail: 'Kaynak bu sembol için günlük OHLCV kaydı döndürmedi.', tone: 'orange' },
  SCHEMA_ERROR: { label: 'Yanıt doğrulanamadı', detail: 'Kaynak beklenen günlük tarih ve fiyat biçiminde yanıt vermedi.', tone: 'red' },
}

export function MarketPrices() {
  const { activeWatchlist } = useWorkspace()
  const [params, setParams] = useSearchParams()
  const selected = params.get('symbol')?.toUpperCase() ?? ''
  const symbol = validSymbol(selected) ? selected : activeWatchlist.symbols.find(validSymbol) ?? 'THYAO'
  const selectedFrame = params.get('frame')
  const frame = isMarketCandleFrame(selectedFrame) ? selectedFrame : '15m'
  const [entry, setEntry] = useState<{ symbol: string; value: string }>()
  const [loaded, setLoaded] = useState<{ key: string; data?: EodPrices }>()
  const [check, setCheck] = useState(0)
  const [catalog, setCatalog] = useState<BorsapyCatalog>()
  useEffect(() => {
    const cancel = new AbortController()
    fetch(borsapyPath + '?view=catalog', { signal: AbortSignal.any([cancel.signal, AbortSignal.timeout(45_000)]) })
      .then(r => r.ok ? r.json() as Promise<BorsapyCatalog> : undefined)
      .then(data => { if (data && !cancel.signal.aborted) setCatalog(data) }).catch(() => {})
    return () => cancel.abort()
  }, [])
  const listed = [...new Set([...(catalog?.members ?? bist100PilotSymbols), ...(catalog?.all ?? [])])]
  const key = `${symbol}/${check}`
  const current = loaded?.key === key ? loaded : undefined
  const data = current?.data
  const latest = data?.rows[0]
  const status = data && sourceInfo[data.status]
  const address = 'https://www.tradingview.com/chart/?' + new URLSearchParams({
    symbol: 'BIST:' + symbol, interval: marketCandleFrames[frame].resolution,
  }).toString()

  useEffect(() => {
    const cancel = new AbortController()
    async function load() {
      try {
        const response = await fetch(`${eodPricesPath}?${new URLSearchParams({ symbol })}`, {
          signal: AbortSignal.any([cancel.signal, AbortSignal.timeout(12_000)]), headers: { Accept: 'application/json' },
        })
        if (!response.ok) throw new Error()
        const data = await response.json() as EodPrices
        if (!cancel.signal.aborted) setLoaded({ key, data })
      } catch {
        if (!cancel.signal.aborted) setLoaded({ key })
      }
    }
    void load()
    return () => cancel.abort()
  }, [key, symbol])

  return (
    <div className="page-stack market-prices-page">
      <PageHeader title="Piyasa Fiyatları" description="BIST 100 için kapanmış mumları sorgula ve hisse grafiğini aç."
        actions={<Link className="button secondary" to="/kapanis-listeleri">Kayıtlı kapanış listeleri</Link>} />
      <section className="panel fundamental-panel" aria-label="Hisse ve mum periyodu">
        <PanelHeading title={`${symbol} · ${marketCandleFrames[frame].label}`} actions={
          <a className="button secondary small" href={address} target="_blank" rel="noreferrer">TradingView'de grafiği aç <ExternalLink size={14} /></a>
        } />
        <div className="fundamental-body">
          <form className="fundamental-controls prices-controls" onSubmit={(event) => {
            event.preventDefault()
            const value = (entry?.symbol === symbol ? entry.value : symbol).trim().toUpperCase()
            if (validSymbol(value)) setParams({ symbol: value, frame })
          }}>
            <Field label="BIST sembolü">
              <input aria-label="BIST sembolü" list="bist100-symbols" value={entry?.symbol === symbol ? entry.value : symbol} maxLength={16}
                pattern="[A-Za-z0-9]{1,16}" required onChange={(event) => setEntry({ symbol, value: event.target.value })} />
              <datalist id="bist100-symbols">
                {listed.map(item => <option key={item} value={item} />)}
              </datalist>
            </Field>
            <Field label="Mum periyodu">
              <Select value={frame} onChange={value => setParams({ symbol, frame: value })} options={frameOptions} />
            </Field>
            <button type="submit" className="button secondary"><Search size={16} /> Hisseyi seç</button>
          </form>
          {catalog?.status === 'READY' && <p>BIST 100 listesinde {catalog.members.length} hisse{catalog.all.length > 0 && ' · BIST Tüm listesinde ' + catalog.all.length + ' hisse'}.</p>}
        </div>
      </section>
      <BistMarketCandles frame={frame} />
      <BorsapyCompany symbol={symbol} frame={frame} />
      <BistMarketEod />
      <section className="panel fundamental-panel" aria-label="Günlük veri bağlantısı">
        <PanelHeading title="Günlük veri bağlantısı" description="EODHD · Açılış, en yüksek, en düşük, kapanış ve hacim"
          actions={status && <Badge tone={status.tone} dot>{status.label}</Badge>} />
        <div className="fundamental-body">
          {!current && <LoadingState text="Günlük kaynak kontrol ediliyor…" />}
          {current && !data && <p role="alert">Uygulamanın günlük veri uç noktasına ulaşılamadı.</p>}
          {data?.status === 'SOURCE_NOT_CONFIGURED' && (
            <div className="prices-connect">
              <p>EODHD hesabın varsa BIST günlük fiyat bağlantısını Ayarlar’dan ekleyebilirsin.</p>
              <Link to="/ayarlar" className="text-link">Fiyat bağlantılarını aç</Link>
              <a className="text-link" href="https://eodhd.com/pricing" target="_blank" rel="noreferrer">EODHD planlarını gör <ExternalLink size={14} /></a>
            </div>
          )}
          {status?.detail && <p role="status">{status.detail}{data?.retryAt ? ` Sonraki kontrol ${shortTime(data.retryAt)}.` : ''}</p>}
          {latest && data && (
            <>
              {data.status !== 'READY' && data.status !== 'STALE' && <p>Son başarılı alımdan kalan kayıtlar gösteriliyor.</p>}
              <dl className="fundamental-scores">
                <div><dt>Kapanış</dt><dd className="mono">{number(latest.close)}</dd></div>
                <div><dt>Fiyat tarihi</dt><dd>{dateText(latest.date)}</dd></div>
                <div><dt>Kaynak alımı</dt><dd>{shortTime(data.fetchedAt ?? undefined)}</dd></div>
                <div><dt>Günlük kayıt</dt><dd className="mono">{integer(data.rows.length)}</dd></div>
              </dl>
              <div className="fundamental-table-wrap prices-table" role="region" tabIndex={0} aria-label="Günlük OHLCV kayıtları">
                <table className="fundamental-table">
                  <thead><tr><th scope="col">Tarih</th><th scope="col">Açılış</th><th scope="col">Yüksek</th><th scope="col">Düşük</th>
                    <th scope="col">Kapanış</th><th scope="col">Hacim</th></tr></thead>
                  <tbody>{data.rows.slice(0, 30).map((row) => <tr key={row.date}>
                    <th scope="row">{dateText(row.date)}</th><td>{number(row.open)}</td><td>{number(row.high)}</td><td>{number(row.low)}</td>
                    <td>{number(row.close)}</td><td>{integer(row.volume)}</td>
                  </tr>)}</tbody>
                </table>
              </div>
              <p>Tablo en son 30 kaydı gösterir. Mevcut takvim günü kapanış kaydına dahil edilmez.</p>
            </>
          )}
          {current && <div className="fundamental-controls">
            <button className="button secondary" type="button" onClick={() => setCheck((value) => value + 1)}>Bağlantıyı kontrol et</button>
            <Link to="/ajanlar" className="back-link">Analiz ajanlarının durumunu gör</Link>
          </div>}
          <p>Teknik Stratejiler ve Tarihsel Doğrulama, doğrulanmış seans verisi ve PostgreSQL kayıtlarıyla çalışır. KAP ve finansal raporlar kendi kaynaklarına bağlanır.</p>
        </div>
      </section>
    </div>
  )
}
