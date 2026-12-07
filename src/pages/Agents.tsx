import { Activity, ArrowUpRight, ListChecks } from 'lucide-react'
import { Link } from 'react-router-dom'
import { BistDataAgent } from '../components/BistDataAgent'
import { NewsAgentCard, NewsFeedPanel, useNewsFeed } from '../components/BistNews'
import { Badge, PageHeader, ToneIcon } from '../components/ui'
import { monitorStatus } from '../data/monitor'
import { shortTime } from '../data/format'
import { useWorkspace } from '../workspace'

export function Agents() {
  const { monitor } = useWorkspace()
  const news = useNewsFeed()
  const status = monitor.view && monitorStatus[monitor.view.status]

  return (
    <div className="page-stack">
      <PageHeader title="Ajanlar" description="Otomatik taramanın, piyasa verilerinin ve haber kaynaklarının bağlantı durumları." />
      <div className="agent-grid">
        <article className="panel agent-card">
          <div className="agent-card-heading"><ToneIcon icon={ListChecks} tone="teal" size={20} />
            {status && <Badge tone={status.tone} dot>{status.label}</Badge>}</div>
          <div className="agent-title"><h2>Otomatik BIST Tüm Taraması</h2></div>
          <p>{monitor.unavailable ? 'Yerel tarama durumuna ulaşılamadı.' : status?.detail ?? 'Tarama durumu yükleniyor…'}</p>
          <dl className="detail-metrics">
            <div><dt>Son tarama</dt><dd>{shortTime(monitor.view?.lastScanAt ?? undefined)}</dd></div>
            <div><dt>Sonraki tarama</dt><dd>{shortTime(monitor.view?.nextScanAt ?? undefined)}</dd></div>
          </dl>
          <Link className="text-link" to="/">Tarama panelini aç <ArrowUpRight size={14} /></Link>
        </article>
        <BistDataAgent />
        <NewsAgentCard view={news} />
        <article className="panel agent-card">
          <div className="agent-card-heading"><ToneIcon icon={Activity} tone="orange" size={20} /></div>
          <div className="agent-title"><h2>Teknik Strateji Ajanı</h2></div>
          <p>Borsapy kapanışlarıyla BIST stratejilerinin koşullarını ve fiyat seviyelerini incele.</p>
          <Link className="text-link" to="/teknik-stratejiler">Stratejileri aç <ArrowUpRight size={14} /></Link>
        </article>
      </div>
      <NewsFeedPanel view={news} />
    </div>
  )
}
