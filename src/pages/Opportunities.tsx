import { BookmarkCheck, BookmarkPlus, ListFilter } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { opportunitiesPath } from '../../shared/opportunities'
import type { OpportunityPeriod, OpportunityReport, OpportunitySignal, OpportunityView } from '../../shared/opportunities'
import { Badge, EmptyState, LoadingState, PageHeader, PanelHeading, PeriodToggle, Select } from '../components/ui'
import { change, dateText, decimal, number, periodLabels, shortTime } from '../data/format'
import { useWorkspace } from '../workspace'

const signalNames: Record<OpportunitySignal, string> = {
  breakout: 'Kanal kırılımı', volume: 'Hacimli yükseliş',
}

const signalOptions = [
  { value: 'all' as const, label: 'Tüm adaylar' },
  { value: 'breakout' as const, label: signalNames.breakout },
  { value: 'volume' as const, label: signalNames.volume },
]

const notices: Partial<Record<OpportunityView['status'], string>> = {
  PARTIAL: 'Son tarama eksik kapsamla tamamlandı.',
  STALE: 'Gösterilen fiyatlar önceki kapanış taramasına ait.',
  RATE_LIMITED: 'Kaynağın istek sınırına ulaşıldı. Birkaç dakika sonra tekrar deneyebilirsin.',
  ACCESS_DENIED: 'Veri kaynağı bu isteğe erişim vermedi.',
  SOURCE_UNAVAILABLE: 'Veri kaynağına ulaşılamadı.',
  RUNTIME_MISSING: 'borsapy ortamı bulunamadı. Paket klasöründeki Borsapy-Kur.cmd dosyasını çalıştır.',
  NO_DATA: 'Tarama için yeterli kapanmış fiyat ve hacim verisi alınamadı.',
  SCHEMA_ERROR: 'Kaynağın gönderdiği veriler doğrulanamadı.',
  BUSY: 'Başka bir sorgu sürüyor. Tamamlandığında tekrar deneyebilirsin.',
  STORAGE_ERROR: 'Liste dosyasını okurken veya kaydederken bir sorun oluştu.',
}

function Criteria({ report }: { report?: OpportunityReport | null }) {
  return <details className="strategy-details opportunity-criteria">
    <summary>Ölçütler ve veri kaynağı</summary>
    <p><strong>Kanal kırılımı</strong> için kapanış fiyatı önceki 20 dönemin en yüksek fiyatını aşmalıdır.</p>
    <p><strong>Hacimli yükseliş</strong> için kapanış önceki kapanıştan yüksek ve işlem hacmi önceki 20 dönemin ortalamasının en az 1,5 katı olmalıdır.</p>
    <p>İki ölçütü birlikte karşılayan hisseler önce gelir. Eşitlikte hacim katına, ardından hisse koduna göre sıralanır.</p>
    <p>Fiyatlar borsapy üzerinden TradingView’den gelir ve bölünmeye göre düzeltilmiştir. Yalnızca kapanmış dönemler karşılaştırılır. Haftalık fiyatlar ve lot hacimleri tamamlanmış haftanın günlük mumlarından hesaplanır.</p>
    {report && <p>{report.listSource === 'borsapy'
      ? 'BIST 100 üyeleri ' + dateText(report.referenceDate) + ' tarihinde borsapy ile sorgulandı.'
      : dateText(report.referenceDate) + ' tarihli kayıtlı BIST 100 üye listesi kullanıldı.'}
      {' '}{report.checked} hisse sorgulandı.</p>}
  </details>
}

export function Opportunities() {
  const { activeWatchlist, toggleWatch } = useWorkspace()
  const [params, setParams] = useSearchParams()
  const period: OpportunityPeriod = params.get('period') === 'weekly' ? 'weekly' : 'daily'
  const [filter, setFilter] = useState<'all' | OpportunitySignal>('all')
  const [view, setView] = useState<OpportunityView>()
  const [connectionError, setConnectionError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    fetch(opportunitiesPath, {
      cache: 'no-store', headers: { Accept: 'application/json' },
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
    }).then(async (response) => {
      if (!response.ok) throw new Error()
      const data = await response.json() as OpportunityView
      if (!data || typeof data.status !== 'string' || !('report' in data)) throw new Error()
      if (!controller.signal.aborted) setView(data)
    }).catch(() => {
      if (!controller.signal.aborted) setConnectionError('Kaydedilmiş kapanış taramasına ulaşılamadı.')
    })
    return () => controller.abort()
  }, [])

  const report = view?.report
  const list = report?.periods[period]
  const rows = list?.rows.filter(row => filter === 'all' || row.signals.includes(filter)) ?? []
  const retained = report && (view?.retained || Boolean(connectionError))
  const completePeriod = view?.status === 'PARTIAL' && !retained && report?.listSource === 'borsapy' && list?.covered === report.total
  const notice = connectionError || (view && !completePeriod && notices[view.status])
  const frame = period === 'daily' ? '1d' : '1w'

  return <div className="page-stack opportunity-page">
    <PageHeader title="Kayıtlı Kapanış Listeleri" description="BIST 100 için önceki günlük ve haftalık kapanış taramasını incele."
      actions={<Link className="button secondary" to="/">Otomatik taramaya dön</Link>} />
    <section className="panel fundamental-panel" aria-label="BIST 100 fırsat listesi">
      <PanelHeading title={periodLabels[period] + ' izleme adayları'} description="BIST 100 · borsapy / TradingView"
        actions={<PeriodToggle value={period} onChange={value => setParams({ period: value }, { replace: true })} />} />
      <div className="fundamental-body">
        {!view && !connectionError && <LoadingState text="Kaydedilmiş liste açılıyor…" />}
        {(notice || retained) && <p className="opportunity-notice" role="status">{notice}{retained && ' Aşağıda önceki kayıtlı liste gösteriliyor.'}</p>}
        {!report && view?.status === 'EMPTY' && <EmptyState compact icon={ListFilter} title="Kayıtlı kapanış listesi yok" />}
        {report && list && <>
          <dl className="fundamental-scores">
            <div><dt>{period === 'daily' ? 'Seans kapanışı' : 'Haftanın son kapanışı'}</dt><dd>{list.date ? dateText(list.date) : '—'}</dd></div>
            <div><dt>Değerlendirilen</dt><dd className="mono">{list.covered}/{report.total}</dd></div>
            <div><dt>İzleme adayı</dt><dd className="mono">{list.rows.length}</dd></div>
            <div><dt>Tarama zamanı</dt><dd><time dateTime={report.fetchedAt} title={dateText(report.fetchedAt)}>{shortTime(report.fetchedAt)}</time></dd></div>
          </dl>
          {list.rows.length > 0 && <div className="opportunity-filters">
            <Select label="Listeye giriş nedeni" value={filter} onChange={setFilter} options={signalOptions} />
            {filter !== 'all' && <span>{rows.length} / {list.rows.length} aday</span>}
          </div>}
          {rows.length > 0 ? <div className="fundamental-table-wrap opportunity-table" role="region" tabIndex={0} aria-label={periodLabels[period] + ' fırsat tablosu'}>
            <table className="fundamental-table"><thead><tr>
              <th scope="col">Hisse</th><th scope="col">Listeye giriş nedeni</th><th scope="col">Kapanış (TL)</th>
              <th scope="col">Değişim</th><th scope="col">Önceki 20 {period === 'daily' ? 'günün' : 'haftanın'} zirvesi (TL)</th>
              <th scope="col">Hacim / ortalama</th><th scope="col">İzleme listem</th>
            </tr></thead><tbody>{rows.map(row => {
              const watching = activeWatchlist.symbols.includes(row.symbol)
              return <tr key={row.symbol}>
                <th scope="row"><Link className="text-link" to={'/fiyatlar?' + new URLSearchParams({ symbol: row.symbol, frame })}>{row.symbol}</Link></th>
                <td><div className="opportunity-signals">{row.signals.map(signal => <Badge key={signal}
                  tone={signal === 'breakout' ? 'teal' : 'blue'}>{signalNames[signal]}</Badge>)}</div></td>
                <td className="mono">{number(row.close)}</td>
                <td className="mono" title={'Önceki kapanış ' + number(row.previousClose) + ' TL'}>{change((row.close / row.previousClose - 1) * 100)}</td>
                <td className="mono">{number(row.priorHigh)}</td><td className="mono">{decimal(row.volumeRatio)}×</td>
                <td><button type="button" className="button secondary small" aria-pressed={watching}
                  aria-label={row.symbol + ' · ' + activeWatchlist.name + ' listesinde takip'}
                  title={activeWatchlist.name} onClick={() => toggleWatch(row.symbol)}>
                  {watching ? <BookmarkCheck size={14} /> : <BookmarkPlus size={14} />}{watching ? 'Takipte' : 'Takibe al'}
                </button></td>
              </tr>
            })}</tbody></table>
          </div> : <EmptyState compact icon={ListFilter}
            title={!list.covered ? 'Bu dönemde değerlendirilebilen hisse yok' : list.rows.length ? 'Seçilen ölçüte uyan aday yok' : 'Bu dönemde ölçütlere uyan aday yok'}
            description={list.rows.length ? 'Tüm adayları görmek için nedeni değiştirebilirsin.' : undefined} />}
          {list.missing.length > 0 && <details className="strategy-details">
            <summary>Değerlendirme dışında kalan {list.missing.length} hisse</summary>
            <p>Bu dönem için doğrulanmış kapanışı, hacmi veya yeterli dönem geçmişi eksik olan hisseler.</p>
            <p>{list.missing.join(', ')}</p>
          </details>}
        </>}
        <Criteria report={report} />
      </div>
    </section>
  </div>
}
