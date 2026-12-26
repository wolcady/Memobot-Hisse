import { useState } from 'react'
import { AlertOctagon, ShieldAlert } from 'lucide-react'
import { Badge, PageHeader, PanelHeading } from '../components/ui'
import { guardScopes, useRiskGuard } from '../data/risk-guard'
import { shortTime } from '../data/format'

/**
 * Kill switch operatör arayüzü (V6-RSK-006). Bu ekran hiçbir limit yükseltmez ve hiçbir emir
 * göndermez: yalnız durdurur, ve adı geçen bir operatörün gerekçesiyle durdurmayı kaldırır.
 * Otomatik tetiklenen bir kill switch otomatik resetlenmez — reset her zaman açık, adlı, gerekçeli
 * bir operatör işlemidir.
 */

export function RiskGuard() {
  const guard = useRiskGuard()
  const [scope, setScope] = useState<typeof guardScopes[number]>('GLOBAL')
  const [by, setBy] = useState('')
  const [reason, setReason] = useState('')

  const switches = guard.killSwitches ?? []
  const tripped = switches.find(row => row.scope === scope && row.state === 'TRIPPED')

  async function submit(action: 'trip' | 'reset') {
    if (!by.trim() || !reason.trim()) return
    const ok = await guard.act(action, scope, by.trim(), reason.trim())
    if (ok) setReason('')
  }

  return (
    <div className="page-stack">
      <PageHeader title="Risk Kill Switch" description="Yalnız durdurma ve adlı/gerekçeli operatör resetidir. Hiçbir limit burada yükseltilmez." />

      {guard.unavailable && <article className="panel"><p>Guard ucuna ulaşılamadı. Bağlantı dönünce kendiliğinden yenilenecek.</p></article>}
      {guard.error && <p className="muted"><AlertOctagon size={14} /> {guard.error}</p>}

      <section className="panel">
        <PanelHeading title="Mevcut durum" description="Kapsam başına tek kayıt: GLOBAL ve üç motor." />
        <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Mevcut durum">
          <table className="fundamental-table">
            <thead><tr><th>Kapsam</th><th>Durum</th><th>Zaman</th><th>Kim</th><th>Gerekçe</th></tr></thead>
            <tbody>
              {guardScopes.map(s => {
                const row = switches.find(x => x.scope === s)
                return (
                  <tr key={s}>
                    <td>{s}</td>
                    <td>{row?.state === 'TRIPPED'
                      ? <Badge tone="red" dot><ShieldAlert size={12} /> Durduruldu</Badge>
                      : <Badge tone="green" dot>Serbest</Badge>}</td>
                    <td>{row ? shortTime(row.at) : '—'}</td>
                    <td>{row?.by ?? '—'}</td>
                    <td>{row?.reason ?? '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <PanelHeading title="Operatör işlemi" description="Durdurmak her zaman serbesttir; kaldırmak adı ve gerekçesi olan açık bir işlemdir." />
        <div className="agent-grid">
          <label>
            Kapsam:{' '}
            <select value={scope} onChange={event => setScope(event.target.value as typeof scope)}>
              {guardScopes.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label>
            Operatör: <input value={by} onChange={event => setBy(event.target.value)} placeholder="Ad" />
          </label>
          <label>
            Gerekçe: <input value={reason} onChange={event => setReason(event.target.value)} placeholder="Neden" />
          </label>
        </div>
        <div className="agent-grid" style={{ marginTop: 12 }}>
          <button type="button" className="button" disabled={guard.busy || !by.trim() || !reason.trim()}
            onClick={() => void submit('trip')}>Durdur</button>
          <button type="button" className="button" disabled={guard.busy || !by.trim() || !reason.trim() || !tripped}
            onClick={() => void submit('reset')}>Resetle</button>
        </div>
      </section>

      <section className="panel">
        <PanelHeading title="Geçmiş" description="Append-only; son 50 işlem. Hiçbir kayıt silinmez." />
        <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Geçmiş">
          <table className="fundamental-table">
            <thead><tr><th>Tür</th><th>Kapsam</th><th>Zaman</th><th>Kim</th><th>Gerekçe</th></tr></thead>
            <tbody>
              {(guard.history ?? []).slice().reverse().map((row, index) => (
                <tr key={index}>
                  <td>{row.kind === 'TRIP' ? <Badge tone="red">Durdurma</Badge> : <Badge tone="green">Reset</Badge>}</td>
                  <td>{row.scope}</td>
                  <td>{shortTime(row.at)}</td>
                  <td>{row.by}</td>
                  <td>{row.reason}</td>
                </tr>
              ))}
              {(!guard.history || guard.history.length === 0) && <tr><td colSpan={5} className="muted">Kayıt yok.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
