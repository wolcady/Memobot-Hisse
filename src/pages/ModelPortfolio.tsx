import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { modelPortfolioPath } from '../../shared/model-portfolio'
import type { ModelPortfolioView } from '../../shared/model-portfolio'
import { Badge, EmptyState, LoadingState, PageHeader, PanelHeading } from '../components/ui'
import { dateText, decimal } from '../data/format'
import './ModelPortfolio.css'

const percent = (ratio: number) => '%' + decimal(100 * ratio)

export function ModelPortfolio() {
  const [view, setView] = useState<ModelPortfolioView>()
  const [error, setError] = useState(false)
  const [selectedWeek, setSelectedWeek] = useState('')
  useEffect(() => {
    const abort = new AbortController()
    const refresh = () => void fetch(modelPortfolioPath, { cache: 'no-store', signal: AbortSignal.any([abort.signal, AbortSignal.timeout(15000)]) })
      .then(response => { if (!response.ok) throw new Error(); return response.json() as Promise<ModelPortfolioView> })
      .then(value => { if (!abort.signal.aborted) { setView(value); setError(false) } })
      .catch(() => { if (!abort.signal.aborted) setError(true) })
    refresh()
    const timer = setInterval(refresh, 60_000)
    return () => { abort.abort(); clearInterval(timer) }
  }, [])
  const preview = view?.preview
  const account = view?.account
  const revisions = view?.revisions ?? []
  const revision = revisions.find(row => row.week === selectedWeek) ?? revisions[0]
  const benchmark = revisions.filter(row => row.settledBenchmark != null && row.value !== null)
  const benchmarkReturn = benchmark.length > 1 ? benchmark[0].settledBenchmark! / benchmark.at(-1)!.settledBenchmark! - 1 : null
  const pairedPortfolioReturn = benchmark.length > 1 ? benchmark[0].value! / benchmark.at(-1)!.value! - 1 : null
  const money = (n: number) => decimal(n) + ' ₺'
  let peak = account?.startingCash ?? 0
  let drawdown = 0
  for (const record of [...revisions].reverse()) {
    if (record.value === null) continue
    peak = Math.max(peak, record.value)
    if (peak > 0) drawdown = Math.max(drawdown, 1 - record.value / peak)
  }
  return <div className="page-stack">
    <PageHeader title="Model Portföy" description="Modelin haftalık sanal portföy kararları."
      actions={<Badge tone={view?.state === 'RUNNING' ? 'teal' : 'orange'}>
        {view?.state === 'RUNNING' ? 'Haftalık sanal portföy' : 'Otomatik revizyon beklemede'}</Badge>} />
    {error && <p className="notice tone-orange" role="alert">Model portföy verisi alınamadı.</p>}
    {account && <section className="panel model-portfolio-panel">
      <PanelHeading title="Portföy durumu"
        description="Haftanın son BIST kapanışıyla karar verilir. Sanal işlemler sonraki seansın açılışıyla hesaplanır." />
      {view?.nextReview && <p className="muted-text">Sonraki revizyon · {dateText(view.nextReview.sessionDate)} BIST kapanışı</p>}
      <dl className="model-portfolio-metrics">
        <div><dt>Portföy değeri</dt><dd>{money(account.value)}</dd></div>
        <div><dt>Nakit</dt><dd>{money(account.cash)}</dd></div>
        <div><dt>Başlangıçtan beri getiri</dt><dd>{percent(account.value / account.startingCash - 1)}</dd></div>
        <div><dt>Komisyon</dt><dd>{money(account.fees)}</dd></div>
        <div><dt>Revizyonlarda azami düşüş</dt><dd>{revisions.some(row => row.settledAt) ? percent(drawdown) : '—'}</dd></div>
        <div><dt>BIST 100 ortak dönem getirisi</dt><dd>{benchmarkReturn === null ? '—' : percent(benchmarkReturn)}</dd></div>
        <div><dt>Portföy ortak dönem getirisi</dt><dd>{pairedPortfolioReturn === null ? '—' : percent(pairedPortfolioReturn)}</dd></div>
      </dl>
      {account.positions.length > 0 && <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Açık pozisyonlar ve son doğrulanmış kapanış"><table className="fundamental-table">
        <caption>Açık pozisyonlar ve son doğrulanmış kapanış</caption>
        <thead><tr>{['Hisse','Sektör','Adet','Sanal maliyet','Son fiyat','Stop','Son fiyat tarihi','Getiri'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{account.positions.map(row => <tr key={row.symbol}>
          <th scope="row"><Link to={'/hisse/' + row.symbol}>{row.symbol}</Link></th><td>{row.sector}</td>
          <td>{row.units}</td><td>{money(row.unitCost)}</td><td>{money(row.mark)}</td>
          <td>{row.stop === null ? '—' : money(row.stop)}</td><td>{dateText(row.markDay)}</td><td>{percent(row.mark / row.unitCost - 1)}</td>
        </tr>)}</tbody>
      </table></div>}
    </section>}
    {revision && <section className="panel model-portfolio-panel">
      <PanelHeading title="Haftalık revizyonlar" description={dateText(revision.day) + ' kapanışı · Mevcut tarama politikası'}
        actions={<select aria-label="Revizyon haftası" value={revision.week} onChange={event => setSelectedWeek(event.target.value)}>
          {revisions.map(row => <option key={row.week} value={row.week}>{dateText(row.day)}</option>)}
        </select>} />
      <p className="muted-text">Sanal açılış seansı {dateText(revision.executeDay)} · {revision.settledAt ? 'Gerçekleşmeler kaydedildi' : 'Gerçekleşme bekleniyor'}</p>
      <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="AL, TUT ve ÇIKAR kararları"><table className="fundamental-table">
        <caption>AL, TUT ve ÇIKAR kararları</caption>
        <thead><tr>{['Hisse','Karar','Önceki ağırlık','Hedef ağırlık','Gerekçe','Gerçekleşme'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{revision.decisions.map(row => {
          const fill = revision.fills.find(item => item.symbol === row.symbol)
          return <tr key={row.symbol}><th scope="row"><Link to={'/hisse/' + row.symbol}>{row.symbol}</Link></th>
            <td><Badge tone={row.action === 'AL' ? 'green' : row.action === 'ÇIKAR' ? 'red' : 'muted'}>{row.action}</Badge></td>
            <td>{percent(row.previousWeight)}</td><td>{percent(row.targetWeight)}</td><td>{row.reason}</td>
            <td>{fill?.price != null ? fill.units + ' adet · ' + money(fill.price) : fill?.reason ?? (row.action === 'TUT' ? 'Pozisyon korundu' : 'Bekleniyor')}</td>
          </tr>
        })}</tbody>
      </table></div>
      {!revision.decisions.length && <p className="muted-text">Bu hafta portföy nakitte.</p>}
      {!!revision.liquidityChecks?.length && <details className="strategy-details">
        <summary>Yeni alım likidite kontrolü · {revision.liquidityChecks.length} aday</summary>
        <ul className="strategy-facts">{revision.liquidityChecks.map(row => <li key={row.symbol}>
          <Link to={'/hisse/' + row.symbol}>{row.symbol}</Link> · {row.sample}/20 seans ·
          {' '}{row.medianTurnover === null ? 'Kapanış geçmişi eksik' :
            money(row.medianTurnover) + ' medyan işlem tutarı · ' + (row.status === 'PASSED' ? 'Eşiği geçti' : '5 milyon ₺ altında')}
        </li>)}</ul>
      </details>}
    </section>}
    {!revision && <section className="panel model-portfolio-panel">
      <PanelHeading title="Kapanıştan örnek dağılım"
        description={preview ? dateText(preview.day) + ' · Mevcut tarama puanıyla hesaplandı.' : undefined} />
      {error ? <p className="notice tone-orange" role="alert">Model portföy verisi alınamadı.</p> :
        !view ? <LoadingState text="Kapanış raporu yükleniyor…" /> :
        !preview ? <EmptyState title="Kapanış raporu bekleniyor" description="Örnek dağılım hazır olduğunda burada görünecek." /> :
        <>
          <dl className="model-portfolio-metrics">
            <div><dt>Aday</dt><dd>{preview.candidateCount}</dd></div>
            <div><dt>Örnek hisse sayısı</dt><dd>{preview.decisions.filter(row => row.targetWeight > 0).length}</dd></div>
            <div><dt>Hedef nakit</dt><dd>{percent(preview.targetCash)}</dd></div>
          </dl>
          <p className="muted-text">Örnek sınırlar · En çok {preview.rules.size} hisse · Hisse başına {percent(preview.rules.positionLimit)} · Sektör başına {percent(preview.rules.sectorLimit)}. Haftalık kayıt henüz yok.</p>
          <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Örnek kararlar ve hedef ağırlıklar">
            <table className="fundamental-table">
              <caption>Örnek kararlar ve hedef ağırlıklar</caption>
              <thead><tr><th scope="col">Hisse</th><th scope="col">Sektör</th><th scope="col">Karar</th>
                <th scope="col">Puan</th><th scope="col">Hedef ağırlık</th><th scope="col">Gerekçe</th></tr></thead>
              <tbody>{preview.decisions.map(row => <tr key={row.symbol}>
                <th scope="row"><Link to={'/hisse/' + row.symbol}>{row.symbol}</Link></th><td>{row.sector}</td>
                <td><Badge tone={row.action === 'AL' ? 'teal' : 'muted'}>{row.action}</Badge></td>
                <td>{row.score === null ? '—' : decimal(row.score)}</td><td>{percent(row.targetWeight)}</td><td>{row.reason}</td>
              </tr>)}</tbody>
            </table>
          </div>
          {!preview.decisions.length && <p className="muted-text">Bu kapanışta portföye eklenebilecek aday yok.</p>}
        </>}
    </section>}
  </div>
}
