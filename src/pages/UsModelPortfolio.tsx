import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { ModelPortfolioAccount, ModelPortfolioMove, ModelPortfolioFill } from '../../shared/model-portfolio'
import { PageHeader, PanelHeading, Badge } from '../components/ui'
import { usMarketRequest } from '../data/us-market'
import './ModelPortfolio.css'

interface View {
  account: ModelPortfolioAccount
  revisions: { day: string; executeDay: string; recordedAt: string; settledAt: string | null; decisions: ModelPortfolioMove[]; fills: ModelPortfolioFill[] }[]
  marks: { day: string; value: number; benchmark: number; complete: boolean }[]
  running: boolean; error: string | null
}
const usd = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'USD' })
const pct = (n: number | null) => n === null ? '—' : (n * 100).toFixed(2) + '%'
export function UsModelPortfolio() {
  const [view, setView] = useState<View>()
  const [error, setError] = useState('')
  const [week, setWeek] = useState('')
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      try { const result = await usMarketRequest<View>(undefined, undefined, 'modelPortfolio'); if (active) { setView(result); setError('') } }
      catch { if (active) setError('ABD model portföy verisi alınamadı.') }
      finally { if (active) timer = setTimeout(refresh, 30_000) }
    }
    void refresh()
    return () => { active = false; clearTimeout(timer) }
  }, [])
  const account = view?.account
  const marks = view?.marks.filter(row => row.complete) ?? []
  const first = marks[0], last = marks.at(-1)
  const revision = view?.revisions.find(row => row.day === week) ?? view?.revisions.at(-1)
  let peak = account?.startingCash ?? 0, drawdown = 0
  for (const row of marks) { peak = Math.max(peak, row.value); if (peak > 0) drawdown = Math.max(drawdown, 1 - row.value / peak) }
  return <div className="page-stack">
    <PageHeader title="ABD Model Portföy" description="Bağımsız USD sanal defter · Emir göndermez." actions={<Link className="button secondary" to="/model-portfoy">BIST Model Portföy</Link>} />
    {(error || view?.error) && <p role="alert">{error || view?.error}</p>}
    <section className="panel model-portfolio-panel">
      <PanelHeading title="Portföy durumu" description="Haftanın son seansı revizyon · Sonraki seans açılışı sanal gerçekleşme" />
      {account ? <>
        <dl className="model-portfolio-metrics">
          <div><dt>Portföy değeri</dt><dd>{usd.format(account.value)}</dd></div>
          <div><dt>Nakit</dt><dd>{usd.format(account.cash)}</dd></div>
          <div><dt>Başlangıçtan getiri</dt><dd>{pct(account.value / account.startingCash - 1)}</dd></div>
          <div><dt>Komisyon</dt><dd>{usd.format(account.fees)}</dd></div>
          <div><dt>Azami günlük kapanış düşüşü</dt><dd>{marks.length ? pct(drawdown) : '—'}</dd></div>
          <div><dt>SPY ortak dönem getirisi</dt><dd>{first && last && marks.length > 1 ? pct(last.benchmark / first.benchmark - 1) : '—'}</dd></div>
          <div><dt>Portföy ortak dönem getirisi</dt><dd>{first && last && marks.length > 1 ? pct(last.value / first.value - 1) : '—'}</dd></div>
        </dl>
        <p>Son değerleme: {view?.marks.at(-1)?.day ?? 'Bekleniyor'} · {view?.marks.at(-1)?.complete ? 'Tam kapsam' : 'Eksik veya bekleyen veri'}</p>
        <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Model portföy pozisyonları"><table className="fundamental-table">
          <thead><tr>{['Hisse','Sektör (SIC)','Adet','Maliyet','Son fiyat','Tarih','Getiri'].map(x => <th key={x}>{x}</th>)}</tr></thead>
          <tbody>{account.positions.map(row => <tr key={row.symbol}><th>{row.symbol}</th><td>{row.sector}</td><td>{row.units}</td><td>{usd.format(row.unitCost)}</td><td>{usd.format(row.mark)}</td><td>{row.markDay}</td><td>{pct(row.mark / row.unitCost - 1)}</td></tr>)}</tbody>
        </table></div>
        {!account.positions.length && <p>Portföy nakitte; ilk haftalık revizyon bekleniyor.</p>}
      </> : <p>Portföy yükleniyor…</p>}
    </section>
    {revision && <section className="panel model-portfolio-panel">
      <PanelHeading title="Haftalık revizyon" actions={<select value={revision.day} onChange={e => setWeek(e.target.value)}>{view?.revisions.map(row => <option key={row.day}>{row.day}</option>)}</select>} />
      <p>{revision.executeDay} · {revision.settledAt ? 'Gerçekleşme kaydedildi' : 'Bekliyor'}</p>
      <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Haftalık revizyon kararları"><table className="fundamental-table">
        <thead><tr>{['Hisse','Karar','Puan','Hedef ağırlık','Gerekçe','Gerçekleşme'].map(x => <th key={x}>{x}</th>)}</tr></thead>
        <tbody>{revision.decisions.map(row => { const fill = revision.fills.find(x => x.symbol === row.symbol); return <tr key={row.symbol}>
          <th>{row.symbol}</th><td><Badge tone={row.action === 'AL' ? 'green' : row.action === 'ÇIKAR' ? 'red' : 'muted'}>{row.action}</Badge></td><td>{row.score ?? '—'}</td><td>{pct(row.targetWeight)}</td><td>{row.reason}</td><td>{fill?.price != null ? fill.units + ' × ' + usd.format(fill.price) : fill?.reason ?? '—'}</td></tr> })}</tbody>
      </table></div>
    </section>}
  </div>
}
