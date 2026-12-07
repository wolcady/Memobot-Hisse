import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { connectionGroups, connectionIds, connectionsPath, newsTokenNames } from '../../shared/connections'
import type { ConnectionField, ConnectionId, ConnectionSettingsView } from '../../shared/connections'
import { Badge, Field, PanelHeading } from './ui'

const primaryConnections = ['gmail', 'telegram', 'burkut', 'alpacaPaper', 'secEdgar', 'tradingAgents'] as const
const gmailRequiredKeys = new Set(['BIST_BULLETIN_IMAP_USER', 'BIST_BULLETIN_IMAP_PASSWORD', 'BIST_BULLETIN_OSMANLI_FROM'])

export function ConnectionSettings() {
  const [view, setView] = useState<ConnectionSettingsView>()
  const [drafts, setDrafts] = useState<Partial<Record<ConnectionId, Record<string, string | null>>>>({})
  const [busy, setBusy] = useState(false)
  const [checkedAt, setCheckedAt] = useState<Partial<Record<ConnectionId, string>>>({})
  const [message, setMessage] = useState<{ text: string; id?: ConnectionId }>()
  async function load() {
    setBusy(true)
    try {
      const response = await fetch(connectionsPath, { cache: 'no-store' })
      if (!response.ok) throw new Error()
      setView(await response.json())
      setMessage(undefined)
    } catch { setMessage({ text: 'Bağlantı ayarları yüklenemedi. Sunucunun çalıştığını kontrol edip yeniden deneyin.' }) }
    finally { setBusy(false) }
  }
  useEffect(() => { void load() }, [])
  async function save(id: ConnectionId, values: Record<string, string | null>) {
    setBusy(true)
    setMessage(undefined)
    try {
      const response = await fetch(connectionsPath, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, values }) })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Kaydedilemedi.')
      setView(result)
      setCheckedAt(current => ({ ...current, [id]: undefined }))
      setDrafts(current => ({ ...current, [id]: {} }))
      setMessage({ id, text: id === 'gmail' && !result.groups.gmail.configured
        ? 'Girilen değişiklikler kaydedildi. Gmail bağlantısı için aşağıdaki alanları kontrol et.' : result.message })
    } catch (error) { setMessage({ id, text: error instanceof Error ? error.message : 'Bağlantı hatası.' }) }
    finally { setBusy(false) }
  }
  async function testConnection(id: 'alpacaPaper' | 'telegram' | 'tradingAgents') {
    setBusy(true)
    setCheckedAt(current => ({ ...current, [id]: undefined }))
    setMessage(undefined)
    try {
      const response = await fetch(connectionsPath, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, action: 'test' }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Bağlantı doğrulanamadı.')
      setCheckedAt(current => ({ ...current, [id]: result.checkedAt }))
      setMessage({ id, text: result.message })
    } catch (error) {
      setMessage({ id, text: error instanceof Error ? error.message : 'Bağlantı hatası.' })
    } finally { setBusy(false) }
  }
  function renderConnection(id: ConnectionId) {
    if (!view) return null

    const group = connectionGroups[id]
    const saved = view.groups[id]
    if (!saved) return null
    const draft = drafts[id] || {}
    const hasChanges = Object.keys(draft).length > 0
    const canEdit = view.editable && !busy
    const lastCheck = checkedAt[id]
    const fields: ConnectionField[] = [...group.fields]
    const missingGmailFields = id === 'gmail' && !saved.configured ? fields.filter(({ key, kind }) =>
      gmailRequiredKeys.has(key) && (kind === 'secret' ? !saved.secrets.includes(key) : !saved.values[key]))
      .map(({ label }) => label) : []
    if (id === 'news') for (const key of newsTokenNames(draft.BIST_NEWS_SOURCES ?? saved.values.BIST_NEWS_SOURCES)) fields.push({ key, label: key, kind: 'secret' })
    return <details key={id} className="settings-schedule">
      <summary>{group.title} <Badge tone={saved.configured && !hasChanges ? 'teal' : 'muted'}>
          {hasChanges ? 'Kaydedilmemiş değişiklikler' : saved.configured ? 'Yapılandırıldı' : 'Eksik'}
        </Badge></summary>
      <p>{group.description}</p>
      {id === 'burkut' && <p><a href="https://burkutportfoy.com/developers" target="_blank" rel="noreferrer">Bürküt ücretsiz API</a></p>}
      {id === 'gmail' && <p>Mevcut Gmail uygulama parolası hem BorsaDirekt okumada hem rapor gönderiminde kullanılır. Gönderim adresi bu posta kutusudur.</p>}
      <form onSubmit={event => {
        event.preventDefault()
        if (!canEdit) return
        const values = { ...draft }
        if (id === 'gmail') {
          const form = new FormData(event.currentTarget)
          for (const { key, kind } of fields) {
            const value = form.get(key)
            const previous = kind === 'secret' ? '' : saved.values[key] || ''
            if (typeof value === 'string' && value !== previous) values[key] = value
          }
          if (Object.keys(values).length === 0) {
            setMessage({ id, text: 'Kaydedilecek yeni bilgi yok.' })
            return
          }
        }
        if (Object.keys(values).length > 0) void save(id, values)
      }}>
        <div className="settings-fields">{fields.map(field => {
          const secret = field.kind === 'secret'
          const value = Object.hasOwn(draft, field.key) ? draft[field.key] ?? '' : secret ? '' : saved.values[field.key] || ''
          const change = (value: string | null) => setDrafts(current => ({ ...current, [id]: { ...current[id], [field.key]: value } }))
          return <Field key={field.key} label={field.label} hint={secret && saved.secrets.includes(field.key) ? 'Kayıtlı anahtar mevcut.' : undefined}>
            {field.kind === 'multiline' ? <textarea aria-label={field.label} value={value} disabled={!canEdit} rows={6} onChange={event => change(event.target.value)} /> :
              <input name={id === 'gmail' ? field.key : undefined} aria-label={field.label} type={secret ? 'password' : field.kind === 'number' ? 'number' : 'text'} autoComplete="off" value={value} placeholder={field.placeholder} disabled={!canEdit} onChange={event => { if (secret && !event.target.value) setDrafts(current => { const next = { ...current[id] }; delete next[field.key]; return { ...current, [id]: next } }); else change(event.target.value) }} />}
            {secret && <button type="button" disabled={!canEdit} onClick={() => change(null)}>Sil</button>}
            {secret && draft[field.key] === null && <small>Kayıt sırasında kaldırılacak.</small>}
          </Field>
        })}</div>
        <div className="settings-connection-actions">
          <button type="submit" className="button secondary small" disabled={!canEdit || (id !== 'gmail' && !hasChanges)}>Kaydet</button>
          {(id === 'alpacaPaper' || id === 'telegram' || id === 'tradingAgents') && <button type="button" className="button secondary small" onClick={() => void testConnection(id)}
            disabled={!canEdit || !saved.configured || hasChanges}>Bağlantıyı test et</button>}
        </div>
      </form>
      {lastCheck && <p>Son başarılı kontrol: {new Date(lastCheck).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' })}</p>}
      {id === 'alpacaPaper' && <>
        <Badge tone="muted">LIVE kilitli</Badge>
        <p><Link className="text-link" to="/abd-piyasasi">ABD piyasasını aç</Link></p>
      </>}
      {id === 'gmail' && <>
        {message?.id === id && <p role="status">{message.text}</p>}
        {!saved.configured && <p>{missingGmailFields.length
          ? 'Henüz kaydedilmemiş gerekli alanlar: ' + missingGmailFields.join(', ') + '.'
          : 'Gmail ayarlarını gözden geçir. Varsayılan IMAP ayarları imap.gmail.com ve 993.'}</p>}
      </>}
    </details>
  }
  return <section className="panel" style={{ gridColumn: '1 / -1' }}>
    <PanelHeading title="Bağlantılar" description="Kayıtlar sunucuda şifreli saklanır." />
    <div className="settings-body">
      <p>Otomatik tarama, istatistiksel modeller ve Portföy değerlemesi mevcut borsapy fiyatlarını kullanır. <Link className="text-link" to="/fiyatlar">Piyasa Fiyatları</Link></p>
      <p role="status" aria-live="polite">{(message?.id !== 'gmail' && message?.text) || view?.issue}</p>
      {!view && <button type="button" className="button secondary small" disabled={busy} onClick={() => void load()}>{busy ? 'Yükleniyor…' : 'Yeniden dene'}</button>}
      {primaryConnections.map(renderConnection)}
      {view && <details className="settings-schedule"><summary>Gelişmiş ve isteğe bağlı veri kaynakları</summary>
        {connectionIds.filter(id => !primaryConnections.some(primary => id === primary) &&
          (id !== 'news' || view.groups.news.configured)).map(renderConnection)}
      </details>}
    </div>
  </section>
}
