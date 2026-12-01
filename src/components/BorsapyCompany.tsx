import { useEffect, useRef, useState } from 'react'
import { borsapyPath, statementLabels } from '../../shared/borsapy'
import type { BorsapyFinancials, BorsapyHistory, StatementName } from '../../shared/borsapy'
import { marketCandleFrames } from '../../shared/market-candles'
import type { MarketCandle, MarketCandleFrame, MarketCandleStatus } from '../../shared/market-candles'
import { dateText, decimal, integer, number, shortTime } from '../data/format'
import { PanelHeading } from './ui'

export const borsapyMessages: Partial<Record<MarketCandleStatus, string>> = {
  RUNTIME_MISSING: 'borsapy ortamı bulunamadı. Paket klasöründeki Borsapy-Kur.cmd dosyasını çalıştır.',
  BUSY: 'Bir veri sorgusu sürüyor. Tamamlandığında yeniden dene.',
  SOURCE_UNAVAILABLE: 'Veri kaynağına ulaşılamadı. Yeniden deneyebilirsin.',
  ACCESS_DENIED: 'Veri kaynağı bu sorguya erişim vermedi.',
  RATE_LIMITED: 'Sağlayıcının istek sınırına ulaşıldı. Birkaç dakika sonra tekrar dene.',
  NO_DATA: 'Kaynak bu sorgu için kayıt döndürmedi.',
  SCHEMA_ERROR: 'Kaynağın yanıt biçimi doğrulanamadı.',
  STALE: 'Kaynağın son mum tarihi eski. Tarihi tabloda görebilirsin.',
}

function useBorsapy<T>(query: string) {
  const [state, setState] = useState<{ key: string; data?: T; busy?: boolean; error?: boolean }>()
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [query])
  async function read() {
    active.current?.abort()
    const controller = new AbortController()
    active.current = controller
    setState({ key: query, busy: true })
    try {
      const response = await fetch(borsapyPath + '?' + query, {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(95_000)]), cache: 'no-store',
      })
      if (!response.ok) throw new Error()
      const data = await response.json() as T
      if (!controller.signal.aborted) setState({ key: query, data })
    } catch {
      if (!controller.signal.aborted) setState({ key: query, error: true })
    }
  }
  return { ...(state?.key === query ? state : {}), read }
}

export function CandleTable({ rows, label, heading, rowHeader }: {
  rows: MarketCandle[]; label: string; heading: string; rowHeader: (row: MarketCandle) => React.ReactNode
}) {
  return <div className="fundamental-table-wrap prices-table" role="region" tabIndex={0} aria-label={label}>
    <table className="fundamental-table"><thead><tr>
      <th scope="col">{heading}</th>
      {['Açılış', 'Yüksek', 'Düşük', 'Kapanış', 'Hacim (lot)'].map(name => <th scope="col" key={name}>{name}</th>)}
    </tr></thead><tbody>{rows.map(row => <tr key={row.symbol + row.start}>
      <th scope="row">{rowHeader(row)}</th><td>{number(row.open)}</td><td>{number(row.high)}</td>
      <td>{number(row.low)}</td><td>{number(row.close)}</td><td>{row.volume === null ? '—' : integer(row.volume)}</td>
    </tr>)}</tbody></table>
  </div>
}

export function BorsapyCompany({ symbol, frame }: { symbol: string; frame: MarketCandleFrame }) {
  const history = useBorsapy<BorsapyHistory>(new URLSearchParams({ view: 'history', symbol, frame }).toString())
  const financials = useBorsapy<BorsapyFinancials>(new URLSearchParams({ view: 'financials', symbol }).toString())
  const [selected, setSelected] = useState<StatementName>('balance')
  const tables = financials.data?.tables
  const present = (Object.keys(statementLabels) as StatementName[]).filter(name => tables?.[name])
  const tab = present.includes(selected) ? selected : present[0]
  const table = tab && tables?.[tab]
  return <>
    <section className="panel fundamental-panel" aria-label="Hisse mum geçmişi">
      <PanelHeading title={symbol + ' mum geçmişi'} description={'borsapy · ' + marketCandleFrames[frame].label}
        actions={<button type="button" className="button secondary small" disabled={history.busy} onClick={() => void history.read()}>
          {history.busy ? 'Mumlar alınıyor…' : 'Mum geçmişini getir'}</button>} />
      {(history.busy || history.data || history.error) && <div className="fundamental-body" aria-busy={history.busy}>
        {history.error && <p role="alert">Yerel mum sorgusu tamamlanamadı.</p>}
        {history.data && borsapyMessages[history.data.status] && <p role="status">{borsapyMessages[history.data.status]}</p>}
        {!!history.data?.rows?.length && <>
          <p>{history.data.rows.length} kapanmış mum · Kaynak alımı {shortTime(history.data.fetchedAt)} · Bölünmeye göre düzeltilmiş fiyatlar</p>
          <CandleTable rows={history.data.rows} label="Hisse mum geçmişi tablosu" heading="Mum başlangıcı"
            rowHeader={row => frame === '1w' || frame === '1d' ? dateText(row.start) : shortTime(row.start)} />
        </>}
      </div>}
    </section>
    <section className="panel fundamental-panel" aria-label="Hisse mali tabloları">
      <PanelHeading title={symbol + ' mali tabloları'} description="İş Yatırım · Son dört mali dönem · TL"
        actions={<button type="button" className="button secondary small" disabled={financials.busy} onClick={() => void financials.read()}>
          {financials.busy ? 'Tablolar alınıyor…' : 'Mali tabloları getir'}</button>} />
      {(financials.busy || financials.data || financials.error) && <div className="fundamental-body" aria-busy={financials.busy}>
        {financials.error && <p role="alert">Yerel mali tablo sorgusu tamamlanamadı.</p>}
        {financials.data && borsapyMessages[financials.data.status] && <p role="status">{borsapyMessages[financials.data.status]}</p>}
        {table && <>
          <div className="fundamental-controls" role="group" aria-label="Mali tablo seçimi">
            {present.map(name => <button type="button" key={name} aria-pressed={tab === name}
              className={'button small ' + (tab === name ? 'primary' : 'secondary')} onClick={() => setSelected(name)}>{statementLabels[name]}</button>)}
          </div>
          <p>Son dönem {table.periods[0]} · Kaynak alımı {shortTime(financials.data?.fetchedAt)}.
            {tab !== 'balance' && ' Tutarlar kaynaktaki hesap dönemi toplamlarıdır.'}
            {!tables?.cash && ' Kaynak bu şirket için nakit akışı döndürmedi.'} <a className="text-link" target="_blank" rel="noreferrer"
              href={'https://www.isyatirim.com.tr/tr-tr/analiz/hisse/Sayfalar/sirket-karti.aspx?hisse=' + encodeURIComponent(symbol)}>İş Yatırım şirket kartı</a></p>
          <div className="fundamental-table-wrap prices-table" role="region" tabIndex={0} aria-label={statementLabels[tab]}>
            <table className="fundamental-table"><thead><tr><th scope="col">Kalem (TL)</th>
              {table.periods.map(period => <th scope="col" key={period}>{period}</th>)}</tr></thead>
              <tbody>{table.rows.map((row, index) => <tr key={index}><th scope="row">{row.label}</th>
                {row.values.map((value, i) => <td key={i}>{value === null ? '—' : decimal(value)}</td>)}</tr>)}</tbody>
            </table>
          </div>
        </>}
      </div>}
    </section>
  </>
}
