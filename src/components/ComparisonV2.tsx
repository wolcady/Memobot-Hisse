import type { MonitorEvaluation } from '../../shared/monitor'
import { decimal } from '../data/format'

const executionLabels = {
  ISLEM_SIRASI_DURDURULDU: 'İşlem sırasının durdurulduğu bildirildi',
  FIYAT_ADIMI_UYUSMAZLIGI: 'Fiyat, geçerli pay adımına uymuyor',
  SEANS_FIYATI_BEKLENIYOR: 'Seans fiyatı bekleniyor',
  RESMI_MARJ_BEKLENIYOR: 'Resmî fiyat marjı bekleniyor',
  FIYAT_MARJ_DISINDA: 'Fiyat resmî marjın dışında',
  FIYAT_MARJI_TEMASI: 'Fiyat marjına temas',
  ISLEM_HACMI_DOGRULANMADI: 'İşlem hacmi doğrulanamadı',
  MARJ_VE_HACIM_DOGRULANDI: 'Fiyat marjı ve hacim doğrulandı',
}
const decisionLabels: Record<string, string> = {
  BARRIER_ORDER_UNKNOWN: 'Hedef ve stop sırası belirsiz',
  TERMINAL_CONFIRMED: 'Takip seviyesi doğrulandı',
  FUNDAMENTAL_FILTER: 'Temel filtre eşiğinin altında',
  CRITICAL_DATA_UNAVAILABLE: 'Karar için veri bekleniyor',
  SETUP_INVALIDATED: 'Açık takipte geçersizlik doğrulandı',
  RISK_VETO: 'Risk filtresi yeni işlemi engelliyor',
  SIGNAL_CONFLICT: 'AL ve SAT teyitleri çelişiyor',
  SAME_OPEN_EPISODE: 'Önceki açık takip devam ediyor',
  POLICY_PENDING: 'V2 aday seçim eşiği onay bekliyor',
  ENTRY_RULE_NOT_MET: 'Yeni giriş koşulları karşılanmadı',
  FRESH_SETUP_REQUIRED: 'Yeni kapanış teyidi bekleniyor',
  REENTRY_CONFIRMED: 'Yeni giriş teyidi doğrulandı',
  FIRST_SETUP: 'İlk kurulum teyidi doğrulandı',
}

const familyLabels: Record<string, string> = {
  RULE_SETUP: 'Strateji teyidi', SUPPORT_REFERENCE: 'Destek', BREAKOUT_STRUCTURE: 'Kırılım',
  STRUCTURAL_STOP: 'Yapısal stop', RESISTANCE_ROOM: 'Direnç mesafesi', BIST_TREND: 'BIST trendi',
  BIST_BREADTH: 'Piyasa genişliği', SECTOR_STRENGTH: 'Sektör gücü', STOCK_SECTOR_STRENGTH: 'Hissenin sektöre göre gücü',
  VOLUME_CONFIRMATION: 'Göreli hacim', TURNOVER: 'İşlem tutarı',
}
const missingLabels = { setup: 'strateji', levels: 'seviyeler', market: 'BIST/sektör', liquidity: 'hacim/likidite' }

export function ComparisonV2({ comparison }: { comparison: NonNullable<MonitorEvaluation['comparisonV2']> }) {
  const { score, memory } = comparison
  return <details className="strategy-details">
    <summary>Teknik V2 karşılaştırması · {score.total === null ? 'Eksik veri' :
      decimal(score.total) + ' / 100' + (score.missingFamilies?.length ? ' · Kısmi' : '')}</summary>
    <p><strong>Karar gerekçesi</strong> · {decisionLabels[comparison.decision.reason]}</p>
    {!!comparison.decision.supporting?.length && <ul className="strategy-facts">
      {comparison.decision.supporting.map(reason => <li key={reason}>{decisionLabels[reason]}</li>)}
    </ul>}
    <dl className="detail-metrics">
      <div><dt>Botun strateji bileşeni</dt><dd>{decimal(score.breakdown.setup)} / 25</dd></div>
      {comparison.strategyScores?.map(row => <div key={row.strategyId + '/' + row.version}>
        <dt>{row.strategyId} kendi puanı</dt><dd>{decimal(row.score)} / 100</dd>
      </div>)}
      {comparison.combinedScore != null && <div><dt>V2 birleşik puan{score.missingFamilies?.length ? ' · Kısmi' : ''}</dt>
        <dd>{decimal(comparison.combinedScore)} / 100</dd></div>}
      <div><dt>İstatistik</dt><dd>{decimal(score.breakdown.statistics)}</dd></div>
      <div><dt>Seviyeler</dt><dd>{decimal(score.breakdown.levels)} / 25</dd></div>
      <div><dt>BIST ve sektör</dt><dd>{decimal(score.breakdown.market)} / 20</dd></div>
      <div><dt>Hacim ve likidite</dt><dd>{decimal(score.breakdown.liquidity)} / 15</dd></div>
      {memory && <div><dt>Öneri Hafızası</dt><dd>{
        memory.previousEpisode === 'OPEN' ? 'Önceki takip açık' :
          memory.freshSetup ? 'Yeni kapanış teyidi' :
            memory.previousEpisode === 'CLOSED' ? 'Yeni tetik bekleniyor' : 'Önceki sonuç yok'
      }</dd></div>}
      {memory?.expectedR != null && <div><dt>Geçmiş net R örneklemi</dt><dd>{decimal(memory.expectedR)} R ·
        {' '}{memory.symbolSample} hisse örneği / {memory.poolSample} benzer sonuç
        {memory.priorSource === 'SECTOR' ? ' · ' + memory.sectorSample + ' sektör örneği' : ''}</dd></div>}
    </dl>
    {score.missing.length > 0 && <p>Eksik ölçüm · {score.missing.map(key => missingLabels[key]).join(', ')}</p>}
    {!!score.missingFamilies?.length && <p>Eksik kanıt · {score.missingFamilies.map(family => familyLabels[family]).join(', ')}</p>}
    {comparison.usdEquivalent?.week != null && <p>BIST 100 USD eşdeğeri · 5 seans %{decimal(comparison.usdEquivalent.week)}</p>}
    {comparison.execution && <p>İşlem kontrolü · {executionLabels[comparison.execution.reason]}</p>}
    <ul className="strategy-facts">{score.accepted.map(item => <li key={item.family}>{item.id} · {decimal(item.points)} puan
      {item.observation && <> · Değer {decimal(item.observation.value)} · N={item.observation.sample}</>}</li>)}</ul>
    <p>Canlı aday sırası mevcut tarama politikasına göre hesaplanıyor.</p>
  </details>
}
