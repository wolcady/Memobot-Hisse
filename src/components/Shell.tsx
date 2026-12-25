import {
  Activity, ArrowUpRight, Bell, Bookmark, ChartCandlestick, CheckCircle2, ChevronRight, ChevronsLeft, ChevronsRight,
  Cpu, Database, Gauge, History, Landmark, ListChecks, Menu, MessageCircle, Moon, Search, Settings2, ShieldAlert, Sigma,
  Sun, Target, Wallet, X,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, matchPath, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import type { MonitorView } from '../../shared/monitor'
import { change } from '../data/format'
import { monitorStatus } from '../data/monitor'
import type { Tone } from '../data/types'
import { useWorkspace } from '../workspace'
import { ToneIcon } from './ui'
import { usMarketRequest } from '../data/us-market'
import type { UsOverviewSearchRow } from '../../shared/us-market'

type NavItem = { to: string; label: string; icon: LucideIcon }
const navGroups: { label: string; items: NavItem[] }[] = [
  {
    label: 'Piyasa', items: [
      { to: '/kontrol-merkezi', label: 'Kontrol Merkezi', icon: Gauge },
      { to: '/', label: 'Otomatik Tarama', icon: ListChecks },
      { to: '/gunluk-analiz', label: 'Günlük Analiz', icon: MessageCircle },
      { to: '/fiyatlar', label: 'Piyasa Fiyatları', icon: ChartCandlestick },
      { to: '/abd-piyasasi', label: 'ABD Piyasası', icon: Landmark },
      { to: '/abd-opsiyon', label: 'ABD Opsiyonları', icon: Target },
      { to: '/izleme-listem', label: 'İzleme Listem', icon: Bookmark },
      { to: '/portfoy', label: 'Portföy', icon: Wallet },
      { to: '/model-portfoy', label: 'BIST Model Portföy', icon: Target },
      { to: '/abd-model-portfoy', label: 'ABD Model Portföy', icon: Target },
    ],
  },
  {
    label: 'Tahmin', items: [
      { to: '/gelismis-tarama', label: 'Gelişmiş Hisse Tarama', icon: ChartCandlestick },
      { to: '/takip', label: 'Seçilmiş Hisse Takibi', icon: Target },
      { to: '/tahmin-arsivi', label: 'Hisse Tahmin Arşivi', icon: History },
      { to: '/oneri-hafizasi', label: 'Öneri Hafızası', icon: Database },
      { to: '/tahmin-performansi', label: 'Tahmin ve Strateji Performansı', icon: Activity },
    ],
  },
  {
    label: 'Analiz', items: [
      { to: '/temel-stratejiler', label: 'Temel Stratejiler', icon: Landmark },
      { to: '/teknik-stratejiler', label: 'Teknik Stratejiler', icon: Activity },
      { to: '/backtest', label: 'Tarihsel Doğrulama', icon: History },
      { to: '/performans', label: 'Başarı Oranı', icon: Target },
      { to: '/istatistiksel-modeller', label: 'İstatistiksel Modeller', icon: Activity },
      { to: '/kantitatif-piyasa', label: 'Kantitatif Piyasa', icon: Sigma },
    ],
  },
  {
    label: 'Sistem', items: [
      { to: '/ajanlar', label: 'Ajanlar', icon: Cpu },
      { to: '/bildirimler', label: 'Raporlar', icon: Bell },
      { to: '/risk-kill-switch', label: 'Risk Kill Switch', icon: ShieldAlert },
      { to: '/ayarlar', label: 'Ayarlar', icon: Settings2 },
    ],
  },
]
const nav = navGroups.flatMap((group) => group.items)

function readSetting(key: string) {
  try { return localStorage.getItem(key) } catch { return null }
}
function writeSetting(key: string, value: string) {
  try { localStorage.setItem(key, value) } catch { /* tarayıcı depolaması kapalı olabilir */ }
}

type Theme = 'dark' | 'light'
function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => readSetting('memobot-theme') === 'light' ? 'light' : 'dark')
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#f4f5f8' : '#07090d')
    writeSetting('memobot-theme', theme)
  }, [theme])
  return [theme, () => setTheme(theme === 'dark' ? 'light' : 'dark')] as const
}

function useNow(intervalMs: number) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs])
  return now
}

const istanbulClock = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit' })

export function sessionPhase(view: MonitorView | undefined, now: number): { label: string; tone: Tone; live: boolean } {
  const session = view?.session
  if (!session) return { label: 'Seans bilgisi yok', tone: 'muted', live: false }
  const at = (value: string) => Date.parse(value)
  if (now < at(session.preOpenAt)) return { label: 'Seans öncesi', tone: 'muted', live: false }
  if (now < at(session.openAt)) return { label: 'Açılış öncesi', tone: 'orange', live: true }
  if (now < at(session.continuousEndAt)) return { label: 'Seans açık', tone: 'green', live: true }
  if (now < at(session.closeAt)) return { label: 'Kapanış seansı', tone: 'orange', live: true }
  return { label: 'Seans kapandı', tone: 'muted', live: false }
}

function Breadcrumbs() {
  const location = useLocation()
  const symbol = matchPath('/hisse/:symbol', location.pathname)?.params.symbol
  const current = symbol ? symbol.toUpperCase() : nav.find(({ to }) => to === location.pathname)?.label ??
    (location.pathname === '/kapanis-listeleri' ? 'Kapanış Listeleri' : 'Sayfa bulunamadı')
  return (
    <div className="breadcrumbs">
      <Link to="/">Çalışma Alanı</Link>
      <ChevronRight size={13} aria-hidden="true" />
      <span className="crumb-current">{current}</span>
    </div>
  )
}

function SymbolSearch({ view }: { view?: MonitorView }) {
  const navigate = useNavigate()
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [usSymbols, setUsSymbols] = useState<UsOverviewSearchRow[]>([])
  useEffect(() => {
    if (!open) return
    let alive = true
    void usMarketRequest<UsOverviewSearchRow[]>(undefined,undefined,'search').then(rows=>{if(alive)setUsSymbols(rows)}).catch(()=>{})
    return ()=>{alive=false}
  },[open])

  const symbols = useMemo(() => {
    const seen = new Map<string, string>()
    for (const row of [...(view?.universe ?? []), ...(view?.candidates ?? []), ...(view?.evaluations ?? [])]) if (!seen.has(row.symbol)) seen.set(row.symbol, row.name)
    return [...seen].map(([symbol, name]) => ({ symbol, name, market: 'BIST' })).concat(usSymbols.map(row=>({symbol:row.symbol,name:row.name,market:row.exchange})))
  }, [view, usSymbols])

  const term = query.trim().toLocaleUpperCase('tr-TR')
  const code = query.trim().toUpperCase()
  const matches = term ? symbols.filter(({ symbol, name }) => symbol.startsWith(code) || name.toLocaleUpperCase('tr-TR').includes(term) || name.toUpperCase().includes(code)).sort((a,b)=>Number(b.symbol===code)-Number(a.symbol===code)||Number(b.symbol.startsWith(code))-Number(a.symbol.startsWith(code))).slice(0, 8) : []

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.key === 'k' && (event.metaKey || event.ctrlKey)) || (event.key === '/' && !(event.target instanceof HTMLInputElement) && !(event.target instanceof HTMLTextAreaElement))) {
        event.preventDefault()
        input.current?.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  function go(symbol: string, market = 'BIST') {
    const clean = symbol.trim().toUpperCase()
    if (market === 'BIST' && !/^[A-Z0-9]{1,16}$/.test(clean)) return
    if (market !== 'BIST' && !usSymbols.some(row=>row.symbol===clean && row.exchange===market)) return
    navigate(market==='BIST'?'/hisse/'+clean:'/abd-piyasasi?symbol='+encodeURIComponent(clean))
    setQuery('')
    setOpen(false)
    input.current?.blur()
  }

  return (
    <div className="symbol-search" role="search">
      <Search size={15} aria-hidden="true" onClick={() => input.current?.focus()} />
      <input ref={input} value={query} placeholder="Hisse ara… (THYAO, AAPL)" aria-label="Hisse ara"
        role="combobox" aria-expanded={open && matches.length > 0} aria-controls="symbol-search-results" aria-autocomplete="list"
        onChange={(event) => { setQuery(event.target.value); setOpen(true); setActive(0) }}
        onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') { event.preventDefault(); setActive((active + 1) % Math.max(matches.length, 1)) }
          else if (event.key === 'ArrowUp') { event.preventDefault(); setActive((active - 1 + matches.length) % Math.max(matches.length, 1)) }
          else if (event.key === 'Enter') go(matches[active]?.symbol ?? query, matches[active]?.market)
          else if (event.key === 'Escape') { setQuery(''); input.current?.blur() }
        }} />
      <kbd aria-hidden="true">Ctrl K</kbd>
      {open && matches.length > 0 && (
        <ul className="search-results" id="symbol-search-results" role="listbox">
          {matches.map((row, index) => (
            <li key={row.market+'/'+row.symbol}>
              <button type="button" role="option" aria-selected={index === active} onMouseDown={(event) => event.preventDefault()}
                onClick={() => go(row.symbol,row.market)}>
                <strong>{row.symbol} · {row.market}</strong><span>{row.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const quoteValue = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 4 })

function Ticker({ view }: { view?: MonitorView }) {
  const quotes = view?.marketContext?.quotes ?? []
  if (!quotes.length) return null
  const row = quotes.map((quote) => (
    <span className="ticker-item" key={quote.label}>
      <b>{quote.label}</b>
      <span className="mono">{quoteValue.format(quote.value)}</span>
      <span className={'chg ' + (quote.change > 0 ? 'positive' : quote.change < 0 ? 'negative' : '')}>{change(quote.change)}</span>
    </span>
  ))
  return (
    <div className="ticker" aria-label="Piyasa göstergeleri (son bülten)">
      <div className="ticker-track"><div className="ticker-group">{row}</div><div className="ticker-group" aria-hidden="true">{row}</div></div>
    </div>
  )
}

export function Shell() {
  const { monitor, message, dismissMessage } = useWorkspace()
  const [menuOpen, setMenuOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(() => readSetting('memobot-rail') === 'collapsed')
  const [theme, toggleTheme] = useTheme()
  const { pathname } = useLocation()
  const now = useNow(15_000)
  const status = monitor.view && monitorStatus[monitor.view.status]
  const phase = sessionPhase(monitor.view, now)
  const candidateCount = monitor.view?.candidates.length ?? 0

  useEffect(() => { window.scrollTo(0, 0) }, [pathname])
  useEffect(() => { writeSetting('memobot-rail', collapsed ? 'collapsed' : 'open') }, [collapsed])
  useEffect(() => {
    if (!menuOpen) return
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenuOpen(false) }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [menuOpen])

  return (
    <div className={`app-shell ${collapsed ? 'is-collapsed' : ''}`}>
      <a className="skip-link" href="#main-content" onClick={(event) => {
        event.preventDefault()
        document.getElementById('main-content')?.focus()
      }}>İçeriğe geç</a>
      {menuOpen && <button type="button" className="sidebar-backdrop" aria-label="Menüyü kapat" onClick={() => setMenuOpen(false)} />}
      <aside className={`sidebar ${menuOpen ? 'is-open' : ''}`} id="app-sidebar">
        <Link className="brand" to="/" onClick={() => setMenuOpen(false)} title="MemoBot Hisse">
          <span className="brand-mark" aria-hidden="true"><ChartCandlestick size={18} strokeWidth={2.1} /></span>
          <span><strong>MemoBot <span>Hisse</span></strong><small>BIST ve ABD analiz terminali</small></span>
        </Link>
        <nav className="side-nav" aria-label="Ana menü">
          {navGroups.map((group) => (
            <div key={group.label} role="group" aria-label={group.label}>
              <div className="nav-label">{group.label}</div>
              {group.items.map(({ to, label, icon: Icon }) => (
                <NavLink key={to} to={to} end className="nav-link" title={collapsed ? label : undefined} onClick={() => setMenuOpen(false)}>
                  <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
                  <span>{label}</span>
                  {to === '/' && candidateCount > 0 && <b className="nav-count" aria-label={candidateCount + ' aday'}>{candidateCount}</b>}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <Link to="/ayarlar" className="source-link" onClick={() => setMenuOpen(false)} title="Veri bağlantıları">
            <ToneIcon tone={monitor.unavailable ? 'red' : status?.tone ?? 'muted'} icon={Database} size={15} />
            <span><strong>Veri bağlantıları</strong><small>{monitor.unavailable ? 'Yerel bağlantı kesildi' : status?.label ?? 'Durum okunuyor'}</small></span>
            <ArrowUpRight size={14} className="source-link-arrow" aria-hidden="true" />
          </Link>
          <button type="button" className="collapse-button" onClick={() => setCollapsed(!collapsed)} aria-pressed={collapsed}
            aria-label={collapsed ? 'Menüyü genişlet' : 'Menüyü daralt'}>
            {collapsed ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}<span>Menüyü daralt</span>
          </button>
        </div>
      </aside>
      <div className="content-shell">
        <header className="topbar">
          <div className="topbar-row">
            <div className="topbar-left">
              <button className="icon-button menu-toggle" type="button" aria-label={menuOpen ? 'Menüyü kapat' : 'Menüyü aç'}
                aria-expanded={menuOpen} aria-controls="app-sidebar" onClick={() => setMenuOpen(!menuOpen)}>
                {menuOpen ? <X size={20} /> : <Menu size={20} />}
              </button>
              <Link to="/" className="mobile-brand" aria-label="MemoBot Hisse, Otomatik Tarama">
                <span className="brand-mark" aria-hidden="true" style={{ width: 28, height: 28, borderRadius: 8 }}><ChartCandlestick size={15} /></span>
                <strong>MemoBot</strong>
              </Link>
              <Breadcrumbs />
            </div>
            <div className="topbar-right">
              <SymbolSearch view={monitor.view} />
              <span className={`session-pill tone-${phase.tone}`} title="İstanbul saati">
                <span className={`pulse ${phase.live ? 'is-live' : ''}`} aria-hidden="true" />
                <span className="session-label">{phase.label}</span>
                <strong>{istanbulClock.format(now)}</strong>
              </span>
              <button type="button" className="icon-button topbar-icon" onClick={toggleTheme}
                aria-label={theme === 'dark' ? 'Açık temaya geç' : 'Koyu temaya geç'} title={theme === 'dark' ? 'Açık tema' : 'Koyu tema'}>
                {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
              </button>
              <Link to="/bildirimler" className="icon-button topbar-icon" aria-label="Raporlar" title="Raporlar">
                <Bell size={16} strokeWidth={1.8} />
              </Link>
            </div>
          </div>
          <Ticker view={monitor.view} />
        </header>
        <main id="main-content" className="main-content" tabIndex={-1}><Outlet /></main>
      </div>
      {message && (
        <div className="toast tone-green" key={message.id} role="status">
          <CheckCircle2 size={18} />
          <span>{message.text}</span>
          <button type="button" className="icon-button" aria-label="Mesajı kapat" onClick={dismissMessage}><X size={15} /></button>
        </div>
      )}
    </div>
  )
}
