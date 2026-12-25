import { useCallback, useEffect, useState } from 'react'
import { guardEngines } from '../../shared/risk-guard'
import type { KillScope, KillSwitch } from '../../shared/risk-guard'

/**
 * Kill switch operatör beslemesi. `/api/risk/guard` yalnız yerelden yazılabilir (uzaktan erişim
 * GET/HEAD ile sınırlı, V6-XPH-0034). Bu katman hiçbir limit yükseltmez, hiçbir emir göndermez;
 * yalnız mevcut durumu okur ve adı+gerekçesi olan bir operatör işlemini iletir.
 */

export const guardScopes: readonly KillScope[] = ['GLOBAL', ...guardEngines]
const guardPath = '/api/risk/guard'

export interface GuardHistoryEntry { kind: 'TRIP' | 'RESET'; scope: KillScope; at: string; by: string; reason: string }

export interface GuardFeed {
  killSwitches?: KillSwitch[]
  history?: GuardHistoryEntry[]
  error?: string
  unavailable: boolean
  busy: boolean
}

export function useRiskGuard() {
  const [feed, setFeed] = useState<GuardFeed>({ unavailable: false, busy: false })

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(guardPath, { headers: { accept: 'application/json' } })
      const body = await response.json() as { killSwitches?: KillSwitch[]; history?: GuardHistoryEntry[]; error?: string }
      if (!response.ok) { setFeed(previous => ({ ...previous, unavailable: false, error: body?.error ?? 'Guard durumu alınamadı.' })); return }
      setFeed({ killSwitches: body.killSwitches, history: body.history, unavailable: false, busy: false })
    } catch {
      setFeed(previous => ({ ...previous, unavailable: true }))
    }
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  const act = useCallback(async (action: 'trip' | 'reset', scope: KillScope, by: string, reason: string) => {
    setFeed(previous => ({ ...previous, busy: true, error: undefined }))
    try {
      const response = await fetch(guardPath, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, scope, by, reason }),
      })
      const body = await response.json() as { killSwitches?: KillSwitch[]; error?: string }
      if (!response.ok) { setFeed(previous => ({ ...previous, busy: false, error: body?.error ?? 'İşlem reddedildi.' })); return false }
      await refresh()
      return true
    } catch {
      setFeed(previous => ({ ...previous, busy: false, error: 'Guard ucuna ulaşılamadı.' }))
      return false
    }
  }, [refresh])

  return { ...feed, refresh, act }
}
