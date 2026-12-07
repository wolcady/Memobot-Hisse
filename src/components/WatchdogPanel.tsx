import { useEffect, useState } from 'react'
import { Badge, PanelHeading } from './ui'

interface WatchdogView {
  phase: string; current?: string; message?: string; checkedAt?: string
  update?: { sha: string; base: string; notes: string[] } | null
}
export function WatchdogPanel() {
  const [view, setView] = useState<WatchdogView>()
  const [confirm, setConfirm] = useState('')
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      try {
        const res = await fetch('/api/watchdog/status', { cache: 'no-store' })
        if (!res.ok) throw Error('Bekçi durumuna ulaşılamadı.')
        const data = await res.json() as WatchdogView
        if (active) {
          setView(data)
          setPending(old => data.phase !== 'AVAILABLE' || data.update?.sha !== old ? '' : old)
          setError('')
        }
      } catch { if (active) setError('Bekçi bağlantısı geçici olarak kullanılamıyor.') }
      finally { if (active) timer = setTimeout(poll, 5000) }
    }
    void poll()
    return () => { active = false; clearTimeout(timer) }
  }, [])
  async function approve(sha: string) {
    setPending(sha); setError(''); setConfirm('')
    try {
      const res = await fetch('/api/watchdog/approve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sha }) })
      if (!res.ok) throw Error('Onay alınamadı; bağlantıyı ve sürümü kontrol et.')
    } catch (e) { setPending(''); setError(e instanceof Error ? e.message : 'Onay başarısız.') }
  }
  if (!view || view.phase === 'OFF') return null
  const busy = ['VALIDATING','INSTALLING','STARTING'].includes(view.phase)
  return <section className="panel">
    <PanelHeading title="MemoBot Hisse Bekçi" description="Otomatik sağlık kontrolü ve GitHub main sürüm takibi"
      actions={<Badge tone={view.phase === 'RUNNING' ? 'green' : view.phase === 'FAILED' || view.phase === 'ERROR' ? 'red' : 'orange'}>{view.phase === 'RUNNING' ? 'Çalışıyor' : view.phase === 'AVAILABLE' ? 'Güncelleme var' : view.phase}</Badge>} />
    <div className="settings-body">
      <p>Mevcut sürüm: {view.current?.slice(0,8) ?? '—'} · Son kontrol: {view.checkedAt ? new Date(view.checkedAt).toLocaleString('tr-TR') : '—'}</p>
      {view.message && <p role="status">{view.message}</p>}
      {error && <p role="alert">{error}</p>}
      {view.update && <>
        <h3>Yeni sürüm {view.update.sha.slice(0,8)}</h3>
        <ul>{view.update.notes.map((note,i) => <li key={i}>{note}</li>)}</ul>
        <p>Güncelleme öncesi bağımlılıklar, test ve derleme kontrol edilir. PAPER açık emir/pozisyon veya otomasyon varsa güncelleme durur.</p>
        {confirm === view.update.sha ? <div><p>Bu sürümü kurmayı ve botun yeniden başlamasını onaylıyor musun?</p>
          <button className="button secondary" type="button" onClick={() => setConfirm('')}>Vazgeç</button>{' '}
          <button className="button primary" type="button" onClick={() => void approve(view.update!.sha)}>Onayla ve güncelle</button></div> :
          <button className="button primary" type="button" disabled={busy || Boolean(pending) || !['AVAILABLE','FAILED'].includes(view.phase)}
            onClick={() => setConfirm(view.update!.sha)}>{pending ? 'Onay bekçiye iletildi' : 'Güncellemeyi onayla'}</button>}
      </>}
      {busy && <p>İşlem sürüyor. Yeniden başlatma sırasında bağlantı kısa süre kesilebilir.</p>}
    </div>
  </section>
}
