import { ArrowDownLeft, ArrowUpRight, FileText, ListChecks } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { MonitorIssuerActivity, MonitorCandidate, MonitorEvaluation, MonitorOutcome, MonitorReport, MonitorReportKind } from '../../shared/monitor'
import { change, dateText, decimal, number, shortTime } from '../data/format'
import type { Tone } from '../data/types'
import { Badge, EmptyState } from './ui'
import { BulletinMarketView } from './BulletinPanel'

export const reportKinds: Record<MonitorReportKind, { label: string; tone: Tone }> = {
  PREOPEN: { label: 'Açılış öncesi', tone: 'blue' },
  OPEN_SESSION: { label: 'Seans taraması', tone: 'teal' },
  HOURLY: { label: 'Saatlik özet (arşiv)', tone: 'purple' },
  SCAN: { label: '15 dk tarama', tone: 'teal' },
  OPPORTUNITY: { label: 'Liste değişikliği', tone: 'orange' },
  CLOSE: { label: 'Kapanış raporu', tone: 'green' },
  WEEKLY: { label: 'Haftalık rapor', tone: 'blue' },
}

const outcomeLabels: Record<MonitorOutcome['status'], string> = {
  PENDING: 'Tetik bekleniyor', NO_TRIGGER: 'Tetik gözlenmedi', DATA_MISSING: 'Veri eksik',
  TARGET_SEEN: 'Hedef görüldü', STOP_SEEN: 'Zarar kes görüldü', AT_CLOSE: 'Kapanış ölçüldü',
}

const price = (value: number | null) => value === null ? '—' : number(value) + ' ₺'
const score = (value: number | null) => value === null ? '—' : decimal(value)
const bulletinPoints = (value: number) => (value > 0 ? '+' : '') + decimal(value) + ' puan'

const results: Record<MonitorEvaluation['result'], { label: string; tone: Tone }> = {
  MATCH: { label: 'Alım adayı', tone: 'green' },
  REJECTED: { label: 'Filtre dışı', tone: 'muted' },
  UNAVAILABLE: { label: 'Veri eksik', tone: 'orange' },
}

function IssuerActivity({ activity }: { activity: MonitorIssuerActivity }) {
  return <span>Net {number(Math.abs(activity.netShares))} pay {activity.netShares > 0 ? 'geri alım' : 'satım'} ·
    ort. {number(activity.averagePrice)} TL · temel {bulletinPoints(activity.points)}</span>
}

export function EvaluationTable({ evaluations }: { evaluations: MonitorEvaluation[] }) {
  return (
    <div className="fundamental-table-wrap monitor-table-wrap" role="region" aria-label="BIST 100 filtre sonuçları" tabIndex={0}>
      <table className="fundamental-table monitor-evaluation-table">
        <thead><tr>
          <th scope="col">Hisse</th><th scope="col">Temel</th><th scope="col">Teknik</th><th scope="col">Birleşik</th>
          <th scope="col">Filtre sonucu</th><th scope="col">Gerekçe</th>
        </tr></thead>
        <tbody>{evaluations.map((item) => (
          <tr key={item.symbol}>
            <th scope="row"><Link className="text-link" to={'/hisse/' + item.symbol}>{item.symbol}</Link><span>{item.name}</span></th>
            <td className="mono">{score(item.fundamentalScore)}</td><td className="mono">{score(item.technicalScore)}</td>
            <td className="mono">{score(item.combinedScore)}{item.bulletin &&
              <span>Osmanlı {item.bulletin.opinion} · {bulletinPoints(item.bulletin.points)}</span>}</td>
            <td><Badge tone={results[item.result].tone}>{results[item.result].label}</Badge></td>
            <td>{item.reason}{item.issuerActivity && <p><IssuerActivity activity={item.issuerActivity} /></p>}{item.financialReason && <details className="monitor-reasons">
              <summary>Temel puan gerekçesi</summary><p>{item.financialReason}</p>
              {item.financialRefreshed === false && <p>Son doğrulanmış mali tablo kullanıldı.</p>}
            </details>}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  )
}

export function WatchCandidateTable({ candidates }: { candidates: MonitorCandidate[] }) {
  return (
    <div className="fundamental-table-wrap monitor-table-wrap" role="region" aria-label="Alım adaylarının puanları ve seviyeleri" tabIndex={0}>
      <table className="fundamental-table monitor-table">
        <thead><tr>
          <th scope="col">Hisse</th><th scope="col">Temel</th><th scope="col">Teknik</th><th scope="col">Birleşik</th>
          <th scope="col">Kaynak fiyatı</th><th scope="col">Alım tetiği</th><th scope="col">Zarar kes</th><th scope="col">Satım hedefi</th>
        </tr></thead>
        <tbody>{candidates.map((candidate) => (
          <tr key={candidate.symbol}>
            <th scope="row">
              <Link className="text-link" to={'/hisse/' + candidate.symbol}>{candidate.symbol}</Link>
              {candidate.name && <span>{candidate.name}</span>}
              {candidate.reasons.length > 0 && <details className="monitor-reasons">
                <summary>Gerekçe</summary>
                <ul>{candidate.reasons.map((reason, index) => <li key={index}>{reason}</li>)}</ul>
              </details>}
            </th>
            <td><strong className="mono">{decimal(candidate.fundamentalScore)}</strong><span>{candidate.fundamentalQuarter}</span>
              {candidate.issuerActivity && <IssuerActivity activity={candidate.issuerActivity} />}</td>
            <td className="mono">{decimal(candidate.technicalScore)}</td>
            <td className="mono"><strong>{decimal(candidate.combinedScore)}</strong>{candidate.bulletin &&
              <span>Osmanlı {candidate.bulletin.opinion} · {bulletinPoints(candidate.bulletin.points)}</span>}</td>
            <td><strong className="mono">{price(candidate.price)}</strong><span>{shortTime(candidate.priceAt)}</span></td>
            <td className="mono">{price(candidate.entry)}</td>
            <td className="mono">{price(candidate.stop)}</td>
            <td className="mono">{price(candidate.target)}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  )
}

function OutcomeTable({ outcomes }: { outcomes: MonitorOutcome[] }) {
  return (
    <div className="fundamental-table-wrap monitor-table-wrap" role="region" aria-label="Kapanışta ölçülen fırsat sonuçları" tabIndex={0}>
      <table className="fundamental-table monitor-table">
        <thead><tr>
          <th scope="col">Hisse</th><th scope="col">Yayın</th><th scope="col">Alım tetiği</th><th scope="col">Model girişi</th>
          <th scope="col">Kapanış</th><th scope="col">Fark (TL/pay)</th><th scope="col">Getiri</th><th scope="col">Durum</th>
        </tr></thead>
        <tbody>{outcomes.map((outcome) => (
          <tr key={outcome.symbol + '/' + outcome.publishedAt}>
            <th scope="row"><Link className="text-link" to={'/hisse/' + outcome.symbol}>{outcome.symbol}</Link></th>
            <td><time dateTime={outcome.publishedAt}>{shortTime(outcome.publishedAt)}</time></td>
            <td className="mono">{price(outcome.entryLevel)}</td>
            <td className="mono">{price(outcome.modelEntry)}
              {outcome.activatedAt && <span>{shortTime(outcome.activatedAt)}</span>}</td>
            <td className="mono">{price(outcome.close)}{outcome.observedAt && <span>{shortTime(outcome.observedAt)}</span>}</td>
            <td className="mono">{outcome.close === null || outcome.modelEntry === null ? '—' : number(outcome.close - outcome.modelEntry)}</td>
            <td className="mono"><span className={outcome.returnPercent === null ? '' : outcome.returnPercent < 0 ? 'negative' :
              outcome.returnPercent > 0 ? 'positive' : ''}>{outcome.returnPercent === null ? '—' : change(outcome.returnPercent)}</span></td>
            <td>{outcomeLabels[outcome.status]}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  )
}

export function ReportList({ reports, preview = false }: { reports: MonitorReport[]; preview?: boolean }) {
  if (!reports.length) return <EmptyState icon={FileText} compact title="Rapor kaydı bekleniyor"
    description="Seansa ait ilk rapor hazır olduğunda burada görünür." />
  const ordered = [...reports].sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
  return (
    <div className="monitor-feed">
      {ordered.map((item, index) => {
        const kind = reportKinds[item.kind]
        const returns = item.outcomes.filter((outcome) => outcome.returnPercent !== null)
        const gains = returns.filter((outcome) => (outcome.returnPercent ?? 0) > 0).length
        const losses = returns.filter((outcome) => (outcome.returnPercent ?? 0) < 0).length
        const measuresOutcomes = item.kind === 'CLOSE' || item.kind === 'WEEKLY'
        return (
          <details key={item.id} className="monitor-report" open={preview && index === 0 ? true : undefined}>
            <summary className="monitor-report-summary">
              <Badge tone={kind.tone}>{kind.label}</Badge>
              <span className="monitor-report-counts">
                <span>{item.entries.length} giriş · {item.exits.length} çıkış</span>
                <span>{item.activeCount} aktif · {item.coverage.evaluated}/{item.coverage.total} değerlendirildi</span>
              </span>
              <time dateTime={item.publishedAt}>{shortTime(item.publishedAt)}</time>
            </summary>
            <div className="monitor-report-body">
              <p>{dateText(item.sessionDate)} seansı{item.dataAt && ' · Fiyat verisi ' + shortTime(item.dataAt)}</p>
              {item.marketContext && <BulletinMarketView context={item.marketContext} />}
              {Boolean(item.issuerUpdates?.length) && <>
                <h3>Geri alım ve satımın temel puana etkisi</h3>
                <ul>{item.issuerUpdates?.map(row => <li key={row.symbol}>
                  <strong>{row.symbol}</strong> · <IssuerActivity activity={row} />
                </li>)}</ul>
              </>}
              {item.financialRefreshed !== undefined && <p>Güncel mali tablosu doğrulanan {item.financialRefreshed}/{item.coverage.total} hisse</p>}
              {Boolean(item.financialUpdates?.length) && <>
                <h3>Mali tablo güncellemeleri</h3>
                <ul>{item.financialUpdates?.map(update => <li key={update.symbol}>
                  <strong>{update.symbol} · {decimal(update.previousScore)} → {decimal(update.score)}</strong>
                  <span> {update.previousPeriodEnd} → {update.periodEnd}. {update.reason}</span>
                </li>)}</ul>
              </>}
              {Boolean(item.bulletinUpdates?.length) && <>
                <h3>Osmanlı bülteni puan katkısı</h3>
                <ul>{item.bulletinUpdates?.map(row => <li key={row.symbol}>
                  <strong>{row.symbol}</strong> · {row.opinion} · {bulletinPoints(row.points)}
                </li>)}</ul>
              </>}
              {item.entries.length > 0 && <>
                <h3><ArrowUpRight size={15} aria-hidden="true" /> Listeye girenler</h3>
                <WatchCandidateTable candidates={item.entries} />
              </>}
              {item.exits.length > 0 && <>
                <h3><ArrowDownLeft size={15} aria-hidden="true" /> Listeden çıkanlar</h3>
                <ul className="monitor-exits">{item.exits.map((row) => (
                  <li key={row.symbol + '/' + row.at}>
                    <Link className="text-link" to={'/hisse/' + row.symbol}>{row.symbol}</Link>
                    <span>{row.reason}</span>
                    <time dateTime={row.at}>{shortTime(row.at)}</time>
                  </li>
                ))}</ul>
              </>}
              {!item.entries.length && !item.exits.length && <p><ListChecks size={14} aria-hidden="true" /> Liste değişimi kaydedilmedi.</p>}
              {item.candidates.length > 0 && <details className="fundamental-details">
                <summary>Rapor anındaki alım adayları ({item.candidates.length})</summary>
                <WatchCandidateTable candidates={item.candidates} />
              </details>}
              {measuresOutcomes && (
                <div className="monitor-performance">
                  <h3>Fırsatların kapanış sonucu</h3>
                  <p>{gains} artıda · {losses} ekside · {returns.length - gains - losses} değişimsiz · {item.outcomes.length - returns.length} ölçülemedi</p>
                  <p>Yüzdeler tetik sonrasında gözlenen model fiyatını günün kapanışıyla karşılaştırır. Komisyon ve kayma hariçtir.</p>
                  {item.outcomes.length > 0 && <OutcomeTable outcomes={item.outcomes} />}
                </div>
              )}
            </div>
          </details>
        )
      })}
    </div>
  )
}
