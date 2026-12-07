import { Download } from 'lucide-react'
import { useEffect, useState } from 'react'
import { closingReportPath } from '../../shared/closing-report'
import type { ClosingReportStatus } from '../../shared/closing-report'
import { shortTime } from '../data/format'
import { Badge, PanelHeading } from './ui'

const labels: Record<ClosingReportStatus['state'], string> = {
  WAITING: 'Kapanış raporu bekleniyor', PENDING: 'Gönderim bekleniyor', SENDING: 'Gmail’e gönderiliyor',
  SENT: 'Gmail kabul etti', RETRY: 'Gönderim yeniden denenecek', UNCERTAIN: 'Gönderim sonucu belirsiz',
}
export function ClosingReportFiles({ day }: { day: string }) {
  const [report, setReport] = useState<ClosingReportStatus>()
  useEffect(() => {
    const abort = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function check() {
      try {
        const response = await fetch(closingReportPath + '?' + new URLSearchParams({ date: day }), {
          cache: 'no-store', signal: AbortSignal.any([abort.signal, AbortSignal.timeout(6000)]),
        })
        if (response.ok && !abort.signal.aborted) setReport(await response.json())
      } catch { /* Sonraki sorgu rapor durumunu yeniden okur. */ }
      finally { if (!abort.signal.aborted) timer = setTimeout(check, 20_000) }
    }
    void check()
    return () => { abort.abort(); clearTimeout(timer) }
  }, [day])
  return <section className="panel">
    <PanelHeading title="Kapanış raporu dosyaları" description="Günlük strateji, piyasa ve manuel portföy özeti"
      actions={<Badge tone={report?.state === 'SENT' ? 'teal' : 'muted'}>{report ? labels[report.state] : 'Durum okunuyor'}</Badge>} />
    <div className="analysis-body">
      {report?.createdAt ? <>
        <p className="muted-text">Oluşturma {shortTime(report.createdAt)}{report.deliveredAt ? ' · Gmail ' + shortTime(report.deliveredAt) : ''}</p>
        <div className="analysis-prompts">{(['json','md'] as const).map(format => <a key={format} className="button secondary small"
          href={closingReportPath + '?' + new URLSearchParams({date: day, format})}><Download size={14} /> {format.toUpperCase()} indir</a>)}</div>
      </> : <p className="muted-text">Arşivde bu seansın dosyası oluştuğunda burada görünecek.</p>}
    </div>
  </section>
}
