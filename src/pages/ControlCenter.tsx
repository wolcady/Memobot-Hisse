import { Activity, AlertTriangle, Gauge, Layers, TrendingUp } from 'lucide-react'
import { Badge, PageHeader, PanelHeading, ToneIcon } from '../components/ui'
import { engineLabels, fieldState, useControlCenter } from '../data/control-center'
import { shortTime } from '../data/format'
import { fieldStateCarriesValue } from '../../shared/control-center-contract'
import type { ControlCenterEngine, FieldState } from '../../shared/control-center-contract'

/**
 * Kontrol Merkezi. Sözleşmenin iki kuralı doğrudan bu ekranın biçimini belirliyor:
 *
 *  1. Motorlar arası defter birleştirme yasak (assertNoCrossEngineLedgerMixing). Bu yüzden burada
 *     hiçbir "toplam portföy" satırı yok. BIST, ABD hisse ve ABD opsiyon üç ayrı sütun; TRY ile USD
 *     toplanmıyor, model portföy ile gerçek defter de toplanmıyor.
 *  2. Bilinmeyen alana sayısal yer tutucu yasak (assertNoPlaceholderForUnknownField). Bilinmiyorsa
 *     tire görünür; sıfır yazılmaz.
 */

function StateChip({ state }: { state: FieldState }) {
  const view = fieldState[state]
  return <Badge tone={view.tone} dot>{view.label}</Badge>
}

/** Durum taşımayan alan için tire. Sunucu zaten null gönderiyor; burada ikinci kez korunuyor. */
function Value({ state, children }: { state: FieldState; children: React.ReactNode }) {
  const carries = fieldStateCarriesValue(state)
  return <>{carries && children !== null && children !== undefined ? children : '—'}</>
}

const engineOrder: ControlCenterEngine[] = ['BIST', 'US_EQUITY', 'US_OPTIONS']

export function ControlCenter() {
  const { snapshot, error, unavailable } = useControlCenter()

  if (error) return (
    <div className="page-stack">
      <PageHeader title="Kontrol Merkezi" description="Üç motorun bağlantı, pozisyon ve sonuç durumu." />
      <article className="panel">
        <div className="agent-card-heading"><ToneIcon icon={AlertTriangle} tone="red" size={20} /></div>
        <h2>Anlık görüntü reddedildi</h2>
        {/* Sunucu sozlesmeyi ihlal eden bir goruntuyu gondermektense 500 veriyor. Bozuk ekran yerine sebep. */}
        <p>{error}</p>
        <p className="muted">Sunucu, sözleşmeyi karşılamayan bir görüntüyü göstermektense reddediyor. Bu, verinin yokluğu değil, görüntünün tutarsızlığıdır.</p>
      </article>
    </div>
  )

  if (unavailable) return (
    <div className="page-stack">
      <PageHeader title="Kontrol Merkezi" description="Üç motorun bağlantı, pozisyon ve sonuç durumu." />
      <article className="panel"><p>Kontrol merkezi ucuna ulaşılamadı. Bağlantı dönünce kendiliğinden yenilenecek.</p></article>
    </div>
  )

  if (!snapshot) return (
    <div className="page-stack">
      <PageHeader title="Kontrol Merkezi" description="Üç motorun bağlantı, pozisyon ve sonuç durumu." />
      <article className="panel"><p>Anlık görüntü okunuyor…</p></article>
    </div>
  )

  return (
    <div className="page-stack">
      <PageHeader
        title="Kontrol Merkezi"
        description="Üç motorun bağlantı, pozisyon ve sonuç durumu. Defterler ayrı tutulur; farklı para birimleri ve farklı defter türleri toplanmaz."
        eyebrow={'Görüntü ' + shortTime(snapshot.generatedAt)}
      />

      <section className="panel">
        <PanelHeading title="Piyasa rejimi" description="Her piyasa kendi kaynağından; gerekçesiyle birlikte." />
        <div className="agent-grid">
          {snapshot.marketRegimes.map(regime => (
            <article className="panel agent-card" key={regime.market}>
              <div className="agent-card-heading"><ToneIcon icon={Gauge} tone="blue" size={20} /><StateChip state={regime.state} /></div>
              <div className="agent-title"><h3>{regime.market}</h3></div>
              <p><Value state={regime.state}>{regime.regime}</Value></p>
              <dl className="detail-metrics">
                <div><dt>Kaynak</dt><dd><Value state={regime.state}>{regime.source}</Value></dd></div>
                <div><dt>Tarih</dt><dd><Value state={regime.state}>{shortTime(regime.asOf ?? undefined)}</Value></dd></div>
              </dl>
              {regime.reason && <p className="muted">{regime.reason}</p>}
            </article>
          ))}
        </div>
      </section>

      <section className="panel">
        <PanelHeading title="Motor durumu" description="Bağlantı, seans, veri akışı ve fırsat üretimi ayrı ayrı." />
        <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Motor durumu">
          <table className="fundamental-table">
          <thead><tr><th>Motor</th><th>Bağlantı</th><th>Seans</th><th>Veri akışı</th><th>Fırsat</th></tr></thead>
          <tbody>
            {engineOrder.map(engine => {
              const row = snapshot.engineStatuses.find(status => status.engine === engine)
              if (!row) return null
              return (
                <tr key={engine}>
                  <td>{engineLabels[engine] ?? engine}</td>
                  <td><StateChip state={row.connectionState} /></td>
                  <td><StateChip state={row.sessionState} /></td>
                  <td><StateChip state={row.feedState} /></td>
                  <td><StateChip state={row.opportunityState} /></td>
                </tr>
              )
            })}
          </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <PanelHeading title="Pozisyonlar" description="Her motor kendi defteriyle. Model portföy ile gerçek defter ayrı satırlardır ve toplanmaz." />
        <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Pozisyonlar">
          <table className="fundamental-table">
          <thead><tr><th>Motor</th><th>Defter</th><th>Veri sınıfı</th><th>Adet</th><th>Para</th><th>Mark yaşı</th><th>Durum</th></tr></thead>
          <tbody>
            {snapshot.positions.map(row => (
              <tr key={row.engine + ':' + row.ledgerType}>
                <td>{engineLabels[row.engine] ?? row.engine}</td>
                <td>{row.ledgerType}</td>
                <td>{row.tradeDataClass}</td>
                <td><Value state={row.state}>{row.quantity}</Value></td>
                <td><Value state={row.state}>{row.currency}</Value></td>
                <td><Value state={row.state}>{row.markAgeSeconds === null ? null : row.markAgeSeconds + ' sn'}</Value></td>
                <td><StateChip state={row.state} />
                  {row.partialCoverage === true && <> <Badge tone="orange">Kapsam kısmi</Badge></>}</td>
              </tr>
            ))}
          </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <PanelHeading title="Kâr ve zarar" description="Gerçekleşen ve gerçekleşmemiş ayrı. Farklı para birimleri tek sayıya indirgenmez." />
        <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Kâr ve zarar">
          <table className="fundamental-table">
          <thead><tr><th>Motor</th><th>Defter</th><th>Gerçekleşen</th><th>Gerçekleşmemiş</th><th>Para</th><th>Komisyon</th><th>Durum</th></tr></thead>
          <tbody>
            {snapshot.pnl.map(row => (
              <tr key={row.engine + ':' + row.ledgerType}>
                <td>{engineLabels[row.engine] ?? row.engine}</td>
                <td>{row.ledgerType}</td>
                <td><Value state={row.state}>{row.realized}</Value></td>
                <td><Value state={row.state}>{row.unrealized}</Value></td>
                <td><Value state={row.state}>{row.currency}</Value></td>
                {/* Komisyon esasi acikanmadiysa kar rakami eksik okunur; bu yuzden ayri sutun. */}
                <td>{row.feeBasisDisclosed ? 'Dahil' : <Badge tone="orange">Açıklanmadı</Badge>}</td>
                <td><StateChip state={row.state} /></td>
              </tr>
            ))}
          </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <PanelHeading title="Sonuçlar" description="Kazanç ve kayıp adedi, payda açıklanmadan oran olarak sunulmaz." />
        <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Sonuçlar">
          <table className="fundamental-table">
          <thead><tr><th>Motor</th><th>Dönem</th><th>Tür</th><th>Kazanan</th><th>Kaybeden</th><th>Düşüş</th><th>Durum</th></tr></thead>
          <tbody>
            {snapshot.performance.map(row => (
              <tr key={row.engine + ':' + row.period + ':' + row.resultType}>
                <td>{engineLabels[row.engine] ?? row.engine}</td>
                <td>{row.period}</td>
                <td>{row.resultType}</td>
                <td><Value state={row.state}>{row.winCount}</Value></td>
                <td><Value state={row.state}>{row.lossCount}</Value></td>
                <td><Value state={row.state}>{row.drawdown}</Value></td>
                <td><StateChip state={row.state} />
                  {!row.denominatorDisclosed && <> <Badge tone="orange">Payda yok</Badge></>}</td>
              </tr>
            ))}
          </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <PanelHeading title="Veri tazeliği" description="Gözlem ve alınma anı ayrı; eşik hangi kaynaktan geldiği yazılı." />
        <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Veri tazeliği">
          <table className="fundamental-table">
          <thead><tr><th>Motor</th><th>Kaynak</th><th>Gözlem</th><th>Alınma</th><th>Eşik kaynağı</th><th>Hak sınıfı</th><th>Durum</th></tr></thead>
          <tbody>
            {snapshot.feedAges.map(row => (
              <tr key={row.engine + ':' + (row.source ?? 'yok')}>
                <td>{engineLabels[row.engine] ?? row.engine}</td>
                <td><Value state={row.state}>{row.source}</Value></td>
                <td><Value state={row.state}>{shortTime(row.observedAt ?? undefined)}</Value></td>
                <td><Value state={row.state}>{shortTime(row.receivedAt ?? undefined)}</Value></td>
                <td><Value state={row.state}>{row.staleThresholdSource}</Value></td>
                <td><Value state={row.state}>{row.rightsClass}</Value></td>
                <td><StateChip state={row.state} /></td>
              </tr>
            ))}
          </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <PanelHeading title="Seans" description="Tatil ve erken kapanış, takvim doğrulanmadan varsayılmaz." />
        <div className="agent-grid">
          {snapshot.sessions.map(session => (
            <article className="panel agent-card" key={session.market}>
              <div className="agent-card-heading"><ToneIcon icon={Activity} tone="teal" size={20} /><StateChip state={session.state} /></div>
              <div className="agent-title"><h3>{session.market}</h3></div>
              <dl className="detail-metrics">
                <div><dt>Saat dilimi</dt><dd><Value state={session.state}>{session.timezone}</Value></dd></div>
                <div><dt>Tatil</dt><dd><Value state={session.state}>{session.isHoliday === null ? null : session.isHoliday ? 'Evet' : 'Hayır'}</Value></dd></div>
                <div><dt>Erken kapanış</dt><dd><Value state={session.state}>{session.isEarlyClose === null ? null : session.isEarlyClose ? 'Evet' : 'Hayır'}</Value></dd></div>
              </dl>
            </article>
          ))}
        </div>
      </section>

      <section className="panel">
        <PanelHeading title="Fırsatlar" description="Aday sayısı ve kimlikleri; doğrulanmış sıfır ile bilinmeyen ayrı görünür." />
        <div className="agent-grid">
          {snapshot.opportunities.map(row => (
            <article className="panel agent-card" key={row.engine}>
              <div className="agent-card-heading"><ToneIcon icon={row.state === 'AVAILABLE' ? TrendingUp : Layers} tone="purple" size={20} /><StateChip state={row.state} /></div>
              <div className="agent-title"><h3>{engineLabels[row.engine] ?? row.engine}</h3></div>
              <dl className="detail-metrics"><div><dt>Aday</dt><dd><Value state={row.state}>{row.count}</Value></dd></div></dl>
              <p className="muted">{fieldState[row.state].detail}</p>
            </article>
          ))}
        </div>
      </section>
    </div>
  )
}
