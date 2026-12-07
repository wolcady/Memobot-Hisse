import { ArrowDownLeft, ArrowUpRight, FileText, ListChecks } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { priceZoneLabels } from '../../shared/monitor'
import type { MonitorIssuerActivity, MonitorCandidate, MonitorEvaluation, MonitorInstrument, MonitorOutcome, MonitorReport, MonitorReportKind, PriceContext, PriceZone } from '../../shared/monitor'
import { change, dateText, decimal, number, shortTime } from '../data/format'
import type { Tone } from '../data/types'
import { Badge, EmptyState, Select } from './ui'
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
  TARGET_SEEN: 'Hedef görüldü', STOP_SEEN: 'Zarar kes görüldü', AT_CLOSE: 'Kapanış ölçüldü', CANCELLED: 'İptal',
}

const price = (value: number | null) => value === null ? '—' : number(value) + ' ₺'
const score = (value: number | null) => value === null ? '—' : decimal(value)
const bulletinPoints = (value: number) => (value > 0 ? '+' : '') + decimal(value) + ' puan'

const results: Record<MonitorEvaluation['result'], { label: string; tone: Tone }> = {
  MATCH: { label: 'Alım adayı', tone: 'green' },
  REJECTED: { label: 'Filtre dışı', tone: 'muted' },
  UNAVAILABLE: { label: 'Veri eksik', tone: 'orange' },
}

const zoneTones: Record<PriceZone, Tone> = {
  BREAKOUT: 'green', EXTENDED: 'red', AT_HIGH: 'orange', BELOW_HIGH: 'teal', MID: 'muted', LOW_RANGE: 'blue', FALLING_KNIFE: 'red',
}

/** 52 haftalık konum ve uzama özeti; vetolar gölge modda uyarı olarak gösterilir. */
export function PriceContextCell({ context }: { context?: PriceContext }) {
  if (!context) return <>—</>
  return <>
    <Badge tone={zoneTones[context.zone]}>{priceZoneLabels[context.zone]}</Badge>
    <span>Zirveye %{decimal(Math.round((1 - context.pth) * 1000) / 10)} · EMA20 {context.extensionAtr >= 0 ? '+' : ''}{decimal(context.extensionAtr)} ATR</span>
    {context.vetoes.length > 0 && <details className="monitor-reasons">
      <summary className="negative">{context.vetoes.length} uyarı</summary>
      <ul>{context.vetoes.map((veto, index) => <li key={index}>{veto}</li>)}</ul>
    </details>}
  </>
}

function IssuerActivity({ activity }: { activity: MonitorIssuerActivity }) {
  return <span>Net {number(Math.abs(activity.netShares))} pay {activity.netShares > 0 ? 'geri alım' : 'satım'} ·
    ort. {number(activity.averagePrice)} TL · temel {bulletinPoints(activity.points)}</span>
}

export function EvaluationTable({ evaluations, universe }: { evaluations: MonitorEvaluation[]; universe?: MonitorInstrument[] }) {
  const [sector, setSector] = useState('')
  const instruments = universe ?? evaluations
  const sectors = [...new Set(instruments.flatMap(row => row.sector ? [row.sector] : []))].sort((a, b) => a.localeCompare(b, 'tr'))
  const scores = new Map(evaluations.map(row => [row.symbol, row]))
  const rows = sector ? instruments.filter(row => row.sector === sector) : instruments
  return (<>
    {sectors.length > 0 && <Select value={sector} onChange={setSector} label="Sektöre göre filtrele"
      options={[{ value: '', label: 'Tüm sektörler' }, ...sectors.map(label => ({ value: label, label }))]} />}
    <div className="fundamental-table-wrap monitor-table-wrap" role="region" aria-label="BIST Tüm filtre sonuçları" tabIndex={0}>
      <table className="fundamental-table monitor-evaluation-table">
        <thead><tr>
          <th scope="col">Hisse</th><th scope="col">Temel</th><th scope="col">Teknik</th><th scope="col">Birleşik</th>
          <th scope="col">Filtre sonucu</th><th scope="col">Gerekçe</th>
        </tr></thead>
        <tbody>{rows.map((instrument) => {
          const item = scores.get(instrument.symbol)
          return (
            <tr key={instrument.symbol}>
              <th scope="row"><Link className="text-link" to={'/hisse/' + instrument.symbol}>{instrument.symbol}</Link>
                <span>{instrument.name}</span>
                {instrument.sector && <Badge tone="muted">{instrument.sector}</Badge>}
              </th>
              <td className="mono">{score(item?.fundamentalScore ?? null)}</td><td className="mono">{score(item?.technicalScore ?? null)}</td>
              <td className="mono">{score(item?.combinedScore ?? null)}{item?.bulletin &&
                <span>Osmanlı {item.bulletin.opinion} · {bulletinPoints(item.bulletin.points)}</span>}</td>
              <td>{item ? <Badge tone={results[item.result].tone}>{results[item.result].label}</Badge> :
                <Badge tone="muted">Tarama bekleniyor</Badge>}</td>
              <td>{item?.reason}{item?.issuerActivity && <p><IssuerActivity activity={item.issuerActivity} /></p>}
                {item?.financialReason && <details className="monitor-reasons">
                  <summary>Temel puan gerekçesi</summary><p>{item.financialReason}</p>
                  {item.financialRefreshed === false && <p>Son doğrulanmış mali tablo kullanıldı.</p>}
                </details>}</td>
            </tr>
          )
        })}</tbody>
      </table>
    </div>
  </>)
}

export function WatchCandidateTable({ candidates }: { candidates: MonitorCandidate[] }) {
  return (
    <div className="fundamental-table-wrap monitor-table-wrap" role="region" aria-label="Alım adaylarının puanları ve seviyeleri" tabIndex={0}>
      <table className="fundamental-table monitor-table">
        <thead><tr>
          <th scope="col">Hisse</th><th scope="col">Temel</th><th scope="col">Teknik</th><th scope="col">Birleşik</th>
          <th scope="col">52 hafta</th><th scope="col">Kaynak fiyatı</th><th scope="col">Alım tetiği</th><th scope="col">Zarar kes</th><th scope="col">Satım hedefi</th>
        </tr></thead>
        <tbody>{candidates.map((candidate) => (
          <tr key={candidate.symbol}>
            <th scope="row">
              <Link className="text-link" to={'/hisse/' + candidate.symbol}>{candidate.symbol}</Link>
              {candidate.name && <span>{candidate.name}</span>}
              {candidate.sector && <Badge tone="muted">{candidate.sector}</Badge>}
              {candidate.reasons.length > 0 && <details className="monitor-reasons">
                <summary>Gerekçe</summary>
                <ul>{candidate.reasons.map((reason, index) => <li key={index}>{reason}</li>)}</ul>
              </details>}
            </th>
            <td><strong className="mono">{decimal(candidate.fundamentalScore)}</strong><span>{candidate.fundamentalQuarter}</span>
              {candidate.issuerActivity && <IssuerActivity activity={candidate.issuerActivity} />}</td>
            <td className="mono">{decimal(candidate.technicalScore)}{candidate.legacyTechnicalScore !== undefined &&
              <span>Eski model {decimal(candidate.legacyTechnicalScore)}</span>}</td>
            <td className="mono"><strong>{decimal(candidate.combinedScore)}</strong>{candidate.bulletin &&
              <span>Osmanlı {candidate.bulletin.opinion} · {bulletinPoints(candidate.bulletin.points)}</span>}
              {candidate.valuation && <span>F/K {candidate.valuation.pe === null ? '—' : decimal(candidate.valuation.pe)} · PD/DD {
                candidate.valuation.pb === null ? '—' : decimal(candidate.valuation.pb)}{candidate.valuation.points ? ' · ' + bulletinPoints(candidate.valuation.points) : ''}</span>}</td>
            <td><PriceContextCell context={candidate.context} /></td>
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
              {!!item.resumptions?.length && <>
                <h3>Önceki planla devam</h3>
                <WatchCandidateTable candidates={item.resumptions} />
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
              {!item.entries.length && !item.resumptions?.length && !item.exits.length && <p><ListChecks size={14} aria-hidden="true" /> Liste değişimi kaydedilmedi.</p>}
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
