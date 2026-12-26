import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { UsNoticePreferences, UsNoticeView } from '../../shared/us-market'
import { Badge, PageHeader, PanelHeading } from '../components/ui'
import { usMarketRequest } from '../data/us-market'

const time = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', dateStyle: 'short', timeStyle: 'short' })

export function UsNotifications() {
  const [view, setView] = useState<UsNoticeView>()
  const [preferences, setPreferences] = useState<UsNoticePreferences>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  useEffect(() => {
    let active = true
    void usMarketRequest<UsNoticeView>(undefined, undefined, 'notices').then(result => {
      if (active) {
        setView(result)
        setPreferences(result.preferences)
      }
    }).catch((error: Error) => { if (active) setMessage(error.message) })
    return () => { active = false }
  }, [])
  async function load(save: boolean) {
    setBusy(true)
    setMessage('')
    try {
      const result = await usMarketRequest<UsNoticeView>(save ? 'noticePreferences' : undefined,
        save ? { settings: preferences } : undefined, 'notices')
      setView(result)
      if (save || !preferences) setPreferences(result.preferences)
      if (save) setMessage('ABD Telegram tercihleri kaydedildi.')
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Bildirim ayarları açılamadı.') }
    finally { setBusy(false) }
  }
  const changed = JSON.stringify(preferences) !== JSON.stringify(view?.preferences)
  return <div className="page-stack">
    <PageHeader title="ABD Telegram Bildirimleri" actions={<Link className="button secondary" to="/ayarlar">Bağlantılar</Link>} />
    <section className="panel">
      <PanelHeading title="Bildirim türleri" actions={<Badge tone={view?.configured ? 'teal' : 'muted'}>
        {view?.configured ? 'Telegram yapılandırıldı' : 'Telegram bağlantısı bekleniyor'}
      </Badge>} />
      <div className="settings-body">
        {preferences && <>
          <p><label><input type="checkbox" checked={preferences.signals} disabled={busy}
            onChange={event => setPreferences({ ...preferences, signals: event.target.checked })} /> Yeni hisse tetikleri ve değişen planlar</label></p>
          <p><label><input type="checkbox" checked={preferences.paper} disabled={busy}
            onChange={event => setPreferences({ ...preferences, paper: event.target.checked })} /> PAPER giriş ve çıkış dolumları</label></p>
          <p><label><input type="checkbox" checked={preferences.options} disabled={busy}
            onChange={event => setPreferences({ ...preferences, options: event.target.checked })} /> Opsiyon önerileri ve sanal kapanışlar</label></p>
          <button type="button" className="button primary small" disabled={!changed || busy} onClick={() => void load(true)}>Tercihleri kaydet</button>
        </>}
        <p role="status">{busy ? 'İşlem sürüyor…' : message}</p>
      </div>
    </section>
    <section className="panel">
      <PanelHeading title="Gönderim kaydı" actions={<button type="button" className="button secondary small" disabled={busy}
        onClick={() => void load(false)}>Yenile</button>} />
      <div className="settings-body">
        {view?.records.length ? <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Gönderim kaydı"><table className="fundamental-table">
          <thead><tr><th scope="col">Bildirim</th><th scope="col">Zaman</th><th scope="col">Durum</th></tr></thead>
          <tbody>{view.records.map(row => <tr key={row.id}><td>{row.label}</td><td>{time.format(new Date(row.at))}</td>
            <td>{row.state}{row.detail && <span>{row.detail}</span>}</td></tr>)}</tbody>
        </table></div> : <p>ABD bildirim kaydı bekleniyor.</p>}
      </div>
    </section>
  </div>
}
