import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter, Link, Navigate, Route, Routes } from 'react-router-dom'
import '@fontsource-variable/inter'
import '@fontsource/ibm-plex-mono/latin-400.css'
import '@fontsource/ibm-plex-mono/latin-ext-400.css'
import '@fontsource/ibm-plex-mono/latin-500.css'
import '@fontsource/ibm-plex-mono/latin-ext-500.css'
import { Shell } from './components/Shell'
import { EmptyState } from './components/ui'
import { Agents } from './pages/Agents'
import { Backtest } from './pages/Backtest'
import { FundamentalStrategies } from './pages/FundamentalStrategies'
import { MarketPrices } from './pages/MarketPrices'
import { Notifications } from './pages/Notifications'
import { Opportunities } from './pages/Opportunities'
import { Overview } from './pages/Overview'
import { Scanner } from './pages/Scanner'
import { Settings } from './pages/Settings'
import { StockDetail } from './pages/StockDetail'
import { TechnicalStrategies } from './pages/TechnicalStrategies'
import { Watchlist } from './pages/Watchlist'
import { WorkspaceProvider } from './workspace'
import './styles.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HashRouter>
      <WorkspaceProvider>
        <Routes>
          <Route element={<Shell />}>
            <Route index element={<Overview />} />
            <Route path="fiyatlar" element={<MarketPrices />} />
            <Route path="firsatlar" element={<Navigate replace to="/" />} />
            <Route path="kapanis-listeleri" element={<Opportunities />} />
            <Route path="tarama" element={<Scanner />} />
            <Route path="izleme-listem" element={<Watchlist />} />
            <Route path="ajanlar" element={<Agents />} />
            <Route path="temel-stratejiler" element={<FundamentalStrategies />} />
            <Route path="teknik-stratejiler" element={<TechnicalStrategies />} />
            <Route path="backtest" element={<Backtest />} />
            <Route path="bildirimler" element={<Notifications />} />
            <Route path="ayarlar" element={<Settings />} />
            <Route path="hisse/:symbol" element={<StockDetail />} />
            <Route path="*" element={<section className="panel"><EmptyState title="Sayfa bulunamadı"
              action={<Link className="button primary" to="/">Otomatik taramaya dön</Link>} /></section>} />
          </Route>
        </Routes>
      </WorkspaceProvider>
    </HashRouter>
  </StrictMode>,
)
