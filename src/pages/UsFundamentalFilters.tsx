import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { usFundamentalMetrics } from '../../shared/us-market'
import type { UsFundamentalDecision, UsFundamentalMetric, UsFundamentalRule, UsFundamentalScreen } from '../../shared/us-market'
import { Badge, Field, PageHeader, PanelHeading } from '../components/ui'
import { usMarketRequest } from '../data/us-market'

type RuleDraft = Pick<UsFundamentalRule, 'metric' | 'role'> & { threshold: string }
type ProfileDraft = { sicPrefix: string; rules: RuleDraft[] }
const metrics = Object.keys(usFundamentalMetrics) as UsFundamentalMetric[]
const states = { PASS: 'Geçti', FAIL: 'Kaldı', REVIEW: 'İnceleme' } as const
const pageSize = 40

export function UsFundamentalFilters() {
  const [screen, setScreen] = useState<UsFundamentalScreen>()
  const [maxAge, setMaxAge] = useState('550')
  const [profiles, setProfiles] = useState<ProfileDraft[]>([])
  const [filter, setFilter] = useState<UsFundamentalDecision['state']>('PASS')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const [busy, setBusy] = useState(true)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [message, setMessage] = useState('')

  function update(next: UsFundamentalScreen) {
    setScreen(next)
    setMaxAge(String(next.policy?.maxReportDays ?? 550))
    setProfiles(next.policy?.profiles.map(profile => ({
      sicPrefix: profile.sicPrefix,
      rules: profile.rules.map(rule => ({ ...rule, threshold: String(Number((rule.threshold * 100).toFixed(8))) })),
    })) ?? [])
    setPage(0)
  }

  useEffect(() => {
    let active = true
    void usMarketRequest<UsFundamentalScreen>(undefined, undefined, 'screen').then(next => {
      if (active) update(next)
    }).catch((error: Error) => { if (active) setMessage(error.message) })
      .finally(() => { if (active) setBusy(false) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!screen?.progress?.autoUpdates || busy) return
    let active = true
    let pending = false
    const timer = setInterval(() => {
      if (pending) return
      pending = true
      void usMarketRequest<UsFundamentalScreen>(undefined, undefined, 'screen')
        .then(next => { if (active) setScreen(next) })
        .catch(() => {}).finally(() => { pending = false })
    }, 30_000)
    return () => { active = false; clearInterval(timer) }
  }, [screen?.progress?.autoUpdates, busy])

  async function save(action?: 'fundamentalPolicy' | 'disableFundamentalPolicy' | 'resetFundamentalPolicy') {
    setBusy(true)
    setMessage('')
    try {
      if (action === 'fundamentalPolicy' && profiles.some(profile => profile.rules.some(rule => !rule.threshold.trim()))) {
        throw new Error('Her kural için yüzde eşiği gir.')
      }
      const policy = {
        maxReportDays: Number(maxAge),
        profiles: profiles.map(profile => ({
          ...profile, rules: profile.rules.map(rule => ({ ...rule, threshold: Number(rule.threshold) / 100 })),
        })),
      }
      const next = await usMarketRequest<UsFundamentalScreen>(action, action === 'fundamentalPolicy' ? { policy } : undefined, 'screen')
      update(next)
      if (action) setMessage(action === 'fundamentalPolicy' ? 'Sektör filtreleri kaydedildi.' : action === 'resetFundamentalPolicy' ? 'Otomatik profiller yeniden etkinleştirildi.' : 'Etkin temel filtre kaldırıldı.')
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Temel filtre kaydedilemedi.') }
    finally { setBusy(false) }
  }

  function updateProfile(index: number, change: (profile: ProfileDraft) => ProfileDraft) {
    setProfiles(current => current.map((profile, at) => at === index ? change(profile) : profile))
  }
  function updateRule(profile: number, index: number, patch: Partial<RuleDraft>) {
    updateProfile(profile, value => ({ ...value, rules: value.rules.map((rule, at) => at === index ? { ...rule, ...patch } : rule) }))
  }

  const rows = screen?.decisions.filter(row => row.state === filter && row.symbol.includes(query.trim().toUpperCase())) ?? []
  return <div className="page-stack">
    <PageHeader title="ABD Temel Filtre" actions={<Link className="button secondary" to="/abd-teknik-tarama">Teknik tarama</Link>} />
    <section className="panel">
      <PanelHeading title="Sektör profilleri" description={screen?.policy ? 'Etkin sürüm · ' + screen.policy.version : 'Etkin filtre profili bekleniyor.'} />
      <div className="settings-body"><p>Hazır sektör profilleri otomatik uygulanır. SEC iletişim adresi kaydedildiğinde eksik finansallar otomatik yüklenir.</p><Link className="button secondary small" to="/abd-piyasasi">Finansal veri yükleme durumunu aç</Link></div>
      {screen?.progress && <div className="settings-body">
        <p>Finansal kapsam: {screen.progress.stored} / {screen.progress.eligible} · Kapsam dışı araç: {screen.progress.excluded}</p>
        <progress max={Math.max(1, screen.progress.eligible)} value={screen.progress.stored} aria-label="Finansal veri kapsamı" />
        <p>{!screen.progress.secConfigured ? 'SEC iletişim adresi gerekli.' : screen.progress.autoUpdates ? 'Otomatik finansal güncelleme açık.' : 'Otomatik güncelleme kapalı.'}</p>
        {screen.progress.batch && <p role="status">SEC: {screen.progress.batch.processed} / {screen.progress.batch.total} · {screen.progress.batch.stored} kayıt · {screen.progress.batch.unavailable} sonuçsuz · {screen.progress.batch.message ?? screen.progress.batch.state}</p>}
        <button type="button" className="button secondary small" disabled={busy} onClick={() => void save('resetFundamentalPolicy')}>Otomatik profilleri geri yükle</button>
      </div>}
      <details className="settings-schedule"><summary>Gelişmiş sektör ayarları</summary>
      <form className="settings-body" onSubmit={event => { event.preventDefault(); void save('fundamentalPolicy') }}>
        <p>Profiller SEC SIC kodunun ilk iki hanesine göre uygulanır. Profil veya eleme verisi eksikse hisse incelemeye kalır.</p>
        <Field label="Finansal dönem için azami yaş (gün)">
          <input type="number" min="90" max="730" value={maxAge} disabled={busy} required onChange={event => setMaxAge(event.target.value)} />
        </Field>
        {profiles.map((profile, index) => <fieldset key={index} disabled={busy}>
          <legend>Sektör profili {index + 1}</legend>
          <Field label="İki haneli SIC grubu">
            <input required pattern="[0-9]{2}" maxLength={2} inputMode="numeric" value={profile.sicPrefix}
              onChange={event => updateProfile(index, value => ({ ...value, sicPrefix: event.target.value }))} />
          </Field>
          {profile.rules.map((rule, position) => <div className="settings-fields" key={position}>
            <Field label="Ölçüt"><select value={rule.metric} onChange={event => updateRule(index, position, { metric: event.target.value as UsFundamentalMetric })}>
              {metrics.map(metric => <option key={metric} value={metric}>{usFundamentalMetrics[metric]}</option>)}
            </select></Field>
            <Field label="Rol"><select value={rule.role} onChange={event => updateRule(index, position, { role: event.target.value === 'gate' ? 'gate' : 'score' })}>
              <option value="gate">Eleme şartı</option><option value="score">Puan katkısı</option>
            </select></Field>
            <Field label={rule.metric === 'liabilitiesRatio' ? 'Azami yüzde' : 'Asgari yüzde'}>
              <input type="number" required min={rule.metric === 'liabilitiesRatio' ? 0 : -1000} max="1000" step="any" value={rule.threshold}
                onChange={event => updateRule(index, position, { threshold: event.target.value })} />
            </Field>
            <button type="button" className="button secondary small" onClick={() =>
              updateProfile(index, value => ({ ...value, rules: value.rules.filter((_, at) => at !== position) }))}>Ölçütü sil</button>
          </div>)}
          <div className="settings-connection-actions">
            <button type="button" className="button secondary small" disabled={profile.rules.length >= metrics.length} onClick={() => {
              const metric = metrics.find(item => !profile.rules.some(rule => rule.metric === item))
              if (metric) updateProfile(index, value => ({ ...value, rules: [...value.rules, { metric, role: 'gate', threshold: '' }] }))
            }}>Ölçüt ekle</button>
            <button type="button" className="button secondary small" onClick={() => setProfiles(current => current.filter((_, at) => at !== index))}>Profili sil</button>
          </div>
        </fieldset>)}
        <div className="settings-connection-actions">
          <button type="button" className="button secondary small" disabled={busy || profiles.length >= 100}
            onClick={() => setProfiles(current => [...current, { sicPrefix: '', rules: [{ metric: 'revenueGrowth', role: 'gate', threshold: '' }] }])}>Sektör ekle</button>
          <button type="submit" className="button primary small" disabled={busy || profiles.length === 0}>Filtreyi kaydet ve uygula</button>
          {screen?.policy && <button type="button" className="button secondary small" disabled={busy} onClick={() => void save('disableFundamentalPolicy')}>Filtreyi kapat</button>}
        </div>
        <p role="status">{busy ? 'İşlem sürüyor…' : message}</p>
      </form>
      </details>
    </section>
    <section className="panel">
      <PanelHeading title="Temel filtre sonuçları" actions={<button type="button" className="button secondary small" disabled={busy}
        onClick={() => void save()}>Sonuçları yenile</button>} />
      <div className="settings-body">
        <div className="settings-connection-actions">
          {(Object.keys(states) as UsFundamentalDecision['state'][]).map(state =>
            <button type="button" className={'button small ' + (filter === state ? 'primary' : 'secondary')} key={state} aria-pressed={filter === state}
              onClick={() => { setFilter(state); setPage(0) }}>{states[state]} · {screen?.counts[state] ?? 0}</button>)}
        </div>
        <Field label="Sembol"><input type="search" value={query} onChange={event => { setQuery(event.target.value); setPage(0) }} /></Field>
        {expanded && (() => {
          const row = screen?.decisions.find(item => item.symbol === expanded)
          if (!row?.metrics) return null
          return <section className="settings-body">
            <PanelHeading title={row.symbol + ' · Finansal göstergeler'} />
            <p>Finansal dönem: {row.fiscalEnd ?? '—'} · Gözlem: {row.observedAt ?? '—'}</p>
            <table className="fundamental-table"><tbody>{metrics.map(metric => <tr key={metric}>
              <th scope="row">{usFundamentalMetrics[metric]}</th><td>{row.metrics?.[metric] == null ? 'Ölçülemedi' :
                ['currentRatio', 'cashRatio', 'assetTurnover', 'cashConversion', 'interestCoverage'].includes(metric) ?
                  row.metrics[metric]!.toFixed(2) + '×' : '%' + (row.metrics[metric]! * 100).toFixed(2)}</td>
            </tr>)}</tbody></table>
          </section>
        })()}
        {rows.length ? <>
          <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Temel filtre sonuçları"><table className="fundamental-table">
            <thead><tr><th scope="col">Sembol</th><th scope="col">SIC</th><th scope="col">Karar</th><th scope="col">Puan</th><th scope="col">Kapsam / dönem</th><th scope="col">Gerekçe</th></tr></thead>
            <tbody>{rows.slice(page * pageSize, (page + 1) * pageSize).map(row => <tr key={row.symbol}>
              <td>{row.symbol}</td><td>{row.sic ?? '—'}</td><td><Badge tone={row.state === 'PASS' ? 'teal' : 'muted'}>{states[row.state]}</Badge></td>
              <td>{row.score ?? '—'}</td><td>{row.coverage == null ? '—' : '%' + Math.round(row.coverage * 100)} · {row.fiscalEnd ?? '—'}</td><td>{row.reasons.join(' ')} {row.metrics && <button type="button" className="button secondary small" onClick={() => setExpanded(current => current === row.symbol ? null : row.symbol)}>20 gösterge</button>}</td>
            </tr>)}</tbody>
          </table></div>
          <div className="settings-connection-actions">
            <button type="button" className="button secondary small" disabled={page === 0} onClick={() => setPage(page - 1)}>Önceki</button>
            <span>{page * pageSize + 1}–{Math.min(rows.length, (page + 1) * pageSize)} / {rows.length}</span>
            <button type="button" className="button secondary small" disabled={(page + 1) * pageSize >= rows.length} onClick={() => setPage(page + 1)}>Sonraki</button>
          </div>
        </> : <p>Bu görünümde eşleşen hisse yok.</p>}
      </div>
    </section>
  </div>
}
