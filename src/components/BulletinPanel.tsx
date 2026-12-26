import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { bulletinMarketLabels, bulletinSources, bulletinsPath } from '../../shared/bulletins'
import type { BulletinFeed, BulletinIssue } from '../../shared/bulletins'
import type { MonitorMarketContext } from '../../shared/monitor'
import { change, dateKey, dateText, number, shortTime } from '../data/format'
import { Badge, LoadingState, PanelHeading } from './ui'

const marketValue = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 6 })
const shareCount = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 0 })

const issues: Record<BulletinIssue, string> = {
  NO_TEXT: 'Bültenden okunabilir piyasa metni çıkarılamadı.',
  LINK_NOT_CONFIGURED: 'Bültendeki PDF bağlantısı için yayıncının alan adı tanımlanmalı.',
  TOO_LARGE: 'Bülten e-posta boyutu sınırını aşıyor.',
  PARSE_ERROR: 'Bülten metni okunamadı.',
}

const notices: Partial<Record<BulletinFeed['status'], string>> = {
  CONFIG_ERROR: 'Posta ayarları eksik veya geçersiz. Bağlantıyı yeniden kur.',
  LOCAL_ONLY: 'Bültenler yerel Memobot oturumunda görüntülenir.',
  AUTH_FAILED: 'Posta sunucusu giriş isteğini reddetti. Uygulama parolasını kontrol et.',
  UNAVAILABLE: 'Posta kutusuna erişilemedi.',
}

export function BulletinMarketView({ context }: { context: MonitorMarketContext }) {
  const market = context.market
  return <>
    {market && <>
      <Badge tone={market.direction === 'BUY' ? 'green' : market.direction === 'SELL' ? 'red' : 'muted'}>
        {bulletinMarketLabels[market.direction]}
      </Badge>
      <p>{market.reasons.join(' ')}</p>
    </>}
    {context.quotes.length > 0 && <dl className="fundamental-scores">
      {context.quotes.map(row => <div key={row.label}><dt>{row.label}</dt>
        <dd>{marketValue.format(row.value)} · {change(row.change)}</dd></div>)}
    </dl>}
  </>
}

export function BulletinPanel() {
  const [feed, setFeed] = useState<BulletinFeed>()
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const cancel = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      try {
        const response = await fetch(bulletinsPath, { signal: cancel.signal, cache: 'no-store' })
        if (response.status === 403) {
          if (!cancel.signal.aborted) { setFeed(undefined); setFailed(true) }
          return
        }
        if (!response.ok) throw new Error()
        const value = await response.json() as BulletinFeed
        if (!cancel.signal.aborted) { setFeed(value); setFailed(false) }
      } catch {
        if (!cancel.signal.aborted) setFailed(true)
      } finally {
        if (!cancel.signal.aborted) timer = setTimeout(refresh, 35_000)
      }
    }
    void refresh()
    return () => { cancel.abort(); clearTimeout(timer) }
  }, [])

  const item = feed?.bulletins.find(({ source }) => source === 'osmanli')
  const older = item && dateKey(item.receivedAt) !== feed?.day
  const signals = item?.points.filter(point => point.tableOpinion) ?? []

  return (
    <section className="panel fundamental-panel bulletin-panel" aria-label="Osmanlı Yatırım bültenleri">
      <PanelHeading title="Günlük bültenler" actions={feed?.checkedAt &&
        <span className="panel-context">Son posta kontrolü {shortTime(feed.checkedAt)}</span>} />
      <div className="fundamental-body">
        {failed && <p role="status">Bülten ekranı sunucuya erişemedi.</p>}
        {!feed && !failed && <LoadingState text="Bültenler yükleniyor…" />}
        {feed?.status === 'NOT_CONFIGURED' && (
          <div className="prices-connect">
            <p>Osmanlı Yatırım bültenleri Gmail bağlantısıyla burada görünür.</p>
            <Link to="/ayarlar" className="text-link">Gmail bağlantısını aç</Link>
          </div>
        )}
        {feed?.status === 'CHECKING' && <LoadingState text="Posta kutusu kontrol ediliyor…" />}
        {feed && notices[feed.status] && <p role="status">{notices[feed.status]}</p>}
        {feed?.sources.includes('osmanli') && feed.status !== 'LOCAL_ONLY' && (
          <article className="bulletin-entry">
            <div className="bulletin-entry-heading">
              <h3>{bulletinSources.osmanli}</h3>
              {older && <Badge tone="muted">Önceki bülten</Badge>}
            </div>
            {item ? (
              <>
                <p className="bulletin-subject">{item.subject}</p>
                <time dateTime={item.receivedAt}>{dateText(dateKey(item.receivedAt))} · E-postanın alınması {shortTime(item.receivedAt)}</time>
                {item.issue && <p role="status">{issues[item.issue]}</p>}
                {item.analysis && <BulletinMarketView context={item.analysis} />}
                {signals.length > 0 && <details className="fundamental-details">
                  <summary>Hisse gösterge tablosu ({signals.length})</summary>
                  <ul className="bulletin-points">{signals.map(({ text, tableOpinion }) =>
                    <li key={text}><strong>{tableOpinion?.opinion}</strong> · {text}</li>)}</ul>
                </details>}
                {Boolean(item.analysis?.transactions.length) && <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Günlük geri alım ve satım işlemleri">
                  <table className="fundamental-table">
                    <caption>Günlük geri alım ve satım işlemleri</caption>
                    <thead><tr><th>Hisse</th><th>Tür</th><th>Pay</th><th>Ortalama fiyat</th></tr></thead>
                    <tbody>{item.analysis?.transactions.map((row, index) => <tr key={row.symbol + '/' + index}>
                      <th scope="row">{row.symbol}</th><td>{row.kind === 'BUYBACK' ? 'Geri alım' : 'Satım'}</td>
                      <td>{shareCount.format(row.shares)}</td><td>{number(row.price)} TL</td>
                    </tr>)}</tbody>
                  </table>
                </div>}
                {item.documents?.map((document, index) => <details className="fundamental-details" key={item.id + '/' + index}>
                  <summary>{document.origin === 'E-posta metni' ? 'Bültenin tam metni' : document.origin + ' metni'}</summary>
                  {document.truncated && <p>Belge boyut sınırı nedeniyle okunabilen bölüm gösteriliyor.</p>}
                  <pre className="bulletin-full-text">{document.text}</pre>
                </details>)}
                {!item.documents?.length && item.points.length > 0 && <ul className="bulletin-points">
                  {item.points.map(({ text }) => <li key={text}>{text}</li>)}
                </ul>}
              </>
            ) : <p>Bülten bekleniyor.</p>}
          </article>
        )}
      </div>
    </section>
  )
}
