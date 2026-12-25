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
import { ModelLibrary } from './pages/ModelLibrary'
import { Portfolio } from './pages/Portfolio'
import { ModelPortfolio } from './pages/ModelPortfolio'
import { UsModelPortfolio } from './pages/UsModelPortfolio'
import { DailyAnalysis } from './pages/DailyAnalysis'
import { FundamentalStrategies } from './pages/FundamentalStrategies'
import { MarketPrices } from './pages/MarketPrices'
import { Notifications } from './pages/Notifications'
import { Opportunities } from './pages/Opportunities'
import { ControlCenter } from './pages/ControlCenter'
import { QuantMarket } from './pages/QuantMarket'
import { RiskGuard } from './pages/RiskGuard'
import { Overview } from './pages/Overview'
import { Performance } from './pages/Performance'
import { Scanner } from './pages/Scanner'
import { Research } from './pages/Research'
import { RecommendationMemory } from './pages/RecommendationMemory'
import { Settings } from './pages/Settings'
import { StockDetail } from './pages/StockDetail'
import { StrategyReplay } from './pages/StrategyReplay'
import { TechnicalStrategies } from './pages/TechnicalStrategies'
import { UsMarket } from './pages/UsMarket'
import { UsOptions } from './pages/UsOptions'
import { UsFundamentalFilters } from './pages/UsFundamentalFilters'
import { UsTechnicalScan } from './pages/UsTechnicalScan'
import { UsPaperRisk } from './pages/UsPaperRisk'
import { UsNotifications } from './pages/UsNotifications'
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
            <Route path="kontrol-merkezi" element={<ControlCenter />} />
            <Route path="kantitatif-piyasa" element={<QuantMarket />} />
            <Route path="risk-kill-switch" element={<RiskGuard />} />
            <Route path="gunluk-analiz" element={<DailyAnalysis />} />
            <Route path="istatistiksel-modeller" element={<ModelLibrary />} />
            <Route path="portfoy" element={<Portfolio />} />
            <Route path="model-portfoy" element={<ModelPortfolio />} />
            <Route path="abd-model-portfoy" element={<UsModelPortfolio />} />
            <Route path="fiyatlar" element={<MarketPrices />} />
            <Route path="abd-piyasasi" element={<UsMarket />} />
            <Route path="abd-opsiyon" element={<UsOptions />} />
            <Route path="abd-temel-filtre" element={<UsFundamentalFilters />} />
            <Route path="abd-teknik-tarama" element={<UsTechnicalScan />} />
            <Route path="abd-paper-risk" element={<UsPaperRisk />} />
            <Route path="abd-bildirimler" element={<UsNotifications />} />
            <Route path="firsatlar" element={<Navigate replace to="/" />} />
            <Route path="kapanis-listeleri" element={<Opportunities />} />
            <Route path="tarama" element={<Scanner />} />
            <Route path="izleme-listem" element={<Watchlist />} />
            <Route path="ajanlar" element={<Agents />} />
            <Route path="temel-stratejiler" element={<FundamentalStrategies />} />
            <Route path="teknik-stratejiler" element={<TechnicalStrategies />} />
            <Route path="backtest" element={<Backtest />} />
            <Route path="strateji-tekrar" element={<StrategyReplay />} />
            <Route path="bildirimler" element={<Notifications />} />
            <Route path="performans" element={<Performance />} />
            <Route path="gelismis-tarama" element={<Research key="gelismis-tarama" mode="scan" />} />
            <Route path="takip" element={<Research key="takip" mode="track" />} />
            <Route path="tahmin-arsivi" element={<Research key="tahmin-arsivi" mode="archive" />} />
            <Route path="oneri-hafizasi" element={<RecommendationMemory />} />
            <Route path="tahmin-performansi" element={<Research key="tahmin-performansi" mode="stats" />} />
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
