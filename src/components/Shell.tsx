import {
  ArrowUpRight, Bell, Bookmark, CheckCircle2, ChevronRight, Cpu, Database,
  Activity, ChartCandlestick, History, Landmark, ListChecks, Menu, Settings2, X,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, matchPath, NavLink, Outlet, useLocation } from 'react-router-dom'
import { useWorkspace } from '../workspace'
import { Badge, ToneIcon } from './ui'
import { monitorStatus } from '../data/monitor'

const nav = [
  { to: '/', label: 'Otomatik Tarama', icon: ListChecks },
  { to: '/fiyatlar', label: 'Piyasa Fiyatları', icon: ChartCandlestick },
  { to: '/izleme-listem', label: 'İzleme Listem', icon: Bookmark },
  { to: '/ajanlar', label: 'Ajanlar', icon: Cpu },
  { to: '/temel-stratejiler', label: 'Temel Stratejiler', icon: Landmark },
  { to: '/teknik-stratejiler', label: 'Teknik Stratejiler', icon: Activity },
  { to: '/backtest', label: 'Tarihsel Doğrulama', icon: History },
  { to: '/bildirimler', label: 'Raporlar', icon: Bell },
  { to: '/ayarlar', label: 'Ayarlar', icon: Settings2 },
]

function Breadcrumbs() {
  const location = useLocation()
  const symbol = matchPath('/hisse/:symbol', location.pathname)?.params.symbol
  return (
    <div className="breadcrumbs">
      <Link to="/">Çalışma Alanı</Link>
      <ChevronRight size={13} aria-hidden="true" />
      {symbol ? <span className="crumb-current">{symbol.toUpperCase()}</span>
        : <span className="crumb-current">{nav.find(({ to }) => to === location.pathname)?.label ??
          (location.pathname === '/kapanis-listeleri' ? 'Kapanış Listeleri' : 'Sayfa bulunamadı')}</span>}
    </div>
  )
}

export function Shell() {
  const { monitor, message, dismissMessage } = useWorkspace()
  const [menuOpen, setMenuOpen] = useState(false)
  const { pathname } = useLocation()
  const status = monitor.view && monitorStatus[monitor.view.status]

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])

  useEffect(() => {
    if (!menuOpen) return
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenuOpen(false) }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [menuOpen])

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content" onClick={(event) => {
        event.preventDefault()
        document.getElementById('main-content')?.focus()
      }}>İçeriğe geç</a>
      {menuOpen && <button type="button" className="sidebar-backdrop" aria-label="Menüyü kapat" onClick={() => setMenuOpen(false)} />}
      <aside className={`sidebar ${menuOpen ? 'is-open' : ''}`} id="app-sidebar">
        <Link className="brand" to="/" onClick={() => setMenuOpen(false)}>
          <img src={`${import.meta.env.BASE_URL}mark.svg`} alt="" width="39" height="39" />
          <span><strong>MemoBot <span>Hisse</span></strong><small>BIST Analiz Terminali · v1</small></span>
        </Link>
        <nav className="side-nav" aria-label="Ana menü">
          <div className="nav-label">ÇALIŞMA ALANI</div>
          {nav.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} end className="nav-link" onClick={() => setMenuOpen(false)}>
              <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <Link to="/ayarlar" className="source-link" onClick={() => setMenuOpen(false)}>
            <ToneIcon tone={status?.tone ?? 'muted'} icon={Database} size={15} />
            <span><strong>Veri bağlantıları</strong><small>{monitor.unavailable ? 'Yerel bağlantı kesildi' : status?.label ?? 'Durum okunuyor'}</small></span>
            <ArrowUpRight size={14} className="source-link-arrow" aria-hidden="true" />
          </Link>
        </div>
      </aside>
      <div className="content-shell">
        <header className="topbar">
          <div className="topbar-left">
            <button className="icon-button menu-toggle" type="button" aria-label={menuOpen ? 'Menüyü kapat' : 'Menüyü aç'}
              aria-expanded={menuOpen} aria-controls="app-sidebar" onClick={() => setMenuOpen(!menuOpen)}>
              {menuOpen ? <X size={22} /> : <Menu size={22} />}
            </button>
            <Link to="/" className="mobile-brand" aria-label="MemoBot Hisse, Otomatik Tarama">
              <img src={`${import.meta.env.BASE_URL}mark.svg`} alt="" width="30" height="30" />
              <strong>Memobot Hisse</strong>
            </Link>
            <Breadcrumbs />
          </div>
          <div className="topbar-right">
            {pathname !== '/' && status && !monitor.unavailable &&
              <span className="topbar-monitor-status"><Badge tone={status.tone} dot>{status.label}</Badge></span>}
            <Link to="/bildirimler" className="icon-button topbar-bell" aria-label="Raporlar">
              <Bell size={18} strokeWidth={1.8} />
            </Link>
          </div>
        </header>
        <main id="main-content" className="main-content" tabIndex={-1}><Outlet /></main>
      </div>
      {message && (
        <div className="toast tone-teal" key={message.id} role="status">
          <CheckCircle2 size={19} />
          <span>{message.text}</span>
          <button type="button" className="icon-button" aria-label="Mesajı kapat" onClick={dismissMessage}><X size={16} /></button>
        </div>
      )}
    </div>
  )
}
