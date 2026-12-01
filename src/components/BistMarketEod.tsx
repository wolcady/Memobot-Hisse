import { useState } from 'react'
import { Link } from 'react-router-dom'
import { eodMarketPath } from '../../shared/eod-prices'
import type { EodMarket, EodPricesStatus } from '../../shared/eod-prices'
import { dateText, integer, number, shortTime } from '../data/format'
import { PanelHeading } from './ui'

const sourceMessage: Partial<Record<EodPricesStatus, string>> = {
  ACCESS_UNVERIFIED: 'Bürküt API anahtarının biçimi geçersiz.',
  ACCESS_DENIED: 'Bürküt erişimi reddetti. Hesabındaki API anahtarını kontrol et.',
  RATE_LIMITED: 'Bürküt istek sınırına ulaşıldı.',
  SOURCE_UNAVAILABLE: 'Bürküt fiyat sunucusuna ulaşılamadı.',
  NO_DATA: 'Bürküt kesinleşmiş bir günlük kayıt döndürmedi.',
  SCHEMA_ERROR: 'Bürküt yanıtındaki fiyat alanları doğrulanamadı.',
  STALE: 'Kaynağın son kaydı bir haftadan eski.',
}

export function BistMarketEod() {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<EodMarket>()
  const [failed, setFailed] = useState(false)

  async function load() {
    setBusy(true)
    setFailed(false)
    try {
      const response = await fetch(eodMarketPath, { cache: 'no-store', signal: AbortSignal.timeout(12_000) })
      if (!response.ok) throw new Error()
      setResult(await response.json() as EodMarket)
    } catch {
      setResult(undefined)
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  const coverage = result?.coverage
  const detail = result && sourceMessage[result.status]
  return <section className="panel fundamental-panel" aria-label="BIST gün sonu">
    <PanelHeading title="BIST gün sonu" description="Bürküt · Tüm BIST payları"
      actions={<button type="button" className="button secondary small" onClick={() => void load()} disabled={busy}>
        {busy ? 'Veri alınıyor…' : 'Gün Sonu Verisini Getir'}
      </button>} />
    <div className="fundamental-body">
      {failed && <p role="alert">Memobot’un günlük piyasa bağlantısına ulaşılamadı.</p>}
      {result?.status === 'SOURCE_NOT_CONFIGURED' && <p role="status">
        <Link to="/ayarlar" className="text-link">Ayarlar</Link> ekranında Bürküt API anahtarını kaydet.
      </p>}
      {detail && <p role="status">{detail}{result?.retryAt ? ` Sonraki kontrol ${shortTime(result.retryAt)}.` : ''}</p>}
      {result?.date && coverage && <>
        <dl className="fundamental-scores" aria-live="polite">
          <div><dt>Seans</dt><dd>{dateText(result.date)}</dd></div>
          <div><dt>Geçerli hisse kaydı</dt><dd className="mono">{integer(result.rows.length)}</dd></div>
          <div><dt>BIST 100 fiyat kapsamı</dt><dd className="mono">{coverage.prices}/{coverage.total}</dd></div>
          <div><dt>BIST 100 lot kapsamı</dt><dd className="mono">{coverage.shares}/{coverage.total}</dd></div>
        </dl>
        <p>Kapsam hesabı {dateText(coverage.referenceDate)} tarihli BIST 100 bileşen listesine göre yapılır.</p>
        {coverage.missing.length > 0 && <p>Fiyatı eksik BIST 100 hisseleri. {coverage.missing.join(', ')}.</p>}
        <div className="fundamental-table-wrap prices-table" role="region" aria-label="BIST günlük fiyat tablosu" tabIndex={0}>
          <table className="fundamental-table">
            <thead><tr><th scope="col">Hisse</th><th scope="col">Açılış</th><th scope="col">Yüksek</th>
              <th scope="col">Düşük</th><th scope="col">Kapanış</th><th scope="col">Hacim (lot)</th></tr></thead>
            <tbody>{result.rows.map(row => <tr key={row.symbol}>
              <th scope="row">{row.symbol}</th><td>{number(row.open)}</td><td>{number(row.high)}</td><td>{number(row.low)}</td>
              <td>{number(row.close)}</td><td>{row.shareVolume === null ? '—' : integer(row.shareVolume)}</td>
            </tr>)}</tbody>
          </table>
        </div>
      </>}
    </div>
  </section>
}
