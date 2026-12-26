import { useEffect, useState } from 'react'
import type { UsForwardRecord, UsForwardView } from '../../shared/us-market'
import { usMarketRequest } from '../data/us-market'
import { PanelHeading } from './ui'
import { UsForwardModels } from './UsForwardModels'

const time = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', dateStyle: 'short', timeStyle: 'short' })
const decimal = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 })
const fmt = (value: number | null | undefined) => value == null ? '—' : decimal.format(value)
const statuses: Record<UsForwardRecord['status'], string> = {
  OPEN: 'İzleniyor', TARGET: 'Kâr al', STOP: 'Zarar kes', SESSION_END: 'Seans sonu',
  TIMEOUT: 'Mum sınırı', NO_TRIGGER: 'Giriş yok', DATA_MISSING: 'Veri eksik',
}
const coverage: Record<UsForwardRecord['coverage'], string> = {
  PENDING: 'Bekliyor', TIMELY: 'Zamanında gözlem', LATE: 'Geç tamamlandı', INSUFFICIENT: 'Eksik arşiv',
}

export function UsForwardEvidence() {
  const [view, setView] = useState<UsForwardView>()
  const [error, setError] = useState('')
  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      try {
        const response = await usMarketRequest<UsForwardView>(undefined, undefined, 'forward')
        if (!cancelled) { setView(response); setError('') }
      } catch (failure) {
        if (!cancelled) setError(failure instanceof Error ? failure.message : 'İleri izleme arşivi okunamadı.')
      } finally {
        if (!cancelled) timer = setTimeout(() => void refresh(), 60_000)
      }
    }
    void refresh()
    return () => { cancelled = true; clearTimeout(timer) }
  }, [])

  return <section className="panel">
    <PanelHeading title="ABD Karar V2 · İleri izleme" description="Yeni AL kurulumları için aynı seans içinde sanal limitli giriş ölçümü." />
    <div className="settings-body">
      {(error || view?.error) && <p role="status">{error || view?.error}</p>}
      {view ? <>
        <p>{view.rule.version} · Pozisyonda en çok {view.rule.maxHoldBars} mum · Her yönde {view.rule.commissionBps} bp komisyon
          {' ve '}{view.rule.slippageBps} bp kayma varsayımı</p>
        <p>Son 90 gün · Zamanında sanal kapanış {view.totals.timely} · İzlenen {view.totals.pending}
          {' · Geç tamamlanan '}{view.totals.late}{' · Eksik veri '}{view.totals.insufficient}{' · Giriş oluşmayan '}{view.totals.noTrigger}</p>
        {!!view.cohorts.length && <>
          <h3>Zamanında tamamlanan örnekler</h3>
          <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Zamanında tamamlanan örnekler"><table className="fundamental-table">
            <thead><tr><th scope="col">Strateji ve sürümler</th><th scope="col">Akış</th><th scope="col">Örnek / seans</th>
              <th scope="col">Başarı</th><th scope="col">Ortalama net R</th><th scope="col">İhtiyatlı stop</th></tr></thead>
            <tbody>{view.cohorts.map(row => <tr key={row.id}>
              <th scope="row">{row.strategy}<span>{row.strategyVersion}</span><span>{row.decisionVersion} · {row.policyVersion}</span><span>{row.ruleVersion}</span></th>
              <td>{row.feed.toUpperCase()}</td><td>{row.sample} / {row.sessions}</td>
              <td>%{fmt(row.winPercent)}</td><td>{fmt(row.meanNetR)}</td><td>{row.conservativeStops}</td>
            </tr>)}</tbody>
          </table></div>
        </>}
        <UsForwardModels cohorts={view.cohorts} />
        <h3>Birleşik puan ve piyasa bağlamı · Gölge mod</h3>
        <p>Yalnız zamanında kapanan yeni sanal AL işlemleri; teknik ve birleşik puan aynı örneklemde karşılaştırılır.
          80/100 pilot ayrım eşiği, sonuçlar tanısaldır; emir koşullarını değiştirmez.</p>
        {view.shadowComparison?.length ? view.shadowComparison.map((group, index) => <details key={index}>
          <summary>{group.cohort.strategy} · {group.cohort.feed.toUpperCase()} · {group.sample} örnek / {group.sessions} seans
            {group.sample < 30 || group.sessions < 10 ? ' · Örnek yetersiz' : ' · Tanısal karşılaştırma'}</summary>
          <p>{group.cohort.strategyVersion} · {group.cohort.decisionVersion} · {group.cohort.policyVersion} · {group.combinedVersion}</p>
          <table className="fundamental-table"><thead><tr><th>Grup</th><th>Örnek</th><th>Başarı %</th><th>Ortalama net R</th></tr></thead>
            <tbody>{([['Teknik ≥80', group.technicalHigh], ['Teknik <80', group.technicalLow],
              ['Birleşik ≥80', group.combinedHigh], ['Birleşik <80', group.combinedLow],
              ['Piyasa alım lehine', group.marketOn], ['Piyasa riskli', group.marketOff], ['Piyasa karışık', group.marketMixed]] as const).map(([label, item]) =>
                <tr key={label}><th>{label}</th><td>{item.sample}</td><td>{fmt(item.winPercent)}</td><td>{fmt(item.meanNetR)}</td></tr>)}</tbody></table>
        </details>) : <p>Henüz karşılaştırılabilir gölge mod kapanışı yok.</p>}
        {view.records.length ? <>
          <h3>Son {view.records.length} kurulum</h3>
          <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Son kurulumlar"><table className="fundamental-table">
            <thead><tr><th scope="col">Sembol ve yayın</th><th scope="col">Giriş / stop / hedef (USD)</th><th scope="col">Sonuç</th>
              <th scope="col">Net R / SPY</th><th scope="col">Gözlem zamanı</th></tr></thead>
            <tbody>{view.records.map(row => <tr key={row.id}>
              <th scope="row">{row.symbol}<span>{stamp(row.publishedAt)} · {row.feed.toUpperCase()}</span></th>
              <td>{fmt(row.entry)} / {fmt(row.stop)} / {fmt(row.target)}</td>
              <td>{statuses[row.status]}<span>{coverage[row.coverage]}</span><span>{row.outcome?.detail}</span></td>
              <td>{fmt(row.outcome?.netR)} / {row.outcome?.benchmarkPercent == null ? '—' : '%' + fmt(row.outcome.benchmarkPercent)}</td>
              <td>{row.outcome?.outcomeObservedAt ? stamp(row.outcome.outcomeObservedAt) : '—'}
                {row.outcome?.exitAt && <span>Mum kapanışı {stamp(row.outcome.exitAt)}</span>}</td>
            </tr>)}</tbody>
          </table></div>
        </> : <p>İlk uygun AL kurulumu bekleniyor.</p>}
      </> : !error && <p role="status">İleri izleme kayıtları yükleniyor…</p>}
    </div>
  </section>
}

function stamp(value: string) { return time.format(new Date(value)) }
