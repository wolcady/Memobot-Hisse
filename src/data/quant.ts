import { useCallback, useState } from 'react'

/**
 * Kantitatif uçların beslemesi. `/api/quant/bist-market` ve `/api/quant/factors` pahalı olabileceği
 * için (yüzlerce sembolün arşivi) bir zamanlayıcıya bağlanmaz; yalnız istek üzerine (manuel
 * yenileme) çağrılır. Sunucu kütüphanenin kendi doğrulamasını çalıştırır; 422 reddi burada
 * "veri yok" diye yutulmaz, sebebiyle birlikte gösterilir.
 *
 * Yollar sunucudan (`server/quant/http.ts`) bilerek kopyalanmıyor: o modül `node:crypto` ve backtest
 * kütüphanesini import ediyor, tarayıcı paketine giremez. Sabitler burada ayrı tutuluyor.
 */
const quantMarketPath = '/api/quant/bist-market'
const quantFactorsPath = '/api/quant/factors'

export interface QuantMarketFeed<T = unknown> {
  snapshot?: T
  loading: boolean
  error?: string
}

export function useQuantMarket() {
  const [feed, setFeed] = useState<QuantMarketFeed>({ loading: false })

  const load = useCallback(async (params?: { horizon?: number; days?: number; universe?: 'bist100' | 'all' }) => {
    setFeed(previous => ({ ...previous, loading: true, error: undefined }))
    try {
      const query = new URLSearchParams()
      if (params?.horizon) query.set('horizon', String(params.horizon))
      if (params?.days) query.set('days', String(params.days))
      if (params?.universe) query.set('universe', params.universe)
      const qs = query.toString()
      const response = await fetch(quantMarketPath + (qs ? '?' + qs : ''), { headers: { accept: 'application/json' } })
      const body = await response.json() as { error?: string }
      if (!response.ok) { setFeed({ loading: false, error: body?.error ?? 'Piyasa anlık görüntüsü alınamadı.' }); return }
      setFeed({ loading: false, snapshot: body })
    } catch {
      setFeed({ loading: false, error: 'Kantitatif uca ulaşılamadı.' })
    }
  }, [])

  return { ...feed, load }
}

export interface QuantFactorsFeed<T = unknown> {
  body?: T
  loading: boolean
  error?: string
}

export function useQuantFactors() {
  const [feed, setFeed] = useState<QuantFactorsFeed>({ loading: false })

  const load = useCallback(async (params?: { symbols?: string[]; days?: number; limit?: number }) => {
    setFeed(previous => ({ ...previous, loading: true, error: undefined }))
    try {
      const query = new URLSearchParams()
      if (params?.symbols?.length) query.set('symbols', params.symbols.join(','))
      if (params?.days) query.set('days', String(params.days))
      if (params?.limit) query.set('limit', String(params.limit))
      const qs = query.toString()
      const response = await fetch(quantFactorsPath + (qs ? '?' + qs : ''), { headers: { accept: 'application/json' } })
      const body = await response.json() as { error?: string }
      if (!response.ok) { setFeed({ loading: false, error: body?.error ?? 'Faktörler hesaplanamadı.' }); return }
      setFeed({ loading: false, body })
    } catch {
      setFeed({ loading: false, error: 'Kantitatif uca ulaşılamadı.' })
    }
  }, [])

  return { ...feed, load }
}
