import { useState } from 'react'
import { Link } from 'react-router-dom'
import { borsapyPath } from '../../shared/borsapy'
import { marketCandleFrames, marketCandlesPath } from '../../shared/market-candles'
import type {
  MarketCandleFrame, MarketCandleReport, MarketCandleScope, MarketCandleStatus,
} from '../../shared/market-candles'
import { dateText, shortTime } from '../data/format'
import { Badge, PanelHeading } from './ui'
import { borsapyMessages, CandleTable } from './BorsapyCompany'

const messages: Partial<Record<MarketCandleStatus, string>> = {
  ACCESS_UNVERIFIED: 'Kayıtlı API anahtarının biçimini kontrol et.',
  ACCESS_DENIED: 'Sağlayıcı bu veri isteğini reddetti. API anahtarını ve hesabın veri erişimini kontrol et.',
  RATE_LIMITED: 'Sağlayıcının istek sınırına ulaşıldı.',
  SOURCE_UNAVAILABLE: 'Sağlayıcıdaki tarama tamamlanamadı.',
  SCHEMA_ERROR: 'Sağlayıcı yanıtının mum biçimi doğrulanamadı.',
  NO_DATA: 'Kapanmış mum kaydı bulunamadı.',
}

type Scan = { status: 'loading' | 'failed' } | { status: 'loaded'; report: MarketCandleReport }

export function BistMarketCandles({ frame }: { frame: MarketCandleFrame }) {
  const [scans, setScans] = useState<Record<string, Scan>>({})
  const [provider, setProvider] = useState<'borsapy' | 'api'>('borsapy')
  const scope: MarketCandleScope = frame === '1w' ? 'weekly' : 'intraday'
  const isBorsapy = provider === 'borsapy' || frame === '1d'
  const lookup = isBorsapy ? 'borsapy/' + frame : scope
  const current = scans[lookup]
  const report = current?.status === 'loaded' ? current.report : undefined
  const result = report?.frames[frame]
  const apiSource = scope === 'weekly' ? 'Bürküt' : 'DataCedar'
  const source = isBorsapy ? 'borsapy' : apiSource
  const isLoading = current?.status === 'loading'
  const scanningBorsapy = isBorsapy && Object.keys(scans).some(k => k.startsWith('borsapy/') && scans[k].status === 'loading')
  const statusMessage = report && (isBorsapy ? borsapyMessages : messages)[report.status]

  async function scan() {
    setScans(current => ({ ...current, [lookup]: { status: 'loading' } }))
    try {
      const url = isBorsapy ? borsapyPath + '?view=scan&frame=' + frame : marketCandlesPath + '?scope=' + scope
      const response = await fetch(url, {
        signal: AbortSignal.timeout(isBorsapy ? 280_000 : scope === 'weekly' ? 185_000 : 130_000),
        cache: 'no-store', headers: { Accept: 'application/json' },
      })
      if (!response.ok) throw new Error()
      const report = await response.json() as MarketCandleReport
      setScans(current => ({ ...current, [lookup]: { status: 'loaded', report } }))
    } catch {
      setScans(current => ({ ...current, [lookup]: { status: 'failed' } }))
    }
  }

  return <section className="panel fundamental-panel" aria-label="BIST 100 mumları">
    <PanelHeading title="BIST 100 mumları" description={marketCandleFrames[frame].label + ' · ' + source} actions={
      <button type="button" className="button primary small" disabled={isLoading || scanningBorsapy} onClick={() => void scan()}>
        {isLoading ? 'Mumlar alınıyor…' : 'BIST 100 Mumlarını Getir'}
      </button>
    } />
    <div className="fundamental-body" aria-busy={isLoading}>
      <div className="fundamental-controls" role="group" aria-label="Mum veri kaynağı">
        <button type="button" className={'button small ' + (isBorsapy ? 'primary' : 'secondary')} aria-pressed={isBorsapy} onClick={() => setProvider('borsapy')}>borsapy</button>
        {frame !== '1d' && <button type="button" className={'button small ' + (!isBorsapy ? 'primary' : 'secondary')} aria-pressed={!isBorsapy} onClick={() => setProvider('api')}>{apiSource}</button>}
      </div>
      {!current && <p>{isBorsapy ? 'Seçili periyottaki kapanmış mumları yaklaşık 15 dakika gecikmeli alır.' : '100 hissenin son ortak kapanmış mumunu getir.'}</p>}
      {isLoading && <p role="status">{isBorsapy ? 'BIST 100 hisseleri seçili periyotta sorgulanıyor…' : scope === 'weekly' ? 'Haftalık mumlar 5 hisselik gruplarla alınıyor.' : '15 dakikalık mumlar 3 hisselik gruplarla alınıyor.'}</p>}
      {scanningBorsapy && !isLoading && <p role="status">Önceki periyodun taraması sürüyor.</p>}
      {current?.status === 'failed' && <p role="alert">Yerel veri bağlantısı yanıt vermedi. Uygulama açıkken tekrar dene.</p>}
      {report?.status === 'SOURCE_NOT_CONFIGURED' && <p role="status">
        {source} API anahtarını <Link to="/ayarlar" className="text-link">Ayarlar</Link> ekranından kaydet.
      </p>}
      {report && statusMessage && <p role="status">{statusMessage}{
        report.retryAt && ' Sonraki kontrol ' + shortTime(report.retryAt) + '.'
      }</p>}
      {report && result && <>
        <dl className="fundamental-scores" aria-live="polite">
          <div><dt>Mum başlangıcı</dt><dd>{result.start ? frame === '1w' || frame === '1d' ? dateText(result.start) : shortTime(result.start) : '—'}</dd></div>
          <div><dt>Mum kapsamı</dt><dd><Badge tone={result.rows.length === report.total ? 'teal' : 'orange'}>
            {result.rows.length}/{report.total} hisse</Badge></dd></div>
          <div><dt>Kontrol edilen</dt><dd className="mono">{report.checked}/{report.total}</dd></div>
          <div><dt>Kaynak alımı</dt><dd>{shortTime(report.fetchedAt ?? undefined)}</dd></div>
        </dl>
        <p>{report.listSource === 'borsapy' ? 'Endeks üyeleri borsapy ile ' + dateText(report.referenceDate) + ' tarihinde sorgulandı.' :
          'Kayıtlı bileşen listesi ' + dateText(report.referenceDate) + ' tarihli.'} {isBorsapy ? 'Mumlar seçili periyotta kaynaktan alınır.' : scope === 'weekly'
          ? 'Lot adedi geldiğinde gösterilir.'
          : 'Üst periyotlar aynı seanstaki eksiksiz 15 dakikalık mumlardan hesaplanır.'}</p>
        {result.missing.length > 0 && <details className="strategy-details">
          <summary>Son mumda eksik hisse ({result.missing.length})</summary>
          <p>{result.missing.join(', ')}</p>
        </details>}
        {result.rows.length > 0 && <CandleTable rows={result.rows} label="BIST 100 OHLCV tablosu" heading="Hisse"
          rowHeader={row => <Link className="text-link" to={'/fiyatlar?' + new URLSearchParams({ symbol: row.symbol, frame }).toString()}>
            {row.symbol}</Link>} />}
      </>}
    </div>
  </section>
}
