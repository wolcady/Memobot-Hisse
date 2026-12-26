import { useState } from 'react'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { Badge, PageHeader, PanelHeading } from '../components/ui'
import { useQuantFactors, useQuantMarket } from '../data/quant'

/**
 * BQT-001 (BIST piyasa anlık görüntüsü) ve FAC-001 (faktörler) için görüntü. Her iki uç da
 * runtime'dan ilk kez burada çağrılıyor; kütüphane hiçbir metriği burada yeniden hesaplamaz,
 * yalnız sunucunun ürettiği değerleri gösterir. Pahalı olabileceği için otomatik yenilenmez.
 */

type Metric = { value: number | null; status: 'OK' | 'UNKNOWN'; reason?: string }

function pct(metric?: Metric): string {
  if (!metric || metric.status !== 'OK' || metric.value === null) return '—'
  return (metric.value * 100).toFixed(2) + '%'
}

function MetricCell({ metric }: { metric?: Metric }) {
  if (!metric || metric.status !== 'OK') return <span className="muted" title={metric?.reason}>—</span>
  return <>{pct(metric)}</>
}

export function QuantMarket() {
  const market = useQuantMarket()
  const factors = useQuantFactors()
  const [universe, setUniverse] = useState<'bist100' | 'all'>('bist100')

  const snapshot = market.snapshot as Record<string, unknown> | undefined
  const indexes = snapshot?.indexes as Record<string, Record<string, Metric>> | undefined
  const breadth = snapshot?.breadth as Record<string, Record<string, number | null>> | undefined
  const sectors = snapshot?.sectors as Array<Record<string, unknown>> | undefined
  const factorBody = factors.body as { rows?: Array<{ symbol: string; factors: { values: Record<string, Metric> } }>; failures?: Array<{ symbol: string; reason: string }>; fundamentalFactors?: { status: string; reason: string } } | undefined

  return (
    <div className="page-stack">
      <PageHeader
        title="Kantitatif Piyasa"
        description="BQT-001 BIST piyasa anlık görüntüsü ve FAC-001 faktörleri — kütüphane gerçek arşivden çalışır, hiçbir sayı burada uydurulmaz."
        actions={
          <button type="button" className="button" disabled={market.loading}
            onClick={() => void market.load({ universe })}>
            <RefreshCw size={15} className={market.loading ? 'spin' : ''} /> Anlık görüntü al
          </button>
        }
      />

      <section className="panel">
        <PanelHeading title="Piyasa anlık görüntüsü" description="İstek üzerine çalışır; zamanlayıcıya bağlı değildir (yüzlerce sembolün arşivi pahalı)." />
        <div className="agent-grid" style={{ marginBottom: 12 }}>
          <label>
            Evren:{' '}
            <select value={universe} onChange={event => setUniverse(event.target.value as 'bist100' | 'all')}>
              <option value="bist100">BIST 100</option>
              <option value="all">Tümü</option>
            </select>
          </label>
        </div>
        {market.error && <p className="muted"><AlertTriangle size={14} /> {market.error}</p>}
        {!snapshot && !market.error && <p className="muted">Henüz anlık görüntü alınmadı. "Anlık görüntü al" düğmesine basın.</p>}
        {indexes && (
          <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Endeks tablosu">
            <table className="fundamental-table">
              <thead><tr><th>Endeks</th><th>Nominal (TRY)</th><th>USD bazlı</th><th>Enflasyon düzeltmeli</th></tr></thead>
              <tbody>
                {Object.entries(indexes).map(([name, row]) => (
                  <tr key={name}>
                    <td>{name}</td>
                    <td><MetricCell metric={row.nominalTry} /></td>
                    <td><MetricCell metric={row.usd} /></td>
                    <td><MetricCell metric={row.realCpiAdjusted} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {breadth && (
          <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Piyasa genişliği">
            <table className="fundamental-table">
              <thead><tr><th>Grup</th><th>Uygun</th><th>Kapsanan</th><th>Yükselen</th><th>Düşen</th><th>Medyan getiri</th></tr></thead>
              <tbody>
                {Object.entries(breadth).map(([name, row]) => (
                  <tr key={name}>
                    <td>{name}</td>
                    <td>{row.eligible ?? '—'}</td>
                    <td>{row.covered ?? '—'}</td>
                    <td>{row.advancing ?? '—'}</td>
                    <td>{row.declining ?? '—'}</td>
                    <td>{row.medianReturn === null || row.medianReturn === undefined ? '—' : (row.medianReturn * 100).toFixed(2) + '%'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {sectors && sectors.length > 0 && (
          <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Sektör dağılımı">
            <table className="fundamental-table">
              <thead><tr><th>Sektör</th><th>Uygun</th><th>Kapsanan</th><th>Yükselen payı</th><th>Medyan getiri</th></tr></thead>
              <tbody>
                {sectors.map(row => (
                  <tr key={String(row.sector)}>
                    <td>{String(row.sector)}</td>
                    <td>{String(row.eligible)}</td>
                    <td>{String(row.covered)}</td>
                    <td>{row.advanceShare === null ? '—' : ((row.advanceShare as number) * 100).toFixed(1) + '%'}</td>
                    <td>{row.medianReturn === null ? '—' : ((row.medianReturn as number) * 100).toFixed(2) + '%'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel">
        <PanelHeading title="Faktörler (FAC-001)" description="Ham fiyat/hacim faktörleri gerçek arşivden; bilanço kalemleri eksikse açıkça MISSING işaretlenir, uydurulmaz." />
        <div className="agent-grid" style={{ marginBottom: 12 }}>
          <button type="button" className="button" disabled={factors.loading} onClick={() => void factors.load({})}>
            <RefreshCw size={15} className={factors.loading ? 'spin' : ''} /> Faktörleri hesapla
          </button>
        </div>
        {factors.error && <p className="muted"><AlertTriangle size={14} /> {factors.error}</p>}
        {factorBody?.fundamentalFactors?.status === 'MISSING' && (
          <p className="muted"><Badge tone="orange">Bilanço eksik</Badge> {factorBody.fundamentalFactors.reason}</p>
        )}
        {factorBody?.rows && factorBody.rows.length > 0 && (
          <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Faktör tablosu">
            <table className="fundamental-table">
              <thead><tr><th>Sembol</th><th>Momentum 20</th><th>Dönüş 1</th><th>Oynaklık 20</th><th>SMA20 farkı</th><th>Hacim (göreli)</th></tr></thead>
              <tbody>
                {factorBody.rows.map(row => (
                  <tr key={row.symbol}>
                    <td>{row.symbol}</td>
                    <td><MetricCell metric={row.factors.values.momentum20} /></td>
                    <td><MetricCell metric={row.factors.values.reversal1} /></td>
                    <td><MetricCell metric={row.factors.values.volatility20} /></td>
                    <td><MetricCell metric={row.factors.values.technicalSma20Gap} /></td>
                    <td><MetricCell metric={row.factors.values.volumeRelative20} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {factorBody?.failures && factorBody.failures.length > 0 && (
          <p className="muted">Hesaplanamayan: {factorBody.failures.map(f => f.symbol + ' (' + f.reason + ')').join(', ')}</p>
        )}
      </section>
    </div>
  )
}
