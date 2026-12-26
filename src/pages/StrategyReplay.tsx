import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { strategyReplayPath } from '../../shared/strategy-replay'
import type { ReplayModelChoice, ReplayObservedTrade, ReplaySummary, StrategyReplayConfig, StrategyReplayView } from '../../shared/strategy-replay'
import { Field, PageHeader, PanelHeading } from '../components/ui'
import { UsForwardEvidence } from '../components/UsForwardEvidence'
import { dateKey } from '../data/format'

const stamp = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', dateStyle: 'short', timeStyle: 'short' })
const decimal = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 3 })
const fmt = (value: number | null) => value === null ? '—' : decimal.format(value)
const statuses: Record<ReplayObservedTrade['status'], string> = {
  TARGET: 'Kâr al', STOP: 'Zarar kes', SESSION_END: 'Seans sonu', TIMEOUT: 'Mum sınırı',
  NO_TRIGGER: 'Giriş yok', DATA_MISSING: 'Veri eksik',
}
const limit = 25

async function requestReplay(path: string, config?: object) {
  const response = await fetch(path, config ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(config),
  } : { cache: 'no-store' })
  const result = await response.json().catch(() => null) as (StrategyReplayView & { error?: string }) | null
  if (!response.ok || !result) throw new Error(result?.error ?? 'Strateji doğrulama raporu alınamadı.')
  return result
}

export function StrategyReplay() {
  const [params] = useSearchParams()
  const [config, setConfig] = useState<StrategyReplayConfig>(() => ({
    market: params.get('piyasa') === 'us' ? 'US' : 'BIST', from: dateKey(new Date(Date.now() - 28 * 86_400_000).toISOString()),
    through: dateKey(new Date().toISOString()), holdoutFrom: null, symbol: null, strategy: null, version: null,
    usFeed: 'iex', maxHoldBars: 12, commissionBps: 0, slippageBps: 0, compareParameters: false, checkPyBroker: false,
  }))
  const [view, setView] = useState<StrategyReplayView>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [page, setPage] = useState(0)
  const today = dateKey(new Date().toISOString())

  useEffect(() => {
    let active = true
    void requestReplay(strategyReplayPath).then(value => {
      if (active) setView(value)
    }).catch((reason: Error) => { if (active) setError(reason.message) })
    return () => { active = false }
  }, [])

  function edit(update: Partial<StrategyReplayConfig>) { setConfig(value => ({ ...value, ...update })) }
  async function load(id?: string) {
    setBusy(true)
    setError('')
    try {
      const path = id ? strategyReplayPath + '?id=' + encodeURIComponent(id) : strategyReplayPath
      setView(await requestReplay(path, id ? undefined : config))
      setPage(0)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Çalışma tamamlanamadı.') }
    finally { setBusy(false) }
  }
  const report = view?.report
  return <div className="page-stack">
    <PageHeader title="BIST ve ABD Strateji Doğrulama"
      actions={<Link className="button secondary" to={config.market === 'BIST' ? '/backtest' : '/abd-teknik-tarama'}>Piyasa ekranına dön</Link>} />
    {config.market === 'US' && <UsForwardEvidence />}
    <section className="panel">
      <PanelHeading title="Arşivlenmiş sinyalleri sınama"
        description="Karardan sonraki 15 dakikalık mumlar, aynı seansın sınırları ve piyasanın kendi kıyas endeksi kullanılır." />
      <form className="settings-body" onSubmit={event => { event.preventDefault(); if (!busy) void load() }}>
        <div className="settings-fields">
          <Field label="Piyasa"><select value={config.market} disabled={busy} onChange={event => edit({
            market: event.target.value === 'US' ? 'US' : 'BIST', strategy: null, version: null, frozenModelId: null,
          })}>
            <option value="BIST">BIST</option><option value="US">ABD</option>
          </select></Field>
          {config.market === 'US' && <Field label="Fiyat akışı"><select value={config.usFeed} disabled={busy}
            onChange={event => edit({ usFeed: event.target.value === 'sip' ? 'sip' : 'iex' })}><option value="iex">IEX</option><option value="sip">SIP</option></select></Field>}
          <Field label="Başlangıç"><input type="date" required value={config.from} disabled={busy} onChange={event => edit({ from: event.target.value })} /></Field>
          <Field label="Bitiş"><input type="date" required value={config.through} disabled={busy} onChange={event => edit({ through: event.target.value })} /></Field>
          <Field label="Ayrı değerlendirme başlangıcı"><input type="date" value={config.holdoutFrom ?? ''} required={config.compareParameters} disabled={busy}
            onChange={event => edit({ holdoutFrom: event.target.value || null })} /></Field>
          <Field label="Sembol"><input value={config.symbol ?? ''} maxLength={20} disabled={busy} placeholder="Tümü"
            onChange={event => edit({ symbol: event.target.value.toUpperCase().trim() || null })} /></Field>
          <Field label="Strateji kodu"><input value={config.strategy ?? ''} maxLength={96} disabled={busy}
            placeholder={config.market === 'BIST' ? 'Örn. S01' : 'Örn. EMA_V2'} onChange={event => edit({ strategy: event.target.value || null })} /></Field>
          <Field label="Strateji sürümü"><input value={config.version ?? ''} maxLength={96} disabled={busy} placeholder="Tümü"
            onChange={event => edit({ version: event.target.value || null })} /></Field>
          <Field label="Azami 15 dakikalık mum"><input required type="number" min="1" max="40" disabled={busy} value={config.maxHoldBars}
            onChange={event => edit({ maxHoldBars: Number(event.target.value) })} /></Field>
          <Field label="Komisyon (baz puan)"><input required type="number" min="0" max="300" disabled={busy} value={config.commissionBps}
            onChange={event => edit({ commissionBps: Number(event.target.value) })} /></Field>
          <Field label="Kayma (baz puan)"><input required type="number" min="0" max="300" disabled={busy} value={config.slippageBps}
            onChange={event => edit({ slippageBps: Number(event.target.value) })} /></Field>
          {config.market === 'BIST' && !!view?.frozenModels.length && <Field label="Sabitlenmiş model"><select value={config.frozenModelId ?? ''}
            disabled={busy} onChange={event => {
              const item = view.frozenModels.find(model => model.id === event.target.value)
              edit(item ? { frozenModelId: item.id, from: item.from, through: item.through, holdoutFrom: null, compareParameters: false } : { frozenModelId: null })
            }}><option value="">Model kıyası yok</option>
            {view.frozenModels.map(item => <option key={item.id} value={item.id}>{item.title} · {item.from} – {item.through}</option>)}
          </select></Field>}
        </div>
        <p><label><input type="checkbox" disabled={busy} checked={config.compareParameters}
          onChange={event => edit({ compareParameters: event.target.checked })} /> Zarar kes ve hedef katsayılarını kıyasla</label></p>
        <p><label><input type="checkbox" disabled={busy} checked={config.checkPyBroker}
          onChange={event => edit({ checkPyBroker: event.target.checked })} /> PyBroker çıkış ve maliyet muhasebesini kontrol et</label></p>
        <button className="button primary small" type="submit" disabled={busy || config.through > today}>Doğrulamayı çalıştır</button>
        {config.through > today && <p>Seçilen değerlendirme dönemi henüz tamamlanmadı.</p>}
        <p role="status">{busy ? 'Rapor hazırlanıyor…' : error}</p>
      </form>
    </section>
    {config.market === 'BIST' && <FrozenModelForm disabled={busy} onSave={value => setView(current => ({
      ...value, report: current?.report ?? null,
    }))} />}
    <section className="panel">
      <PanelHeading title="Rapor arşivi" />
      <div className="settings-body">
        <Field label="Kayıt"><select value={report?.id ?? ''} disabled={busy} onChange={event => { if (event.target.value) void load(event.target.value) }}>
          <option value="">Bir çalışma seç</option>
          {view?.reports.map(item => <option key={item.id} value={item.id}>{item.market === 'US' ? 'ABD' : 'BIST'} ·
            {' '}{stamp.format(new Date(item.at))} · {item.resolved} kapanış</option>)}
        </select></Field>
        {report && <>
          <p>{report.config.market === 'BIST' ? 'BIST' : 'ABD'} · {report.currency} · {report.benchmark} · {report.config.from} – {report.config.through}</p>
          <p>Sürümü veya zaman damgası eksik plan {report.skippedUnversioned} · Çalışma sınırı dışında {report.omittedByLimit}</p>
          <p>Aynı mumda iki seviye görülürse zarar kes önce kabul edilir. Kıyas getirisi, giriş ve çıkışla eşleşen mumlardan hesaplanır.</p>
          <Summary label="Toplam" row={report.overall} />
          {report.holdout && <Summary label="Ayrı değerlendirme" row={report.holdout} />}
          <p>{report.python.message}{report.python.maxDifference !== null && ' · n=' + report.python.compared + ' · azami fark ' + fmt(report.python.maxDifference) + ' yüzde puan'}</p>
          {report.modelComparison && <>
            <h3>BIST V2 istatistik katkısı</h3>
            <p>Orijinal denetim planıyla eşleşen {report.modelComparison.usable} kayıt · İstatistik katkısı olan {report.modelComparison.withStatistics}</p>
            {report.modelComparison.pairedSessions > 0 && <p>Gün başına en çok 5 seçim · {report.modelComparison.pairedSessions} eşleşen seans ·
              {' '}Tam V2 {fmt(report.modelComparison.baselineR)} R ({report.modelComparison.baselineClosed}) ·
              {' '}İstatistik katkısı çıkarıldığında {fmt(report.modelComparison.withoutStatisticsR)} R ({report.modelComparison.withoutStatisticsClosed})</p>}
          </>}
          {report.frozenModelComparison && <>
            <h3>Sabit modelin ileri dönem kıyası</h3>
            <p>Model gözlemi {report.frozenModelComparison.modelObservations} · Kapanış sonucu {report.frozenModelComparison.knownOutcomes} ·
              {' '}Ortalama R farkı {fmt(report.frozenModelComparison.meanNetRGain)}</p>
            {report.frozenModelComparison.blockers.length > 0 ? <p>Doğrulama koşulları
              {' '}{report.frozenModelComparison.blockers.map(item => frozenBlockers[item] ?? item).join(' · ')}</p> : <p>Sonuç değerlendirmeye hazır.</p>}
          </>}
          {report.variants.length > 0 && <p>{report.selectedVariant ?
            'Önceki dönemde seçilen katsayılar · stop ' + fmt(report.selectedVariant.stopFactor) + ' · hedef ' + fmt(report.selectedVariant.targetFactor) :
            'Önceki dönemde katsayı seçmek için en az 5 zaman damgalı kapanış gerekiyor.'}</p>}
          {report.variants.length > 0 && <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Stop/hedef katsayı varyantları"><table className="fundamental-table">
            <thead><tr><th scope="col">Stop katsayısı</th><th scope="col">Hedef katsayısı</th><th scope="col">Önceki dönem kapanış / Ort. R</th>
              <th scope="col">Ayrı dönem kapanış / Ort. R</th></tr></thead>
            <tbody>{report.variants.map(item => <tr key={item.stopFactor + '/' + item.targetFactor}>
              <td>{fmt(item.stopFactor)}</td><td>{fmt(item.targetFactor)}</td>
              <td>{item.training.resolved} / {fmt(item.training.meanNetR)}</td>
              <td>{item.holdout?.resolved ?? 0} / {fmt(item.holdout?.meanNetR ?? null)}</td>
            </tr>)}</tbody>
          </table></div>}
        </>}
      </div>
    </section>
    {report && report.rows.length > 0 && <section className="panel">
      <PanelHeading title="Sinyal ve simülasyon ayrıntıları" />
      <div className="settings-body">
        <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Sinyal ve simülasyon ayrıntıları"><table className="fundamental-table">
          <thead><tr><th scope="col">Karar</th><th scope="col">Strateji</th><th scope="col">Giriş / çıkış</th>
            <th scope="col">Sanal sonuç</th><th scope="col">Net ve kıyas (%)</th></tr></thead>
          <tbody>{report.rows.slice(page * limit, (page + 1) * limit).map(row => <tr key={row.id}>
            <td>{row.symbol}<span>{stamp.format(new Date(row.at))}</span></td><td>{row.strategy}<span>{row.version}</span></td>
            <td>{fmt(row.fillEntry)} / {fmt(row.fillExit)}<span>{row.exitAt ? stamp.format(new Date(row.exitAt)) : '—'}</span></td>
            <td>{statuses[row.status]}<span>{row.detail}</span></td>
            <td>{fmt(row.netPercent)} / {fmt(row.benchmarkPercent)}<span>{fmt(row.netR)} R</span></td>
          </tr>)}</tbody>
        </table></div>
        <div className="settings-connection-actions">
          <button className="button secondary small" type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>Önceki</button>
          <span>{page * limit + 1}–{Math.min(report.rows.length, (page + 1) * limit)} / {report.rows.length}</span>
          <button className="button secondary small" type="button" disabled={(page + 1) * limit >= report.rows.length} onClick={() => setPage(page + 1)}>Sonraki</button>
        </div>
      </div>
    </section>}
  </div>
}

const frozenBlockers: Record<string, string> = {
  INVALID_HOLDOUT_WINDOW: 'ileri değerlendirme dönemi tamamlanmadı', INVALID_FROZEN_PARAMETERS: 'model parametreleri doğrulanamadı',
  INSUFFICIENT_TIMESTAMPED_OUTCOMES: 'zaman damgalı örnek yetersiz', UNRESOLVED_SELECTED_OUTCOMES: 'bazı seçimler sonuçlanmadı',
  REDUCED_PAIRED_CAPACITY: 'eşleşen seçim kapasitesi düştü', NO_SELECTION_CHANGE: 'model seçimi değiştirmedi',
  NET_R_GAIN_NOT_VERIFIED: 'net R artışı doğrulanmadı', DRAWDOWN_NOT_VERIFIED: 'düşüş koşulu doğrulanmadı',
}

function FrozenModelForm({ disabled, onSave }: { disabled: boolean; onSave: (result: StrategyReplayView) => void }) {
  const [items, setItems] = useState<ReplayModelChoice[]>()
  const [choice, setChoice] = useState('')
  const [from, setFrom] = useState(() => dateKey(new Date(Date.now() + 86_400_000).toISOString()))
  const [through, setThrough] = useState(() => dateKey(new Date(Date.now() + 30 * 86_400_000).toISOString()))
  const [direction, setDirection] = useState<number>(1)
  const [maximumPoints, setMaximumPoints] = useState<number>(5)
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')
  async function discover() {
    setPending(true)
    setMessage('')
    try {
      const response = await fetch(strategyReplayPath + '?models=1', { cache: 'no-store' })
      const result = await response.json() as { items?: ReplayModelChoice[]; error?: string }
      if (!response.ok || !result.items) throw new Error(result.error ?? 'Model arşivi okunamadı.')
      setItems(result.items)
      setChoice(result.items[0]?.id ?? '')
      if (!result.items.length) setMessage('Bu arşivde yeterli zaman damgalı, bağımsız model gözlemi yok.')
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Model arşivi okunamadı.') }
    finally { setPending(false) }
  }
  async function save() {
    setPending(true)
    setMessage('')
    try {
      const result = await requestReplay(strategyReplayPath, { action: 'freeze', choiceId: choice, from, through, direction, maximumPoints })
      onSave(result)
      setMessage('Model ve katkı ayarları gelecek değerlendirme dönemi için arşivlendi.')
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Model kaydı tamamlanamadı.') }
    finally { setPending(false) }
  }
  const selected = items?.find(item => item.id === choice)
  return <section className="panel">
    <PanelHeading title="BIST modelini ileri dönem için sabitle"
      description="Arşivdeki tek modelin mevcut dağılımı ve ayarları gelecekte başlayacak dönem için kaydedilir." />
    <form className="settings-body" onSubmit={event => { event.preventDefault(); if (!pending) void save() }}>
      <button className="button secondary small" type="button" disabled={disabled || pending} onClick={() => void discover()}>Model gözlemlerini getir</button>
      {!!items?.length && <>
        <div className="settings-fields">
          <Field label="Kayıtlı model"><select value={choice} disabled={disabled || pending} onChange={event => setChoice(event.target.value)}>
            {items.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select></Field>
          <Field label="İleri dönem başlangıcı"><input type="date" required value={from} disabled={disabled || pending} onChange={event => setFrom(event.target.value)} /></Field>
          <Field label="İleri dönem bitişi"><input type="date" required value={through} disabled={disabled || pending} onChange={event => setThrough(event.target.value)} /></Field>
          <Field label="İstatistik katkı yönü"><select value={direction} disabled={disabled || pending} onChange={event => setDirection(Number(event.target.value))}>
            <option value={1}>Yüksek değer puanı artırır</option><option value={-1}>Düşük değer puanı artırır</option>
          </select></Field>
          <Field label="Azami mutlak katkı"><input type="number" required min="0.1" max="15" step="0.1" value={maximumPoints}
            disabled={disabled || pending} onChange={event => setMaximumPoints(Number(event.target.value))} /></Field>
        </div>
        {selected && <p>Örnek {selected.samples} · Merkez {fmt(selected.center)} · Ölçek {fmt(selected.scale)}</p>}
        <button className="button primary small" type="submit" disabled={disabled || pending || !choice}>Modeli sabitle</button>
      </>}
      <p role="status">{pending ? 'İşlem sürüyor…' : message}</p>
    </form>
  </section>
}

function Summary({ label, row }: { label: string; row: ReplaySummary }) {
  return <>
    <h3>{label}</h3>
    <p>{row.resolved}/{row.signals} kapanış · Giriş yok {row.noTrigger} · Veri eksik {row.dataMissing} · İhtiyatlı stop {row.conservativeStops}</p>
    <p>Başarı %{fmt(row.winPercent)} · Ortalama net %{fmt(row.meanNetPercent)} · Ortalama {fmt(row.meanNetR)} R ·
      {' '}Azami birikimli düşüş {fmt(row.maxCumulativeDrawdownR)} R · Kıyas farkı {fmt(row.meanExcessPercentagePoints)} puan ({row.benchmarkPairs} eşleşme)</p>
  </>
}
