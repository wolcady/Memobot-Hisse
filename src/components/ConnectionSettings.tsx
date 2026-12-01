import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { connectionGroups, connectionIds, connectionsPath, newsTokenNames } from '../../shared/connections'
import type { ConnectionField, ConnectionId, ConnectionSettingsView } from '../../shared/connections'
import { Badge, Field, PanelHeading } from './ui'

type TestId = 'matriks' | 'datacedar'

const gmailRequiredKeys = new Set(['BIST_BULLETIN_IMAP_USER', 'BIST_BULLETIN_IMAP_PASSWORD', 'BIST_BULLETIN_OSMANLI_FROM'])

export function ConnectionSettings() {
  const [view, setView] = useState<ConnectionSettingsView>()
  const [drafts, setDrafts] = useState<Partial<Record<ConnectionId, Record<string, string | null>>>>({})
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; id?: ConnectionId }>()
  const [testing, setTesting] = useState<TestId>()
  const locked = busy || testing !== undefined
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
      setDrafts(current => ({ ...current, [id]: {} }))
      setMessage({ id, text: id === 'gmail' && !result.groups.gmail.configured
        ? 'Girilen değişiklikler kaydedildi. Gmail bağlantısı için aşağıdaki alanları kontrol et.' : result.message })
    } catch (error) { setMessage({ id, text: error instanceof Error ? error.message : 'Bağlantı hatası.' }) }
    finally { setBusy(false) }
  }
  async function checkConnection(id: TestId) {
    setTesting(id)
    setMessage(undefined)
    const failure = connectionGroups[id].title + ' testi başlatılamadı.'
    try {
      const response = await fetch(connectionsPath, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, action: 'test' }),
      })
      const result = await response.json().catch(() => null)
      if (!response.ok || !result?.groups?.[id]?.test) {
        throw new Error(result?.error || failure)
      }
      setView(result)
    } catch (error) {
      setMessage({ id, text: error instanceof Error ? error.message : failure })
    } finally {
      setTesting(undefined)
    }
  }
  return <section className="panel" style={{ gridColumn: '1 / -1' }}>
    <PanelHeading title="API, Gmail ve Telegram bağlantıları" description="Anahtarlar sunucuda şifreli saklanır. Kayıtlı bir parolayı değiştirmek için yeni değer girin; kaldırmak için Sil düğmesini kullanın." />
    <div className="settings-body">
      <p><strong>borsapy</strong> ile BIST 100 mumlarını ve şirket mali tablolarını anahtar girmeden sorgulayabilirsin. <Link className="text-link" to="/fiyatlar">Piyasa Fiyatları’nı aç</Link></p>
      <p>Yapılandırıldı durumu gerekli alanların doldurulduğunu gösterir. Ajan ayarlarını kaydettikten sonra sunucuyu yeniden başlatın.</p>
      <p role="status" aria-live="polite">{(message?.id !== 'gmail' && message?.id !== 'matriks' && message?.id !== 'datacedar' && message?.text) || view?.issue}</p>
      {!view && <button type="button" disabled={busy} onClick={() => void load()}>{busy ? 'Yükleniyor…' : 'Yeniden dene'}</button>}
      {view && connectionIds.map(id => {
        const group = connectionGroups[id]
        const saved = view.groups[id]
        if (!saved) return null
        const draft = drafts[id] || {}
        const hasChanges = Object.keys(draft).length > 0
        const testId = id === 'matriks' || id === 'datacedar' ? id : undefined
        const canEdit = view.editable && !locked
        const fields: ConnectionField[] = [...group.fields]
        const missingGmailFields = id === 'gmail' && !saved.configured ? fields.filter(({ key, kind }) =>
          gmailRequiredKeys.has(key) && (kind === 'secret' ? !saved.secrets.includes(key) : !saved.values[key]))
          .map(({ label }) => label) : []
        if (id === 'news') for (const key of newsTokenNames(draft.BIST_NEWS_SOURCES ?? saved.values.BIST_NEWS_SOURCES)) fields.push({ key, label: key, kind: 'secret' })
        return <details key={id} className="settings-schedule">
          <summary>{group.title} {testId
            ? <Badge tone={saved.test?.ok ? 'teal' : 'muted'}>{saved.test ? (saved.test.ok ? 'Son test başarılı' : 'Kontrol gerekli') : saved.configured ? 'Test edilmedi' : 'Eksik'}</Badge>
            : <Badge tone={saved.configured && !(id === 'gmail' && hasChanges) ? 'teal' : 'muted'}>
              {id === 'gmail' && hasChanges ? 'Kaydedilmemiş değişiklikler' : saved.configured ? 'Yapılandırıldı' : 'Eksik'}
            </Badge>}</summary>
          <p>{group.description}</p>
          {id === 'burkut' && <p><a href="https://burkutportfoy.com/developers" target="_blank" rel="noreferrer">Bürküt ücretsiz API</a></p>}
          {id === 'datacedar' && <p><a href="https://datacedar.com/signup" target="_blank" rel="noreferrer">DataCedar ücretsiz hesap</a></p>}
          {id === 'gmail' && <p>Gmail adresini, uygulama parolasını ve Osmanlı bülteninin tam gönderen adresini gir. Diğer alanlar isteğe bağlıdır.</p>}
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
              {testId && <button type="button" className="button primary small" disabled={!canEdit || hasChanges || !saved.configured}
                onClick={() => void checkConnection(testId)}>{testing === id ? 'Test ediliyor…'
                  : id === 'datacedar' ? 'BIST 100 Kapsamını Test Et' : 'Bağlantıyı Test Et'}</button>}
            </div>
          </form>
          {id === 'gmail' && <>
            {message?.id === id && <p role="status">{message.text}</p>}
            {!saved.configured && <p>{missingGmailFields.length
              ? 'Henüz kaydedilmemiş gerekli alanlar: ' + missingGmailFields.join(', ') + '.'
              : 'Gmail ayarlarını gözden geçir. Varsayılan IMAP ayarları imap.gmail.com ve 993.'}</p>}
          </>}
          {testId && <p role="status">{hasChanges ? 'Değişikliği testten önce kaydet.'
            : message?.id === id ? message.text
            : testing === id ? (id === 'datacedar' ? '100 hisse gruplar halinde sorgulanıyor. Yaklaşık bir dakika sürebilir.' : 'Matriks IQ yanıtı bekleniyor…')
            : saved.test?.message}</p>}
        </details>
      })}
    </div>
  </section>
}
