import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { MonitorReportKind } from '../../shared/monitor'
import { NewsFeedPanel, useNewsFeed } from '../components/BistNews'
import { ReportList, reportKinds } from '../components/MonitorReports'
import { Field, LoadingState, PageHeader, PanelHeading, Select } from '../components/ui'
import type { Option } from '../components/ui'
import { useWorkspace } from '../workspace'

const options: Option<'all' | MonitorReportKind>[] = [
  { value: 'all', label: 'Tüm raporlar' },
  ...Object.entries(reportKinds).map(([value, item]) => ({ value: value as MonitorReportKind, label: item.label })),
]

export function Notifications() {
  const { monitor } = useWorkspace()
  const news = useNewsFeed()
  const [kind, setKind] = useState<'all' | MonitorReportKind>('all')
  const reports = monitor.view?.reports.filter((item) => kind === 'all' || item.kind === kind) ?? []

  return (
    <div className="page-stack">
      <PageHeader title="Bildirimler ve Raporlar" description="Seans özetleri, liste değişimleri ve kapanış sonuçları."
        actions={<Link to="/" className="button secondary">Tarama paneline dön</Link>} />
      <section className="panel fundamental-panel">
        <PanelHeading title="Rapor geçmişi" actions={
          <Field label="Rapor türü"><Select options={options} value={kind} onChange={setKind} /></Field>
        } />
        <div className="fundamental-body">
          {monitor.unavailable && <p role="status">Rapor servisine ulaşılamadı.</p>}
          {!monitor.view && !monitor.unavailable ? <LoadingState text="Raporlar yükleniyor…" /> : <ReportList reports={reports} />}
        </div>
      </section>
      <NewsFeedPanel view={news} />
    </div>
  )
}
