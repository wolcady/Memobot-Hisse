import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { initialBistSwingSelection } from '../shared/strategy'
import { useMonitorFeed } from './data/monitor'
import { isWatchSymbol, useWatchlists } from './data/watchlists'

function useWorkspaceState() {
  const watch = useWatchlists()
  const [technicalSelection, setTechnicalSelection] = useState(initialBistSwingSelection)
  const [message, setMessage] = useState<{ text: string; id: number }>()
  const monitor = useMonitorFeed()
  const recentReports = useRef<Set<string> | null>(null)

  useEffect(() => {
    if (!monitor.view) return
    const reports = monitor.view.reports
    const seen = recentReports.current
    recentReports.current = new Set(reports.map((report) => report.id))
    if (!seen) return
    const changed = reports.find((report) => report.kind !== 'CLOSE' && report.kind !== 'WEEKLY' && !seen.has(report.id) &&
      (report.entries.length || report.exits.length))
    if (changed) setMessage({
      text: 'Alım adayları güncellendi. ' + changed.entries.length + ' hisse girdi, ' + changed.exits.length + ' hisse çıktı.',
      id: Date.now(),
    })
  }, [monitor.view])

  useEffect(() => {
    if (!message) return
    const timeout = setTimeout(() => setMessage(undefined), 4100)
    return () => clearTimeout(timeout)
  }, [message])

  function addWatchlist(name: string) {
    const error = watch.addWatchlist(name)
    if (!error) setMessage({ text: 'İzleme listesi oluşturuldu.', id: Date.now() })
    return error
  }

  function toggleWatch(symbol: string) {
    if (!isWatchSymbol(symbol)) return
    const included = watch.toggleMembership(symbol)
    setMessage({
      text: included ? symbol + ' izleme listesine eklendi.' : symbol + ' izleme listesinden çıkarıldı.',
      id: Date.now(),
    })
  }

  return {
    monitor, technicalSelection, setTechnicalSelection, activeWatchlist: watch.activeWatchlist,
    watchlists: watch.watchlists, setWatchlistId: watch.setWatchlistId, addWatchlist, toggleWatch,
    setWatchMembership: watch.setMembership, watchlistsSaved: watch.saved,
    message, dismissMessage: () => setMessage(undefined),
  }
}

const WorkspaceContext = createContext<ReturnType<typeof useWorkspaceState> | null>(null)

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const workspace = useWorkspaceState()
  return <WorkspaceContext.Provider value={workspace}>{children}</WorkspaceContext.Provider>
}

export function useWorkspace() {
  const value = useContext(WorkspaceContext)
  if (!value) throw new Error('Çalışma alanı sağlayıcısı eksik.')
  return value
}
