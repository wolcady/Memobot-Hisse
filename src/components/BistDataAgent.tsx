import { useEffect, useState } from 'react'
import { bistAgentPath, initialBistStatus } from '../../shared/bist'
import type { BistAgentStatus, QualityStatus, ReasonCode, SourceMode } from '../../shared/bist'
import { shortTime, universeLabels } from '../data/format'
import type { Tone } from '../data/types'
import { agentVisual } from './AgentEvents'
import { Badge, ToneIcon } from './ui'

const modes: Record<SourceMode, string> = {
  UNCONNECTED: 'Bağlı değil',
  INTRADAY: 'Gün içi · gecikme doğrulanmadı',
  DELAYED_15M: '15 dakika gecikmeli',
  EOD_ONLY: 'Gün sonu',
}

const messages: Record<ReasonCode, string> = {
  READY: 'Veri alımı güncel.',
  REFRESHING: 'Veri Ajanı durumu yükleniyor.',
  DELAYED_15M: 'Gecikme, sağlayıcının veri ve yayın zamanlarıyla doğrulandı.',
  EOD_ONLY: 'Gün sonu OHLCV verisi alındı.',
  STALE: 'Beklenen son mum henüz alınamadı. Önbellekte önceki kaynak verisi var.',
  PARTIAL: 'Kontrol edilen kapsamda eksik, geçersiz veya doğrulaması tamamlanmamış veri var.',
  INSUFFICIENT_HISTORY: 'Gerekli serilerden en az birinde 200 kapanmış mum yok.',
  INSUFFICIENT_GRANULARITY: 'Sağlayıcı gerekli zaman dilimlerinden en az birini kapsamıyor.',
  RATE_LIMITED: 'Kota sınırına ulaşıldı. Ajan yeniden deneme zamanını bekliyor.',
  SOURCE_UNAVAILABLE: 'Sağlayıcıdan geçerli piyasa verisi alınamadı.',
  SOURCE_NOT_CONFIGURED: 'Veri sağlayıcısı yapılandırması tamamlanmadı.',
  LICENSE_UNVERIFIED: 'Otomatik veri alımı ve analiz için doğrulanmış kullanım şartları kaydı eksik.',
  CORPORATE_ACTION_UNVERIFIED: 'Fiyat düzeltmeleri veya kurumsal işlemler doğrulanamadı.',
  CORPORATE_ACTION_UNADJUSTED: 'Kurumsal işlemden etkilenen düzeltilmemiş fiyat serisi var.',
  SCHEMA_ERROR: 'Sağlayıcı yanıtı beklenen veri sözleşmesine uymuyor.',
  CALENDAR_UNVERIFIED: 'Resmî BIST takvimi referansı veya seans aralıkları doğrulanamadı.',
  STORAGE_UNAVAILABLE: 'PostgreSQL veri deposuna erişilemiyor veya depo yapılandırılmadı.',
  INVALID_CANDLE: 'Mum değerleri veya seans zamanları doğrulamadan geçmedi.',
  DUPLICATE_CANDLE: 'Yanıttaki yinelenen mumlar ayıklandı.',
  OUT_OF_ORDER: 'Sağlayıcı sırasız mumlar gönderdi.',
  FUTURE_TIMESTAMP: 'İleri tarihli zaman damgası reddedildi.',
  DELAY_UNVERIFIED: 'Yayın zamanı 15 dakikalık gecikmeyi doğrulamadı.',
  UNCOVERED_SYMBOL: 'İstenen sembollerin bir bölümü sağlayıcı kataloğunda yok.',
  EMPTY_RESPONSE: 'Sağlayıcı boş yanıt döndürdü.',
  REQUEST_TIMEOUT: 'Sağlayıcı isteği zaman aşımına uğradı.',
}

function qualityTone(value: QualityStatus): Tone {
  switch (value) {
    case 'READY': return 'green'
    case 'EOD_ONLY': return 'teal'
    case 'SOURCE_NOT_CONFIGURED':
    case 'LICENSE_UNVERIFIED':
    case 'REFRESHING': return 'muted'
    case 'SOURCE_UNAVAILABLE':
    case 'SCHEMA_ERROR':
    case 'STORAGE_UNAVAILABLE': return 'red'
    default: return 'orange'
  }
}

function duration(seconds: number | null) {
  if (seconds === null) return '—'
  if (seconds < 60) return `${seconds} sn`
  if (seconds < 3600) return `${Math.floor(seconds / 60)} dk ${seconds % 60} sn`
  return `${Math.floor(seconds / 3600)} sa ${Math.floor(seconds % 3600 / 60)} dk`
}

function useBistStatus() {
  const [status, setStatus] = useState(() => initialBistStatus('REFRESHING'))
  const [apiError, setApiError] = useState(false)

  useEffect(() => {
    const lifecycle = new AbortController()
    let timer: ReturnType<typeof setTimeout>

    async function read() {
      try {
        const reply = await fetch(bistAgentPath, {
          signal: AbortSignal.any([lifecycle.signal, AbortSignal.timeout(8000)]),
          headers: { Accept: 'application/json' },
        })
        if (!reply.ok) throw new Error()
        const data = await reply.json() as BistAgentStatus
        if (!data || !Object.hasOwn(messages, data.quality) || !Object.hasOwn(modes, data.mode) ||
          !Object.hasOwn(universeLabels, data.universe) || !Array.isArray(data.reasons)) throw new Error()
        if (lifecycle.signal.aborted) return
        setStatus(data)
        setApiError(false)
      } catch {
        if (lifecycle.signal.aborted) return
        setStatus(initialBistStatus('SOURCE_UNAVAILABLE'))
        setApiError(true)
      }
      timer = setTimeout(read, 20_000)
    }

    void read()
    return () => {
      lifecycle.abort()
      clearTimeout(timer)
    }
  }, [])

  return { status, apiError }
}

export function BistDataAgent() {
  const { status, apiError } = useBistStatus()
  const tone = qualityTone(status.quality)
  const seen = (value: string | null) => shortTime(value ?? undefined)
  const metrics = [
    ['Sağlayıcı', status.provider ?? '—'],
    ['Kaynak modu', modes[status.mode]],
    ['Evren', universeLabels[status.universe]],
    ['Son çalışma', seen(status.lastRunAt)],
    ['Son kaynak zamanı', seen(status.sourceAt)],
    ['Son veri alımı', seen(status.receivedAt)],
    ['Ölçülen gecikme', duration(status.delaySeconds)],
    ['Kontrol edilen / verisi olan', `${status.checkedSymbols} / ${status.symbolsWithData}`],
    ['Eksik / geçersiz mum', `${status.missingCandles} / ${status.invalidCandles}`],
    ...(status.uncoveredSymbols ? [['Kapsam dışı sembol', String(status.uncoveredSymbols)]] : []),
    ...(status.usingCache ? [['Önbellek yaşı', duration(status.cacheAgeSeconds)]] : []),
    ...(status.retryAt ? [['Yeniden deneme', seen(status.retryAt)]] : []),
  ]

  return (
    <article className="panel agent-card bist-agent-card">
      <div className="agent-card-heading">
        <ToneIcon {...agentVisual.data} size={20} />
        <Badge tone="teal">Backend durumu</Badge>
      </div>
      <div className="agent-title"><h2>Veri Ajanı</h2><Badge tone={tone} dot>{status.quality}</Badge></div>
      <dl className="detail-metrics bist-agent-metrics">
        {metrics.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <div className={`agent-issue tone-${tone}`} role="status">
        {apiError ? 'Veri Ajanı durum API’sine ulaşılamıyor.' : messages[status.quality]}
        {status.reasons.some((reason) => reason !== status.quality) && (
          <ul>{status.reasons.filter((reason) => reason !== status.quality).map((reason) => (
            <li key={reason} title={reason}>{messages[reason] ?? reason}</li>
          ))}</ul>
        )}
      </div>
    </article>
  )
}
