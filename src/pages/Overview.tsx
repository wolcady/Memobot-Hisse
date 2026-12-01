import { CalendarClock, ListChecks } from 'lucide-react'
import { Link } from 'react-router-dom'
import { monitorRules } from '../../shared/monitor'
import { BulletinMarketView, BulletinPanel } from '../components/BulletinPanel'
import { EvaluationTable, ReportList, WatchCandidateTable } from '../components/MonitorReports'
import { Badge, EmptyState, LoadingState, PageHeader, PanelHeading } from '../components/ui'
import { dateText, decimal, shortTime, timeText } from '../data/format'
import { monitorStatus } from '../data/monitor'
import { useWorkspace } from '../workspace'

export function Overview() {
  const { monitor } = useWorkspace()
  const { view, unavailable } = monitor
  const status = view && monitorStatus[view.status]
  const coverage = view?.coverage
  const prepared = view?.preparedCoverage
  const session = view?.session
  const changes = view?.reports.find((report) => report.entries.length > 0 || report.exits.length > 0)

  return (
    <div className="page-stack monitor-page">
      <PageHeader title="Otomatik BIST 100 Taraması" description={'Seans içinde ' + monitorRules.scanMinutes + ' dakikada bir teknik ve temel tarama.'}
        actions={unavailable ? <Badge tone="red" dot>Yerel bağlantı kesildi</Badge> :
          status ? <Badge tone={status.tone} dot>{status.label}</Badge> : undefined} />
      <section className="panel fundamental-panel">
        <PanelHeading title="BIST 100 Teknik Analiz Yorumu" description="Osmanlı Yatırım günlük bülteni" />
        <div className="fundamental-body">
          {view?.marketContext?.market ? <BulletinMarketView context={view.marketContext} /> :
            <p>Bugünün doğrulanmış teknik yorumu bekleniyor.</p>}
        </div>
      </section>
      <section className="panel fundamental-panel">
        <PanelHeading title="Tarama durumu" description={session ? dateText(session.date) + (session.halfDay ? ' · Yarım seans' : ' · BIST seansı') : 'İstanbul saati'} />
        <div className="fundamental-body">
          {!view && !unavailable && <LoadingState text="Tarama durumu yükleniyor…" />}
          {unavailable && <p className="notice tone-orange" role="status">Tarama durumuna ulaşılamadı.{view && ' Son alınan kayıtlar gösteriliyor.'}</p>}
          {view && <>
            <p>{status?.detail}</p>
            <dl className="fundamental-scores">
              <div><dt>Son tarama</dt><dd>{shortTime(view.lastScanAt ?? undefined)}</dd></div>
              <div><dt>Sonraki tarama</dt><dd>{shortTime(view.nextScanAt ?? view.retryAt ?? undefined)}</dd></div>
              <div><dt>Hisse kapsamı</dt><dd>{coverage ? coverage.evaluated + '/' + coverage.total : '—'}</dd></div>
              <div><dt>Fiyat kaynağı</dt><dd>{view.source}{view.delayMinutes !== null && ' · ≈' + view.delayMinutes + ' dk gecikmeli'}</dd></div>
              <div><dt>Mali tablolar</dt><dd>{view.fundamentalSource}</dd></div>
            </dl>
            {prepared && view.preparedThrough && <p>
              {dateText(view.preparedThrough)} kapanışıyla hazırlık · {prepared.evaluated}/{prepared.total} hisse hazır ·
              {' '}Temel puan {prepared.fundamentals}/{prepared.total} · Temeli geçenlerde teknik hazırlık {prepared.technical}/{prepared.fundamentalPassed}
            </p>}
            {coverage && <p>Temel puan {coverage.fundamentals}/{coverage.total} ·
              {' '}Teknik değerlendirme {coverage.technical}/{coverage.fundamentalPassed ?? coverage.total}</p>}
            {coverage && coverage.missing.length > 0 && <details className="fundamental-details">
              <summary>Değerlendirme verisi eksik hisseler</summary><p>{coverage.missing.join(', ')}</p>
            </details>}
          </>}
        </div>
      </section>

      <section className="panel fundamental-panel">
        <PanelHeading title={view?.status === 'CLOSED' ? 'Son seansın alım adayları' : 'Alım adayları'}
          actions={view?.coverage ? <Badge tone="teal">{view.candidates.length} aday</Badge> : undefined} />
        <div className="fundamental-body">
          {changes && (
            <div className="monitor-changes">
              <div><strong>Son liste değişikliği</strong><time dateTime={changes.publishedAt}>{shortTime(changes.publishedAt)}</time></div>
              {changes.entries.length > 0 && <div><strong>Girenler</strong><span>{changes.entries.map(({ symbol }) => symbol).join(', ')}</span></div>}
              {changes.exits.length > 0 && <div><strong>Çıkanlar</strong><span>{changes.exits.map(({ symbol }) => symbol).join(', ')}</span></div>}
            </div>
          )}
          {view?.candidates.length ? <>
            <p>Alım tetiği, zarar kes ve satım hedefi izleme seviyeleridir.</p>
            <WatchCandidateTable candidates={view.candidates} />
          </> : <EmptyState compact icon={ListChecks}
            title={view?.coverage?.evaluated ? 'Filtreleri geçen aday yok' : 'İlk değerlendirme bekleniyor'}
            description={view?.coverage?.evaluated ? 'Liste sonraki taramada yeniden değerlendirilecek.' : 'Değerlendirilebilen ilk hisseler tarama başlayınca görünür.'} />}
          <details className="fundamental-details">
            <summary>Puan ve liste ölçütleri</summary>
            <p>Temel puan en az {monitorRules.fundamentalMin}, teknik puan en az {monitorRules.technicalMin} ve birleşik puan en az {monitorRules.combinedMin} olmalı.</p>
            <p>Birleşik puanın %{monitorRules.fundamentalWeight * 100}’ı temel, %{monitorRules.technicalWeight * 100}’ı teknik puandan gelir. Aynı günün doğrulanmış Osmanlı bülteni görüşü birleşik puana en fazla 5 puan ekler veya çıkarır.</p>
            <p>Tarama, pozitif kâr ve öz kaynak ile <Link to="/temel-stratejiler" className="text-link">Temel Stratejiler</Link> puanını değerlendirir. Temel filtreyi geçen hisseler teknik aşamaya girer.</p>
            <p>Teknik puan EMA ve RSI koşullarını değerlendirir. Kapanmış günlük veya haftalık mumda en az bir <Link to="/teknik-stratejiler" className="text-link">Teknik Strateji</Link> alım koşulu 40 puan getirir ve adaylık için gereklidir.</p>
            <p>Alım tetiği taramadaki fiyattır. Zarar kes bu seviyenin {decimal(monitorRules.atrStop)} ATR14 altında, satım hedefi ilk risk mesafesinin {monitorRules.targetR} katı yukarıdadır.</p>
          </details>
          {view && view.evaluations.length > 0 && <details className="fundamental-details">
            <summary>Tüm hisse değerlendirmeleri ({view.evaluations.length})</summary>
            <EvaluationTable evaluations={view.evaluations} />
          </details>}
        </div>
      </section>

      <section className="panel fundamental-panel">
        <PanelHeading title="Seans raporları" actions={<Link to="/bildirimler" className="text-link">Tüm raporlar</Link>} />
        <div className="fundamental-body">
          <p className="monitor-schedule">
            <CalendarClock size={15} aria-hidden="true" />
            {session ? <>Açılış öncesi {timeText(session.preOpenAt)} · Sürekli işlemler {timeText(session.openAt)}–{timeText(session.continuousEndAt)} · Seans sonu {timeText(session.closeAt)}</> :
              <>Sürekli işlemlerden 20 dakika önce açılış öncesi raporu hazırlanır.</>}
          </p>
          <ReportList reports={view?.reports.slice(0, 4) ?? []} preview />
        </div>
      </section>
      <BulletinPanel />
    </div>
  )
}
