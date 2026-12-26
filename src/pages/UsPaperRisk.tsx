import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { usPaperLimits } from '../../shared/us-market'
import type { UsPaperLimits, UsPaperOrderState, UsPaperPreflight, UsPaperSettingsView } from '../../shared/us-market'
import { Badge, Field, PageHeader, PanelHeading } from '../components/ui'
import { usMarketRequest } from '../data/us-market'

const fields = Object.keys(usPaperLimits) as (keyof UsPaperLimits)[]
const usd = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'USD', maximumFractionDigits: 4 })
const time = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', dateStyle: 'short', timeStyle: 'short' })
const stateLabel: Record<UsPaperOrderState, string> = {
  SUBMITTING: 'Gönderiliyor', ENTRY_PENDING: 'Giriş bekliyor', ENTRY_PARTIAL: 'Kısmi giriş', ENTRY_FILLED: 'Giriş doldu',
  CANCEL_PENDING: 'İptal bekliyor', PROTECTED: 'Korumalı açık', CLOSED: 'Kapandı',
  VOID: 'Dolumsuz kapandı', UNKNOWN: 'Uzlaştırma bekliyor', ATTENTION: 'İnceleme gerekli',
}
const money = (value: number | null) => value === null ? '—' : usd.format(value)

export function UsPaperRisk() {
  const [view, setView] = useState<UsPaperSettingsView>()
  const [limits, setLimits] = useState<Partial<Record<keyof UsPaperLimits, string>>>({})
  const [symbol, setSymbol] = useState('')
  const [result, setResult] = useState<UsPaperPreflight>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const tracking = Boolean(view?.automatic || view?.orders.some(order => order.state !== 'CLOSED' && order.state !== 'VOID'))

  function apply(value: UsPaperSettingsView) {
    setView(value)
    setLimits(value.limits ? Object.fromEntries(fields.map(key => [key, String(value.limits?.[key])])) : {})
    setSymbol(current => value.symbols.includes(current) ? current : value.symbols[0] ?? '')
    setResult(value.last ?? undefined)
  }
  useEffect(() => {
    let active = true
    void usMarketRequest<UsPaperSettingsView>(undefined, undefined, 'paper').then(value => {
      if (active) apply(value)
    }).catch((error: Error) => { if (active) setMessage(error.message) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!tracking) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      try {
        const value = await usMarketRequest<UsPaperSettingsView>(undefined, undefined, 'paper')
        if (active) {
          setView(value)
          setSymbol(current => value.symbols.includes(current) ? current : value.symbols[0] ?? '')
        }
      } catch { /* A later refresh will retry without changing the mode. */ }
      if (active) timer = setTimeout(() => void poll(), 10_000)
    }
    timer = setTimeout(() => void poll(), 10_000)
    return () => { active = false; clearTimeout(timer) }
  }, [tracking])

  const changed = fields.some(key => (limits[key] ?? '') !== (view?.limits ? String(view.limits[key]) : ''))

  async function run(action: 'paperLimits' | 'paperPreflight' | 'paperMode' | 'paperReconcile' | 'refresh') {
    setBusy(true)
    setMessage('')
    try {
      if (action === 'paperPreflight') {
        setResult(undefined)
        setResult(await usMarketRequest<UsPaperPreflight>(action, { symbol, reportId: view?.scanId }))
      } else {
        const payload = action === 'paperLimits' ? { settings: Object.fromEntries(fields.map(key => [key, Number(limits[key])])) } :
          action === 'paperMode' ? { enabled: !view?.automatic } : undefined
        apply(await usMarketRequest<UsPaperSettingsView>(action === 'refresh' ? undefined : action, payload, 'paper'))
        if (action === 'paperLimits') setMessage('PAPER risk limitleri kaydedildi.')
        if (action === 'paperMode') setMessage(view?.automatic ? 'Yeni otomatik PAPER alışları durduruldu.' : 'Otomatik PAPER açıldı.')
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : 'PAPER risk isteği tamamlanamadı.') }
    finally { setBusy(false) }
  }

  return <div className="page-stack">
    <PageHeader title="ABD PAPER Risk Kontrolü" actions={<>
      <Link className="button secondary" to="/abd-teknik-tarama">Teknik tarama</Link>
      <Link className="button secondary" to="/abd-bildirimler">Telegram</Link>
    </>} />
    <section className="panel">
      <PanelHeading title="PAPER risk limitleri" actions={<Badge tone="muted">LIVE kilitli</Badge>} />
      <form className="settings-body" onSubmit={event => { event.preventDefault(); void run('paperLimits') }}>
        <div className="settings-fields">{fields.map(key => <Field label={usPaperLimits[key]} key={key}>
          <input type="number" min="0.01" step="any" required disabled={busy || !view} value={limits[key] ?? ''}
            onChange={event => setLimits(current => ({ ...current, [key]: event.target.value }))} />
        </Field>)}</div>
        <button type="submit" className="button secondary small" disabled={busy || !view || !changed}>Limitleri kaydet</button>
      </form>
    </section>
    <section className="panel">
      <PanelHeading title="PAPER emir otomasyonu" actions={<Badge tone={view?.automatic ? 'teal' : 'muted'}>
        {view?.automatic ? 'Açık' : 'Kapalı'}
      </Badge>} />
      <div className="settings-body">
        <p>Otomatik taramadaki uygun AL tetiklerinde limitli PAPER giriş ve koruma emirleri hazırlanır. Bu pilot tek açık MemoBot işlemi yönetir.</p>
        <div className="settings-connection-actions">
          <button type="button" className="button secondary small" disabled={busy || !view?.canAutomate || (!view.automatic && (!view.limits || changed))}
            onClick={() => void run('paperMode')}>{view?.automatic ? 'Yeni PAPER alışlarını durdur' : 'Otomatik PAPER’ı aç'}</button>
          <button type="button" className="button secondary small" disabled={busy || !tracking || view?.reconciling}
            onClick={() => void run('paperReconcile')}>Emirleri uzlaştır</button>
        </div>
        {view?.reconciling && <p role="status">Alpaca PAPER emirleri kontrol ediliyor…</p>}
        {view?.orderError && <p role="status">{view.orderError}</p>}
        {view && view.orders.length > 0 ? <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="PAPER emir ve sonuçları"><table className="fundamental-table">
          <thead><tr><th scope="col">Sembol ve zaman</th><th scope="col">Durum</th><th scope="col">Giriş / çıkış dolumu</th>
            <th scope="col">Ortalama giriş / çıkış</th><th scope="col">Brüt gerçekleşen sonuç</th><th scope="col">Plan</th></tr></thead>
          <tbody>{view.orders.map(order => <tr key={order.id}>
            <td>{order.symbol}<span>{time.format(new Date(order.createdAt))}</span></td>
            <td>{stateLabel[order.state]}<span>{order.detail}</span></td>
            <td>{order.filledQty}/{order.plan.qty} giriş · {order.exitQty} çıkış</td>
            <td>{money(order.entryAvg)} / {money(order.exitAvg)}</td>
            <td>{money(order.realizedGrossUsd)}</td>
            <td>Giriş {money(order.plan.limit)}<span>Zarar kes {money(order.plan.stop)} · Kâr al {money(order.plan.target)}</span></td>
          </tr>)}</tbody>
        </table></div> : <p>MemoBot PAPER emir arşivi boş.</p>}
      </div>
    </section>
    <section className="panel">
      <PanelHeading title="PAPER işlem planı ön kontrolü" description="Son taramadaki AL tetiklerini, güncel seansı ve PAPER hesabını birlikte kontrol eder."
        actions={<button type="button" className="button secondary small" disabled={busy} onClick={() => void run('refresh')}>Adayları yenile</button>} />
      <div className="settings-body">
        <Field label="Son taramadaki aday"><select disabled={busy || !view?.symbols.length} value={symbol} onChange={event => setSymbol(event.target.value)}>
          {!view?.symbols.length && <option value="">AL tetiği yok</option>}
          {view?.symbols.map(value => <option key={value}>{value}</option>)}
        </select></Field>
        <button className="button primary small" type="button" disabled={busy || changed || !view?.limits || !symbol}
          onClick={() => void run('paperPreflight')}>İşlem planını kontrol et</button>
        <p role="status">{busy ? 'İşlem sürüyor…' : message}</p>
        {result && <div>
          <h3>{result.symbol} · {result.status === 'READY' ? 'Ön kontrol geçti' : 'Ön kontrol kaldı'}</h3>
          {result.plan ? <dl>
            <dt>Miktar</dt><dd>{result.plan.qty}</dd>
            <dt>Giriş limiti</dt><dd>{usd.format(result.plan.limit)}</dd>
            <dt>Zarar kes</dt><dd>{usd.format(result.plan.stop)}</dd>
            <dt>Kâr al</dt><dd>{usd.format(result.plan.target)}</dd>
            <dt>Planlanan tutar ve risk</dt><dd>{usd.format(result.plan.exposureUsd)} / {usd.format(result.plan.plannedRiskUsd)}</dd>
          </dl> : <p>{result.reasons.join(' ')}</p>}
        </div>}
      </div>
    </section>
  </div>
}
