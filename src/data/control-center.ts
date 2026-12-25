import { useEffect, useState } from 'react'
import { controlCenterPath, fieldStateCarriesValue } from '../../shared/control-center-contract'
import type { ControlCenterSnapshot, FieldState } from '../../shared/control-center-contract'
import type { Tone } from './types'

/**
 * Kontrol Merkezi beslemesi. Sunucu sözleşmeyi zaten doğrulayarak gönderiyor; burada hiçbir değer
 * yeniden hesaplanmaz, yalnız gösterime çevrilir.
 */

/**
 * Alan durumunun görünümü. Her durumun kendi karşılığı var ve hiçbiri "iyimser" tarafa yuvarlanmaz:
 * UNKNOWN ile EMPTY ayrı şeylerdir ve ayrı görünürler. EMPTY doğrulanmış bir sıfırdır, UNKNOWN ise
 * kanıtın yokluğu — ikisini aynı göstermek, veri akmadığını "sonuç yok" diye sunmak olurdu.
 */
export const fieldState: Record<FieldState, { label: string; tone: Tone; detail: string }> = {
  AVAILABLE: { label: 'Güncel', tone: 'green', detail: 'Doğrulanmış veri var.' },
  EMPTY: { label: 'Boş', tone: 'muted', detail: 'Doğrulandı ve sonuç yok. Tahmin değil, ölçülmüş sıfır.' },
  LOADING: { label: 'Yükleniyor', tone: 'blue', detail: 'Veri bekleniyor.' },
  STALE: { label: 'Bayat', tone: 'orange', detail: 'Veri var ama tazelik eşiğini aşmış.' },
  UNKNOWN: { label: 'Bilinmiyor', tone: 'orange', detail: 'Bu an için okunmuş bir değer yok. Sıfır değil, bilinmiyor.' },
  ERROR: { label: 'Hata', tone: 'red', detail: 'Kaynak hata verdi.' },
  DISABLED: { label: 'Kapalı', tone: 'muted', detail: 'Bu motor yapılandırılmamış.' },
  DEMO: { label: 'Örnek', tone: 'purple', detail: 'Gösterim verisi; gerçek değil.' },
}

export const engineLabels: Record<string, string> = {
  BIST: 'BIST', US_EQUITY: 'ABD Hisse', US_OPTIONS: 'ABD Opsiyon',
}

export interface ControlCenterFeed {
  snapshot?: ControlCenterSnapshot
  /** Sunucu sözleşmeyi reddettiyse sebebi; gizlenmez. */
  error?: string
  unavailable: boolean
}

export function useControlCenter(intervalMs = 30_000): ControlCenterFeed {
  const [feed, setFeed] = useState<ControlCenterFeed>({ unavailable: false })

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>

    async function refresh() {
      try {
        const response = await fetch(controlCenterPath, { signal: controller.signal, headers: { accept: 'application/json' } })
        const body = await response.json() as ControlCenterSnapshot & { error?: string }
        if (controller.signal.aborted) return
        // Sunucu sozlesme ihlalini 500 ile bildiriyor; bunu "veri yok" diye yutmak yanlis olurdu.
        if (!response.ok) setFeed({ unavailable: false, error: body?.error ?? 'Kontrol merkezi anlık görüntüsü alınamadı.' })
        else setFeed({ snapshot: body, unavailable: false })
      } catch {
        if (!controller.signal.aborted) setFeed(previous => ({ ...previous, unavailable: true }))
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(refresh, intervalMs)
      }
    }

    void refresh()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [intervalMs])

  return feed
}

/** Sayısal alanlar yalnız durum taşıyorsa gösterilir; aksi hâlde tire. Boş yerine 0 yazılmaz. */
export function stateValue(state: FieldState, value: number | null | undefined): string {
  if (value === null || value === undefined) return '—'
  return fieldStateCarriesValue(state) ? String(value) : '—'
}
