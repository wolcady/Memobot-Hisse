import { useEffect, useState } from 'react'
import { usResearchMetrics } from '../../shared/us-market'
import type { UsFundamentalResearch as ResearchView } from '../../shared/us-market'
import { usMarketRequest } from '../data/us-market'

const time = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', dateStyle: 'short', timeStyle: 'short' })
const usd = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'USD' })
const value = (amount: number | null) => amount === null ? '—' : usd.format(amount)

export function UsFundamentalResearch({ symbol, fiscalEnd }: { symbol: string; fiscalEnd: string | null }) {
  const [view, setView] = useState<ResearchView>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => {
    let active = true
    void usMarketRequest<ResearchView>('fundamentalResearch', { symbol }).then(result => {
      if (active) setView(result)
    }).catch((error: Error) => { if (active) setMessage(error.message) })
    return () => { active = false }
  }, [symbol])

  async function run(action: 'openbb' | 'agents') {
    setBusy(true)
    setMessage('')
    try { setView(await usMarketRequest<ResearchView>(action, { symbol })) }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Araştırma tamamlanamadı.') }
    finally { setBusy(false) }
  }

  return <div>
    <h3>Temel analiz araştırması</h3>
    {view?.pythonAvailable === false && <p>ABD araştırma ortamı henüz kurulmadı.</p>}
    <div className="settings-connection-actions">
      <button type="button" className="button secondary small" disabled={busy || !view?.pythonAvailable || !fiscalEnd}
        onClick={() => void run('openbb')}>OpenBB ile karşılaştır</button>
      <button type="button" className="button secondary small"
        disabled={busy || !view?.pythonAvailable || !view.agentsConfigured || !view.eligible || view.usedToday >= 3}
        onClick={() => void run('agents')}>TradingAgents raporu oluştur</button>
    </div>
    {view && <p>{!view.agentsConfigured ? 'TradingAgents anahtarı ve modeli Ayarlar → Bağlantılar bölümünde girilir.'
      : !view.eligible ? 'TradingAgents, bugün temel filtreden geçen ve teknik sinyal üreten hisseler için kullanılabilir.'
        : `Günlük araştırma denemesi ${view.usedToday}/3 · Model isteği API ücreti doğurabilir.`}</p>}
    {busy && <p role="status">Araştırma çalışıyor…</p>}
    {message && <p role="alert">{message}</p>}
    {view?.openbb && <div>
      <h4>OpenBB · SEC karşılaştırması</h4>
      <p>{view.openbb.fiscalEnd} · USD · OpenBB SEC {view.openbb.version} · {time.format(new Date(view.openbb.at))}</p>
      <p>OpenBB ilk yıllık bildirimi kullanır. Sonraki düzeltmeler ve alan eşleştirmeleri fark oluşturabilir.</p>
      <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="OpenBB SEC karşılaştırması"><table className="fundamental-table">
        <thead><tr><th scope="col">Ölçüm</th><th scope="col">SEC EDGAR</th><th scope="col">OpenBB</th><th scope="col">Fark</th></tr></thead>
        <tbody>{view.openbb.comparisons.map(row => <tr key={row.metric}>
          <th scope="row">{usResearchMetrics[row.metric]}</th><td>{value(row.edgar)}</td><td>{value(row.openbb)}</td>
          <td>{value(row.openbb === null || row.edgar === null ? null : row.openbb - row.edgar)}</td>
        </tr>)}</tbody>
      </table></div>
    </div>}
    {view?.agents && <div>
      <h4>TradingAgents · Model yorumu</h4>
      <p>{view.agents.model} · TradingAgents {view.agents.version} · {time.format(new Date(view.agents.at))}</p>
      <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{view.agents.text}</p>
      {!!view.agents.sources.length && <ul>{view.agents.sources.map(source =>
        <li key={source.accession}><a href={source.url} target="_blank" rel="noreferrer">SEC bildirimi · {source.filed}</a></li>)}</ul>}
    </div>}
  </div>
}
