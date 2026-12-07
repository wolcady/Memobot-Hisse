import { Gauge, ListChecks, Scale, ShieldAlert, Target, TrendingUp } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { monitorRules, priceZoneLabels, tradeStatusLabels } from '../../shared/monitor'
import type { PerformanceBreakdown, PerformanceStats, TradeRecord } from '../../shared/monitor'
import { Badge, EmptyState, LoadingState, PageHeader, PanelHeading, Select } from '../components/ui'
import type { Option } from '../components/ui'
import { change, decimal, number } from '../data/format'
import type { Tone } from '../data/types'
import { useWorkspace } from '../workspace'

const pct = (value: number | null) => value === null ? '—' : '%' + decimal(Math.round(value * 1000) / 10)
const r = (value: number | null) => value === null ? '—' : (value > 0 ? '+' : '') + decimal(Math.round(value * 100) / 100) + 'R'
const plain = (value: number | null) => value === null ? '—' : decimal(Math.round(value * 100) / 100)

const statusTone: Record<TradeRecord['status'], Tone> = { OPEN: 'blue', TARGET: 'green', STOP: 'red', TIMEOUT: 'muted', NO_TRIGGER: 'muted',
  CANCELLED: 'muted', AMBIGUOUS: 'orange' }

function Kpi({ icon: Icon, label, value, hint, tone = 'muted' }: { icon: LucideIcon; label: string; value: string; hint?: string; tone?: Tone }) {
  return (
    <div className={`kpi tone-${tone}`}>
      <div className="kpi-top"><span className="kpi-icon"><Icon size={15} strokeWidth={1.9} aria-hidden="true" /></span><span>{label}</span></div>
      <strong className="kpi-value">{value}</strong>
      {hint && <small>{hint}</small>}
    </div>
  )
}

function BreakdownTable({ group }: { group: PerformanceBreakdown }) {
  if (!group.rows.length) return <p className="muted-text">Bu kırılım için henüz kapanmış öneri yok.</p>
  return (
    <div className="fundamental-table-wrap monitor-table-wrap" role="region" aria-label={group.label + ' kırılımı'} tabIndex={0}>
      <table className="fundamental-table monitor-table">
        <thead><tr>
          <th scope="col">{group.label}</th><th scope="col">İşlem</th><th scope="col">Kazanma</th><th scope="col">%95 aralık</th>
          <th scope="col">Beklenti</th><th scope="col">Kâr faktörü</th><th scope="col">Ort. getiri</th><th scope="col">Ort. seans</th>
        </tr></thead>
        <tbody>{group.rows.map(row => (
          <tr key={row.key}>
            <th scope="row">{row.label}{row.insufficient && <span>Örneklem az</span>}</th>
            <td className="mono">{row.trades}</td>
            <td className="mono">{pct(row.winRate)}</td>
            <td className="mono">{pct(row.winRateLow)}–{pct(row.winRateHigh)}</td>
            <td className="mono"><span className={(row.expectancyR ?? 0) > 0 ? 'positive' : (row.expectancyR ?? 0) < 0 ? 'negative' : ''}>{r(row.expectancyR)}</span></td>
            <td className="mono">{plain(row.profitFactor)}</td>
            <td className="mono">{row.averageReturn === null ? '—' : change(row.averageReturn)}</td>
            <td className="mono">{plain(row.averageSessions)}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  )
}

function TradeTable({ trades }: { trades: TradeRecord[] }) {
  return (
    <div className="fundamental-table-wrap monitor-table-wrap" role="region" aria-label="Son öneriler" tabIndex={0}>
      <table className="fundamental-table monitor-table">
        <thead><tr>
          <th scope="col">Hisse</th><th scope="col">Tarih</th><th scope="col">Giriş</th><th scope="col">Stop / Hedef</th>
          <th scope="col">Durum</th><th scope="col">Sonuç</th><th scope="col">En iyi / en kötü</th><th scope="col">52 hafta</th>
          <th scope="col">Stratejiler</th>
        </tr></thead>
        <tbody>{trades.map(trade => (
          <tr key={trade.id}>
            <th scope="row"><Link className="text-link" to={'/hisse/' + trade.symbol}>{trade.symbol}</Link><span>{trade.name}</span></th>
            <td className="nowrap">{trade.sessionDate}<span>{trade.sessions} seans</span></td>
            <td className="mono">{trade.entry === null ? '—' : number(trade.entry) + ' ₺'}</td>
            <td className="mono">{number(trade.stop)} / {number(trade.target)}</td>
            <td><Badge tone={statusTone[trade.status]}>{tradeStatusLabels[trade.status]}</Badge></td>
            <td className="mono"><span className={(trade.rMultiple ?? 0) > 0 ? 'positive' : (trade.rMultiple ?? 0) < 0 ? 'negative' : ''}>
              {r(trade.rMultiple)}</span>{trade.returnPercent !== null && <span>{change(trade.returnPercent)}</span>}</td>
            <td className="mono">{r(trade.mfeR)} / {r(trade.maeR)}</td>
            <td>{trade.context ? <>
              {priceZoneLabels[trade.context.zone]}
              <span>Zirveye %{decimal(Math.round((1 - trade.context.pth) * 1000) / 10)} · EMA20 +{decimal(trade.context.extensionAtr)} ATR</span>
              {trade.context.vetoes.length > 0 && <span className="negative">{trade.context.vetoes.length} gölge uyarı</span>}
            </> : '—'}</td>
            <td>{trade.signals.map(id => id.split('_')[0]).join(', ') || '—'}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  )
}

function Summary({ stats, open, noTriggerRate }: { stats: PerformanceStats; open: number; noTriggerRate: number | null }) {
  const tone: Tone = stats.expectancyR === null ? 'muted' : stats.expectancyR > 0 ? 'green' : 'red'
  return (
    <div className="kpi-grid">
      <Kpi icon={Target} tone="teal" label="Kazanma oranı" value={pct(stats.winRate)}
        hint={stats.winRateLow === null ? 'Kapanmış öneri yok' : '%95 aralık ' + pct(stats.winRateLow) + '–' + pct(stats.winRateHigh)} />
      <Kpi icon={Scale} tone={tone} label="Beklenti (işlem başı)" value={r(stats.expectancyR)}
        hint={'Ort. kazanç ' + r(stats.averageWinR) + ' · ort. kayıp ' + r(stats.averageLossR)} />
      <Kpi icon={Gauge} tone="purple" label="Kâr faktörü" value={plain(stats.profitFactor)} hint={'En uzun kayıp serisi ' + stats.maxLosingStreak} />
      <Kpi icon={TrendingUp} tone="blue" label="XU100’e göre" value={stats.averageExcess === null ? '—' : change(stats.averageExcess)}
        hint={'Ort. getiri ' + (stats.averageReturn === null ? '—' : change(stats.averageReturn))} />
      <Kpi icon={ListChecks} tone="orange" label="Kapanan / açık" value={stats.trades + ' / ' + open}
        hint={'Tetiklenmeme ' + pct(noTriggerRate)} />
    </div>
  )
}

export function Performance() {
  const { monitor } = useWorkspace()
  const performance = monitor.view?.performance
  const [groupId, setGroupId] = useState('signal')
  const options: Option[] = performance?.breakdowns.map(group => ({ value: group.id, label: group.label })) ?? []
  const group = performance?.breakdowns.find(item => item.id === groupId) ?? performance?.breakdowns[0]
  return (
    <div className="page-stack">
      <PageHeader title="Başarı Oranı" eyebrow="Performans defteri"
        description={'Her öneri hedef, zarar kes ya da ' + monitorRules.timeoutSessions + ' seans dolana kadar izlenir. ' +
          'Başa baş kazanma oranı 2R hedefte %33’tür. 30 işlemden az dilimler yorum için erkendir.'} />
      {monitor.unavailable && <p role="status">Monitör servisine ulaşılamadı.</p>}
      {!monitor.view && !monitor.unavailable ? <LoadingState text="Performans yükleniyor…" /> :
        !performance || (!performance.overall.trades && !performance.open && !performance.recent.length) ?
          <EmptyState icon={Target} title="Henüz kayıt yok"
            description="İlk öneri kapanış raporuyla deftere yazılır. Sonuçlar seanslar ilerledikçe burada birikir." /> : <>
          <Summary stats={performance.overall} open={performance.open} noTriggerRate={performance.noTriggerRate} />
          {performance.overall.insufficient && <p className="muted-text" role="note">
            <ShieldAlert size={14} aria-hidden="true" /> Kapanan öneri sayısı 30’un altında. Oranlar geniş güven aralığıyla okunmalı;
            eşik ya da kural değiştirmek için erken.</p>}
          <section className="panel fundamental-panel">
            <PanelHeading title="Kırılımlar" description="Hangi strateji, 52 hafta konumu ve puan diliminin işe yaradığını gösterir. Gölge uyarı satırı, 52 hafta/uzama vetosu uygulansaydı ne olacağını ölçer."
              actions={options.length > 0 && <Select label="Kırılım" options={options} value={group?.id ?? 'signal'} onChange={setGroupId} />} />
            <div className="fundamental-body">{group && <BreakdownTable group={group} />}</div>
          </section>
          <section className="panel fundamental-panel">
            <PanelHeading title="Son öneriler" description={'Son ' + performance.recent.length + ' kayıt. İlk gün en iyi/en kötü değerleri giriş öncesini de içerebilir.'} />
            <div className="fundamental-body"><TradeTable trades={performance.recent} /></div>
          </section>
          <p className="muted-text">Veto modu: {monitorRules.vetoMode === 'SHADOW' ? 'gölge (yalnızca etiketler)' : 'etkin (adayları engeller)'}
            {performance.since && <> · Kayıt başlangıcı {performance.since}</>}</p>
        </>}
    </div>
  )
}
