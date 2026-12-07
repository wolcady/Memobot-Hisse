import { useEffect, useState } from 'react'
import type { UsDisclosureView } from '../../shared/us-market'
import { usMarketRequest } from '../data/us-market'
import { Badge } from './ui'

const time = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', dateStyle: 'short', timeStyle: 'short' })
const stamp = (value: string) => time.format(new Date(value))

export function UsDisclosureList({ view, compact = false }: { view: UsDisclosureView; compact?: boolean }) {
  if (!view.filings.length) return <p>{view.observedAt ? 'Kontrol edilen dönemde izlenen türde SEC bildirimi bulunamadı.' :
    'SEC bildirimleri için ilk gözlem bekleniyor.'}</p>
  const filings = compact ? [...view.filings].sort((left, right) => Number(right.important) - Number(left.important)).slice(0, 3) : view.filings
  return <ul>{filings.map(item => <li key={item.accession}>
    {item.important && <Badge tone="orange">Önemli bildirim</Badge>}{' '}
    <a href={item.url} target="_blank" rel="noreferrer">{item.form} · {item.headline}</a>
    {' · '}{item.filed}
    {item.items.length > 0 && <span> · Madde {item.items.join(', ')}</span>}
    {!compact && <span> · MemoBot gözlemi {stamp(item.seenAt)}</span>}
  </li>)}</ul>
}

export function UsDisclosures({ symbol, refreshAllowed }: { symbol: string; refreshAllowed: boolean }) {
  const [view, setView] = useState<UsDisclosureView>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let active = true
    void usMarketRequest<UsDisclosureView>('disclosureView', { symbol }).then(result => {
      if (active) setView(result)
    }).catch((failure: Error) => { if (active) setError(failure.message) })
    return () => { active = false }
  }, [symbol])

  async function refresh() {
    setBusy(true)
    setError('')
    try { setView(await usMarketRequest<UsDisclosureView>('refreshDisclosures', { symbol })) }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'SEC bildirimleri alınamadı.') }
    finally { setBusy(false) }
  }
  return <div>
    <h3>Son 30 gün · SEC şirket bildirimleri</h3>
    <button className="button secondary small" type="button" disabled={busy || !refreshAllowed} onClick={() => void refresh()}>
      {busy ? 'Kontrol ediliyor…' : 'SEC bildirimlerini yenile'}
    </button>
    {(error || view?.error) && <p role="status">{error || view?.error}</p>}
    {view && <>
      {view.observedAt && <p>Son SEC sorgusu {stamp(view.observedAt)}{view.status === 'STALE' && ' · Arşiv gözlemi'}</p>}
      <UsDisclosureList view={view} />
    </>}
  </div>
}
