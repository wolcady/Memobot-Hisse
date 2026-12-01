import { ArrowUpRight, Newspaper } from 'lucide-react'
import { useEffect, useState } from 'react'
import { bistNewsPath, newsCategories } from '../../shared/news'
import type { NewsEvent, NewsFeed, NewsQuality, NewsReason } from '../../shared/news'
import { shortTime } from '../data/format'
import type { Tone } from '../data/types'
import { Badge, EmptyState, LoadingState, PanelHeading, ToneIcon } from './ui'

const qualityMessages: Record<NewsReason, string> = {
  READY: 'Kaynak kontrolü başarılı.',
  SOURCE_DELAYED: 'Kaynak zamanları yayın gecikmesini gösteriyor.',
  STALE: 'Son başarılı kontrolden kalan kayıtlar gösteriliyor.',
  PARTIAL: 'Bazı bildirimler eksik veya doğrulanamadı.',
  SOURCE_UNAVAILABLE: 'Haber/KAP akışına erişilemiyor.',
  SOURCE_NOT_CONFIGURED: 'Yetkili haber veya KAP kaynağı yapılandırılmadı.',
  LICENSE_UNVERIFIED: 'Otomatik erişim ve saklama izni kaydı eksik.',
  RATE_LIMITED: 'Kota sınırı nedeniyle bir sonraki kontrol bekleniyor.',
  UNMATCHED_ISSUER: 'Bazı bildirimler bir BIST şirketine kesin olarak eşlenemedi.',
  SCHEMA_ERROR: 'Kaynak yanıtı beklenen biçimde değil.',
  STORAGE_UNAVAILABLE: 'PostgreSQL haber kayıtlarına erişilemiyor.',
  PUBLICATION_UNVERIFIED: 'Yayın veya güncelleme zamanı doğrulanamadı.',
  UNLINKED_REVISION: 'İlişkili bildirim kimliği kaynakta eksik.',
  INVALID_EVENT: 'Bazı kayıtlar doğrulamadan geçmedi.',
}

const revisions = {
  correction: 'Düzeltme',
  cancellation: 'İptal',
  supplement: 'Ek açıklama',
} as const

const directionTone: Record<NewsEvent['direction'], Tone> = {
  olumlu: 'green', olumsuz: 'red', nötr: 'muted', karma: 'orange', belirsiz: 'muted',
}

const qualityTone = (quality: NewsQuality): Tone => quality === 'READY' ? 'green' :
  quality === 'SOURCE_NOT_CONFIGURED' || quality === 'LICENSE_UNVERIFIED' ? 'muted' :
    quality === 'SOURCE_UNAVAILABLE' || quality === 'SCHEMA_ERROR' || quality === 'STORAGE_UNAVAILABLE' ? 'red' : 'orange'

interface NewsView {
  feed?: NewsFeed
  failed?: boolean
}

export function useNewsFeed(symbol?: string, enabled = true): NewsView {
  const params = new URLSearchParams(symbol ? { symbol } : { universe: 'bist100' })
  const path = `${bistNewsPath}?${params}`
  const [result, setResult] = useState<NewsView & { path: string }>({ path })

  useEffect(() => {
    if (!enabled) return
    const cancel = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    async function read() {
      try {
        const response = await fetch(path, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.any([cancel.signal, AbortSignal.timeout(8000)]),
        })
        if (!response.ok) throw new Error()
        const feed = await response.json() as NewsFeed
        if (!Array.isArray(feed?.events) || !Array.isArray(feed.sources) || !Number.isInteger(feed.newToday)) throw new Error()
        if (!cancel.signal.aborted) setResult({ path, feed })
      } catch {
        if (!cancel.signal.aborted) setResult((previous) => ({ path, failed: true, feed: previous.path === path ? previous.feed : undefined }))
      }
      if (!cancel.signal.aborted) timer = setTimeout(read, 30_000)
    }
    void read()
    return () => {
      cancel.abort()
      clearTimeout(timer)
    }
  }, [enabled, path])

  return enabled && result.path === path ? result : {}
}

export function NewsAgentCard({ view }: { view: NewsView }) {
  const { feed, failed } = view
  return (
    <article className="panel agent-card news-agent-card">
      <div className="agent-card-heading">
        <ToneIcon icon={Newspaper} tone="purple" size={20} />
        <Badge tone="purple">Backend durumu</Badge>
      </div>
      <div className="agent-title"><h2>Haber/KAP Ajanı</h2></div>
      {failed && <p role="status">Durum API’sine ulaşılamıyor.{feed && ' Görünen kayıtlar son başarılı okumaya ait.'}</p>}
      {feed ? (
        <>
          <dl className="detail-metrics">
            <div><dt>Evren</dt><dd>BIST 100</dd></div>
            <div><dt>Bugün yeni bildirim</dt><dd className="mono">{feed.sources.some(({ lastSuccessAt }) => lastSuccessAt) ? feed.newToday : '—'}</dd></div>
          </dl>
          <ul className="news-source-list">
            {feed.sources.map((source) => (
              <li key={source.id}>
                <div className="news-source-heading">
                  <strong>{source.name}</strong>
                  <Badge tone={qualityTone(source.quality)} dot>{source.quality}</Badge>
                </div>
                <dl className="detail-metrics">
                  <div><dt>Son kontrol</dt><dd>{shortTime(source.lastCheckAt ?? undefined)}</dd></div>
                  <div><dt>Son yayın</dt><dd>{shortTime(source.lastPublishedAt ?? undefined)}</dd></div>
                  {source.retryAt && <div><dt>Yeniden deneme</dt><dd>{shortTime(source.retryAt)}</dd></div>}
                </dl>
                <p>{qualityMessages[source.quality]} {source.usingCache && 'Önbellek gösteriliyor.'}</p>
                {source.reasons.filter((reason) => reason !== source.quality && reason !== 'SOURCE_UNAVAILABLE').map((reason) =>
                  <p key={reason}>{qualityMessages[reason]}</p>)}
              </li>
            ))}
          </ul>
        </>
      ) : !failed && <LoadingState text="Haber/KAP durumu yükleniyor…" />}
    </article>
  )
}

function NewsEntries({ entries, feed, failed }: { entries: NewsEvent[]; feed: NewsFeed; failed?: boolean }) {
  const cache = new Set(feed.sources.filter(({ usingCache }) => usingCache).map(({ id }) => id))
  const revised = new Set(feed.events.flatMap((item) => item.revision === 'original' ? [] :
    item.relatedIds.map((id) => JSON.stringify([item.source.id, id]))))
  return (
    <ul className="news-feed-list">
      {entries.map((entry) => {
        const key = JSON.stringify([entry.source.id, entry.id])
        const issuers = entry.issuers.map(({ symbol, companyName }) => `${symbol} · ${companyName}`).join(', ')
        return (
          <li key={key}>
            <div className="news-entry-body">
              <div className="news-entry-labels">
                <Badge tone="purple">{entry.source.name}</Badge>
                <Badge tone={entry.importance === 'yüksek' ? 'orange' : 'muted'}>Önem {entry.importance}</Badge>
                {entry.quality !== 'READY' && <Badge tone={qualityTone(entry.quality)}>{entry.quality}</Badge>}
                {(failed || cache.has(entry.source.id)) && <Badge>Önbellek</Badge>}
                {entry.revision !== 'original' && <Badge tone="orange">{revisions[entry.revision]}</Badge>}
                {revised.has(key) && <Badge tone="orange">İlişkili güncelleme var</Badge>}
              </div>
              <h3>{entry.title}</h3>
              <p className="event-copy">{issuers || 'Şirket eşleşmesi doğrulanamadı'}</p>
              <p className="news-entry-meta">
                {entry.originalCategory}{entry.subcategory && ` · ${entry.subcategory}`}
                {' · '}{entry.publishedAt ? shortTime(entry.publishedAt) : 'Yayın zamanı doğrulanamadı'}
                {' · '}Alındı {shortTime(entry.receivedAt)}
                {entry.updatedAt && ` · Güncellendi ${shortTime(entry.updatedAt)}`}
              </p>
              <p>{entry.summary}</p>
              <div className="news-entry-labels">
                <Badge tone={directionTone[entry.direction]}>Değerlendirme {entry.direction}</Badge>
                <span title={entry.rationale}>Güven {entry.confidence} · Ufuk {entry.horizon}</span>
                {entry.category !== 'other' && <span>{newsCategories[entry.category]}</span>}
              </div>
              {entry.relatedIds.length > 0 && <p className="news-entry-meta">İlişkili bildirimler {entry.relatedIds.join(', ')}</p>}
            </div>
            <a className="text-link" href={entry.url} target="_blank" rel="noopener noreferrer">Özgün kaynak <ArrowUpRight size={14} /></a>
          </li>
        )
      })}
    </ul>
  )
}

export function NewsFeedPanel({ view, title = 'Haber / KAP akışı' }: { view: NewsView; title?: string }) {
  const { feed, failed } = view
  return (
    <section className="panel">
      <PanelHeading title={title} description="Değerlendirme kaynak metnine, önem bildirim kategorisine dayanır." />
      {feed?.events.length ? <NewsEntries entries={feed.events} feed={feed} failed={failed} />
        : failed ? <EmptyState compact icon={Newspaper} title="Haber/KAP API’sine ulaşılamıyor" />
          : !feed ? <LoadingState text="Bildirimler yükleniyor…" />
            : <EmptyState compact icon={Newspaper} title="Bu kapsamda kaynak kaydı yok"
              description={feed.sources.some(({ quality }) => quality === 'SOURCE_NOT_CONFIGURED' || quality === 'LICENSE_UNVERIFIED')
                ? 'Kaynak durumunu Ajanlar ekranından izleyebilirsiniz.' : undefined} />}
    </section>
  )
}

export function StockNewsFeed({ symbol }: { symbol: string }) {
  return <NewsFeedPanel view={useNewsFeed(symbol)} title={`${symbol} · Kaynak bildirimleri`} />
}
