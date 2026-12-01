import { useEffect, useState } from 'react'
import { monitorPath } from '../../shared/monitor'
import type { MonitorStatus, MonitorView } from '../../shared/monitor'
import type { Tone } from './types'

export const monitorStatus: Record<MonitorStatus, { label: string; tone: Tone; detail: string }> = {
  SOURCE_REQUIRED: { label: 'Borsapy kurulumu eksik', tone: 'orange', detail: 'Uygulama klasöründeki Borsapy-Kur.cmd ile borsapy ortamını kurabilirsin.' },
  CLOSED: { label: 'Seans kapalı', tone: 'muted', detail: 'Tarama, sonraki işlem seansının programına göre devam edecek.' },
  CALENDAR_UNKNOWN: { label: 'Takvim bekleniyor', tone: 'orange', detail: 'Bu tarih için doğrulanmış BIST seans takvimi gerekli.' },
  WAITING: { label: 'Planlandı', tone: 'blue', detail: 'Bir sonraki tarama planlanan saatte yapılacak.' },
  SCANNING: { label: 'Taranıyor', tone: 'blue', detail: 'BIST 100 fiyatları ve mali verileri değerlendiriliyor.' },
  READY: { label: 'Takipte', tone: 'green', detail: 'Tarama tamamlandı. İzleme listesi bir sonraki veri kontrolünde güncellenecek.' },
  PARTIAL: { label: 'Kapsam kısmi', tone: 'orange', detail: 'Bazı hisselerin fiyat veya temel verisi değerlendirme için yetersiz.' },
  ACCESS_DENIED: { label: 'Erişim reddedildi', tone: 'red', detail: 'Kaynak veri isteğine erişim vermedi. Tarama daha sonra tekrar denenecek.' },
  RATE_LIMITED: { label: 'Kota bekleniyor', tone: 'orange', detail: 'Tarama, veri sağlayıcısının bekleme süresinden sonra devam edecek.' },
  SOURCE_UNAVAILABLE: { label: 'Kaynağa ulaşılamıyor', tone: 'red', detail: 'Veri kaynağı yanıt verince tarama tekrar denenecek.' },
  STORAGE_ERROR: { label: 'Kayıt hatası', tone: 'red', detail: 'Yerel tarama kayıtlarına erişilemedi.' },
}

export function useMonitorFeed() {
  const [view, setView] = useState<MonitorView>()
  const [unavailable, setUnavailable] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>

    async function refresh() {
      try {
        const response = await fetch(monitorPath, {
          headers: { Accept: 'application/json' }, cache: 'no-store',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(7000)]),
        })
        if (!response.ok) throw new Error()
        const next: MonitorView = await response.json()
        if (!next || !Object.hasOwn(monitorStatus, next.status) || !Array.isArray(next.candidates) ||
          !Array.isArray(next.reports) || !Array.isArray(next.evaluations)) {
          throw new Error()
        }
        if (!controller.signal.aborted) {
          setView(next)
          setUnavailable(false)
        }
      } catch {
        if (!controller.signal.aborted) setUnavailable(true)
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(refresh, 12_000)
      }
    }

    void refresh()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [])

  return { view, unavailable }
}
