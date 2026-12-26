import { CircleAlert, RefreshCw, Wallet } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { attributionLabels, portfolioOperationLabels, portfolioPath, portfolioRefreshMs } from '../../shared/portfolio'
import type { BotAdvice, CashMovement, PortfolioInput, PortfolioTrade, PortfolioView } from '../../shared/portfolio'
import { signalStatusLabels } from '../../shared/signal-journal'
import { Badge, EmptyState, Field, LoadingState, PageHeader, PanelHeading, Select } from '../components/ui'
import { change, dateKey, dateText, decimal, number, shortTime, timeText } from '../data/format'
import './Portfolio.css'

const tl = (value: number | null | undefined) => value === null || value === undefined ? '—' : number(value) + ' ₺'
const value = (input: number | null) => input === null ? '—' : decimal(input)
const tone = (value: number | null) => value === null ? '' : value >= 0 ? 'positive' : 'negative'
const initial = () => ({ id: String(crypto.randomUUID()), date: dateKey(new Date().toISOString()), symbol: '',
  side: 'BUY' as PortfolioInput['side'], quantity: '', price: '', fee: '', actor: '', recordedBy: '', time: '',
  botAdvice: 'UNKNOWN' as BotAdvice, signalId: '' })
const stringify = (row: PortfolioTrade) => ({ id: row.id, date: row.date, symbol: row.symbol,
  side: row.side, quantity: String(row.quantity), price: String(row.price), fee: String(row.fee),
  actor: row.actor ?? '', recordedBy: row.recordedBy ?? '', time: row.executedAt ? timeText(row.executedAt) : '',
  botAdvice: row.botAdvice ?? 'UNKNOWN', signalId: row.match?.id ?? '' })

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return <div className="portfolio-tile"><small>{label}</small><strong className="mono">{value}</strong>{hint && <span>{hint}</span>}</div>
}

export function Portfolio() {
  const [data, setData] = useState<PortfolioView>()
  const [form, setForm] = useState(initial)
  const [filter, setFilter] = useState('ALL')
  const [cash, setCash] = useState(() => ({ id: crypto.randomUUID(), date: dateKey(new Date().toISOString()),
    kind: 'DEPOSIT' as CashMovement['kind'], amount: '' }))
  const analytics = data?.analytics
  const listed = filter === 'OWN' ? analytics?.own : filter === 'BOT' ? analytics?.botSupported :
    filter === 'UNKNOWN' ? analytics?.unknown : data?.trades
  const matchingSymbols = data?.signalChoices?.filter(row => row.symbol === form.symbol && dateKey(row.publishedAt) <= form.date) ?? []
  const [edit, setEdit] = useState(false)
  const [revision, setRevision] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    let pending = false
    function schedule(retry: boolean) {
      const now = Date.now()
      const grace = 45_000
      const next = (Math.floor((now - grace) / portfolioRefreshMs) + 1) * portfolioRefreshMs + grace
      timer = setTimeout(() => {
        if (document.hidden) schedule(false)
        else void load()
      }, retry ? Math.min(60_000, next - now) : next - now)
    }
    async function load(manual = false) {
      if (pending || controller.signal.aborted) return
      pending = true
      clearTimeout(timer)
      if (manual) setLoading(true)
      let retry = false
      try {
        const response = await fetch(portfolioPath,
          { cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(55_000)]) })
        if (!response.ok) throw new Error()
        const view: PortfolioView = await response.json()
        if (controller.signal.aborted) return
        setData(view)
        setLoadError('')
        const expected = view.intradayExpectedAt
        retry = Boolean(expected && view.holdings.some(row => !row.priceAt || row.priceAt < expected))
      } catch {
        if (!controller.signal.aborted) setLoadError('Portföy fiyatları yenilenemedi. Son alınan değerler gösteriliyor.')
      } finally {
        pending = false
        if (!controller.signal.aborted) {
          setLoading(false)
          schedule(retry)
        }
      }
    }
    const resume = () => { if (!document.hidden) void load() }
    document.addEventListener('visibilitychange', resume)
    void load(true)
    return () => {
      controller.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [revision])
  async function save(event: FormEvent) {
    event.preventDefault()
    setBusy(true); setMessage(''); setError('')
    try {
      const response = await fetch(portfolioPath, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, symbol: form.symbol.trim().toUpperCase(), quantity: Number(form.quantity),
          origin: form.botAdvice === 'YES' ? 'MEMOBOT' : 'MANUAL', signalId: form.side === 'BUY' && form.botAdvice === 'YES' ? form.signalId : '',
          executedAt: form.time ? form.date + 'T' + form.time + ':00+03:00' : undefined,
          price: Number(form.price.replace(',', '.')), fee: Number(form.fee.replace(',', '.')) }) })
      const result = await response.json().catch(() => null)
      if (!response.ok) throw new Error(result?.error || 'İşlem kaydedilemedi.')
      setForm(initial()); setEdit(false); setRevision(v => v + 1)
      setMessage('İşlem yerel deftere kaydedildi.')
    } catch (error) { setError(error instanceof Error ? error.message : 'İşlem kaydedilemedi.') }
    finally { setBusy(false) }
  }
  async function saveCash(event: FormEvent) {
    event.preventDefault()
    setBusy(true); setError(''); setMessage('')
    try {
      const response = await fetch(portfolioPath, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...cash, amount: Number(cash.amount.replace(',', '.')) }) })
      const result = await response.json().catch(() => null)
      if (!response.ok) throw new Error(result?.error || 'Nakit hareketi kaydedilemedi.')
      setCash(previous => ({ ...previous, id: crypto.randomUUID(), amount: '' }))
      setRevision(previous => previous + 1)
      setMessage('Nakit hareketi kaydedildi.')
    } catch (error) { setError(error instanceof Error ? error.message : 'Nakit hareketi kaydedilemedi.') }
    finally { setBusy(false) }
  }
  function changeField<Key extends keyof typeof form>(key: Key, value: typeof form[Key]) {
    setForm(previous => ({ ...previous, ...(['symbol', 'date', 'side', 'botAdvice'].includes(key) ? { signalId: '' } : {}), [key]: value }))
  }

  return <div className="page-stack portfolio-page">
    <PageHeader title="Portföy" description="Alım satım kayıtların ve risk göstergelerin. Seans içinde fiyatlar 15 dakikada bir otomatik yenilenir."
      actions={<button className="button secondary" onClick={() => setRevision(value => value + 1)} disabled={loading}>
        <RefreshCw size={15} /> Fiyatları yenile</button>} />
    {data && <div className="portfolio-tiles">
      <Tile label="Açık pozisyon değeri" value={data.holdings.length ? tl(data.unrealized === null ? null : data.knownValue) : '—'}
        hint={data.intradayExpectedAt ? 'Son mum ' + shortTime(data.intradayExpectedAt) + ' · ' +
          data.holdings.filter(row => row.priceAt === data.intradayExpectedAt).length + '/' + data.holdings.length + ' pay' :
          data.pricingDay ? dateText(data.pricingDay) + ' kapanışı' : undefined} />
      <Tile label="Gerçekleşmemiş sonuç" value={tl(data.unrealized)} hint="Komisyon dahil maliyet bazında" />
      <Tile label="Gerçekleşen toplam" value={tl(data.realized)} hint={'Bugün ' + tl(data.realizedToday)} />
      <Tile label="Nakit" value={tl(analytics?.cash)} hint="Deftere girilen para hareketleri ve işlemler" />
      <Tile label="Nakit akışından arındırılmış getiri" value={analytics?.portfolioReturn == null ? '—' : change(analytics.portfolioReturn)} />
      <Tile label="Yıllıklandırılmış oynaklık" value={data.risk.volatility === null ? '—' : '%' + decimal(data.risk.volatility)}
        hint={data.risk.sample + ' ortak seans · güncel ağırlıklar'} />
    </div>}
    {error && <p className="notice tone-orange" role="alert">{error}</p>}
    {loadError && <p className="notice tone-orange" role="status">{loadError}</p>}
    {message && <p className="notice tone-teal" role="status">{message}</p>}
    {loading && !data && <section className="panel"><LoadingState text="Portföy kayıtları alınıyor…" /></section>}
    <section className="panel">
      <PanelHeading title={edit ? 'Kayıt düzelt' : 'İşlem kaydet'} description="Alım ve satımlar gerçekleştiği tarih, fiyat ve toplam komisyonla kaydedilir." />
      <div className="portfolio-body">
        <form onSubmit={save} className="portfolio-form">
          <Field label="Tarih"><input type="date" value={form.date} required max={dateKey(new Date().toISOString())}
            onChange={event => changeField('date', event.target.value)} /></Field>
          <Field label="Hisse kodu"><input value={form.symbol} required pattern="[A-Za-z0-9]{1,16}" maxLength={16}
            autoComplete="off" placeholder="Örn. GARAN" onChange={event => changeField('symbol', event.target.value.toUpperCase())} /></Field>
          <Field label="Yön"><Select value={form.side} label="Yön" options={[{ value: 'BUY', label: 'Alım' }, { value: 'SELL', label: 'Satım' }]}
            onChange={value => changeField('side', value)} /></Field>
          <Field label="Adet"><input type="number" min="1" step="1" required value={form.quantity}
            onChange={event => changeField('quantity', event.target.value)} /></Field>
          <Field label="Birim fiyat (TL)"><input inputMode="decimal" required value={form.price}
            onChange={event => changeField('price', event.target.value)} /></Field>
          <Field label="Komisyon (TL)"><input inputMode="decimal" value={form.fee} placeholder="0"
            onChange={event => changeField('fee', event.target.value)} /></Field>
          <Field label="İşlem saati (İstanbul)"><input type="time" required={Boolean(form.signalId)} value={form.time}
            onChange={event => changeField('time', event.target.value)} /></Field>
          <Field label="İşlemi yapan"><input value={form.actor} maxLength={80} autoComplete="off"
            onChange={event => changeField('actor', event.target.value)} /></Field>
          <Field label="Kaydı giren"><input value={form.recordedBy} maxLength={80} autoComplete="off"
            onChange={event => changeField('recordedBy', event.target.value)} /></Field>
          <Field label="MemoBot aç dedi mi?"><Select label="MemoBot aç dedi mi?" value={form.botAdvice}
            options={[{ value: 'UNKNOWN', label: 'Bilinmiyor' }, { value: 'NO', label: 'Hayır · kendi kararım' }, { value: 'YES', label: 'Evet' }]}
            onChange={value => changeField('botAdvice', value)} /></Field>
          {form.botAdvice === 'YES' && form.side === 'BUY' && <Field label="MemoBot sinyali">
            <Select label="MemoBot sinyali" value={form.signalId} onChange={v => changeField('signalId', v)}
              options={[{ value: '', label: 'Sinyal bulunamadı' },
                ...(form.signalId && !matchingSymbols.some(row => row.id === form.signalId) ? [{ value: form.signalId, label: form.signalId }] : []),
                ...matchingSymbols.map(row => ({ value: row.id, label: row.id + ' · ' + row.strategy + ' · ' + shortTime(row.publishedAt) }))]} />
          </Field>}
          <div className="portfolio-form-actions"><button className="button primary" type="submit" disabled={busy}>{busy ? 'Kaydediliyor…' : 'Kaydet'}</button>
            {edit && <button className="button secondary" type="button" onClick={() => { setEdit(false); setForm(initial()) }}>Vazgeç</button>}</div>
        </form>
      </div>
    </section>
    {data && <>
      <section className="panel">
        <PanelHeading title="Nakit hareketleri" description="Yatırım getirisini hesaplarken para girişleri ve çıkışları ayrı tutulur." />
        <div className="portfolio-body">
          <form className="portfolio-form" onSubmit={saveCash}>
            <Field label="Nakit hareketi tarihi"><input type="date" required value={cash.date} max={dateKey(new Date().toISOString())}
              onChange={e => setCash({ ...cash, date: e.target.value })} /></Field>
            <Field label="Hareket"><Select label="Nakit hareketinin yönü" value={cash.kind}
              options={[{ value: 'DEPOSIT', label: 'Para girişi' }, { value: 'WITHDRAWAL', label: 'Para çıkışı' }]}
              onChange={kind => setCash({ ...cash, kind })} /></Field>
            <Field label="Nakit tutarı (TL)"><input required inputMode="decimal" value={cash.amount}
              onChange={e => setCash({ ...cash, amount: e.target.value })} /></Field>
            <div className="portfolio-form-actions"><button type="submit" className="button secondary" disabled={busy}>Hareketi kaydet</button></div>
          </form>
          {analytics?.movements.length ? <details><summary>{analytics.movements.length} nakit hareketi</summary><ul>
            {analytics.movements.map(row => <li key={row.id}>{dateText(row.date)} · {row.kind === 'DEPOSIT' ? 'Giriş' : 'Çıkış'} · {tl(row.amount)}</li>)}
          </ul></details> : null}
        </div>
      </section>
      <div className="portfolio-columns">
        <section className="panel">
          <PanelHeading title="Risk uyarıları" description="Eşikler tek pay %25, sektör %40 ve korelasyon 0,80." />
          <div className="portfolio-body">{data.warnings.length ?
            <ul className="portfolio-alerts">{data.warnings.map((row, i) => <li key={i}><CircleAlert size={15} aria-hidden="true" />{row.text}</li>)}</ul> :
            <p className="muted-text">{data.holdings.length ? 'Şu an raporlanan eşik aşımı yok.' : 'Açık pozisyon kaydı yok.'}</p>}</div>
        </section>
        <section className="panel">
          <PanelHeading title="Dağılım ve piyasa duyarlılığı" description="Nakit hariç açık pozisyonlar. Risk hesabı için en az 40 ortak kapanış." />
          <div className="portfolio-body">
            <dl className="portfolio-risk-meta">
              <div><dt>BIST 100 betası</dt><dd>{value(data.risk.beta)}</dd></div>
              <div><dt>Tarihsel tepe-dip düşüşü</dt><dd>{data.risk.drawdown === null ? '—' : change(data.risk.drawdown)}</dd></div>
            </dl>
            {data.groups?.map(row => <div className="portfolio-sector" key={row.group}>
              <span>{row.group} · {row.symbols.join(', ')}</span><strong>{row.weight===null?'—':'%'+decimal(row.weight)}</strong>
              {row.weight!==null&&<progress max="100" value={row.weight} aria-label={row.group}/>}
            </div>)}
            {data.sectors.map(row => <div className="portfolio-sector" key={row.sector}>
              <span>{row.sector}</span><strong>%{decimal(row.weight)}</strong><progress max="100" value={row.weight} aria-label={row.sector} />
            </div>)}
            {data.risk.pairs.length > 0 && <details><summary>Korelasyon çiftleri</summary><ul>
              {data.risk.pairs.map(row => <li key={row.a + '/' + row.b}>{row.a} / {row.b} · {decimal(row.correlation)}</li>)}</ul></details>}
          </div>
        </section>
      </div>
      <section className="panel">
        <PanelHeading title="Açık pozisyonlar" description="Hareketli ortalama maliyet ve son kapanmış mumun fiyatı." />
        <div className="portfolio-body">{data.holdings.length ? <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Açık pozisyonlar">
          <table className="fundamental-table"><thead><tr><th>Hisse</th><th>Adet</th><th>Ort. maliyet</th><th>Son fiyat</th>
            <th>Değer</th><th>Gerçekleşmemiş sonuç</th><th>Ağırlık</th><th>Risk katkısı</th></tr></thead>
            <tbody>{data.holdings.map(row => <tr key={row.symbol}><th scope="row"><Link to={'/hisse/' + row.symbol}>{row.symbol}</Link><span>{row.sector}</span></th>
              <td className="mono">{row.quantity}</td><td>{tl(row.averageCost)}</td><td>{tl(row.price)}
                {row.priceAt ? <small className="portfolio-price-source">15 dk · {shortTime(row.priceAt)}</small> :
                  row.date && <small className="portfolio-price-source">Kapanış · {dateText(row.date)}</small>}</td><td>{tl(row.value)}</td>
              <td className={tone(row.unrealized)}>{tl(row.unrealized)}</td><td>{row.weight === null ? '—' : '%' + decimal(row.weight)}</td>
              <td>{row.riskContribution === null ? '—' : '%' + decimal(row.riskContribution)}</td></tr>)}</tbody>
          </table>
        </div> : <EmptyState compact title="Açık pozisyon yok" icon={Wallet} />}</div>
      </section>
      <section className="panel">
        <PanelHeading title="İşlemler ve model sinyalleri" actions={<Badge tone="muted">{data.trades.length} gerçek kayıt</Badge>} />
        <div className="portfolio-body">
          <Select label="İşlem görünümü" value={filter} onChange={setFilter} options={[
            { value: 'ALL', label: 'Tüm gerçek işlemler' }, { value: 'OWN', label: 'Kendi kararım' },
            { value: 'BOT', label: 'MemoBot destekli gerçek işlemler' }, { value: 'MODEL', label: 'Yalnızca model sinyalleri' },
            { value: 'UNKNOWN', label: 'Kökeni bilinmeyen işlemler' }]} />
          {!!analytics?.decisionSummary?.length&&<details><summary>Karar kaynağına göre sonuç</summary>
            <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Karar kaynağına göre sonuç"><table className="fundamental-table"><thead><tr><th>İlk karar</th><th>Pozisyon</th><th>Satış</th><th>Komisyon</th><th>Gerçekleşen</th><th>Açık kâr/zarar</th><th>Ort. gün</th></tr></thead>
              <tbody>{analytics.decisionSummary.map(row=><tr key={row.source}><th scope="row">{row.source==='OWN'?'Kendi kararım':row.source==='MEMOBOT'?'MemoBot':'Bilinmiyor'}</th>
                <td>{row.positions}</td><td>{row.sells}</td><td>{tl(row.fees)}</td><td>{tl(row.realized)}</td><td>{tl(row.unrealized)}</td><td>{value(row.avgCalendarDays)}</td></tr>)}</tbody></table></div>
            <p>Ek alım ve satışlar, pozisyonun açılışındaki karar kaynağı altında toplanır.</p></details>}
          {filter === 'MODEL' ? analytics?.modelOnly.length ? <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Model sinyalleri">
            <table className="fundamental-table"><thead><tr><th>Tarih</th><th>Hisse</th><th>Strateji</th><th>Durum</th><th>Açık kapanış %</th><th>Kapalı model %</th></tr></thead>
              <tbody>{analytics.modelOnly.map(row => <tr key={row.id}><td>{dateText(row.day)}</td><th scope="row">{row.symbol}</th>
                <td>{row.strategy ?? 'Bilinmiyor'}</td><td>{signalStatusLabels[row.status as keyof typeof signalStatusLabels]}</td>
                <td>{value(row.openCloseReturnPercent)}</td><td>{value(row.returnPercent)}</td></tr>)}</tbody>
            </table></div> : <p className="muted-text">Model sinyali kaydı yok.</p> : listed?.length ? <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="İşlemler">
          <table className="fundamental-table"><thead><tr><th>Tarih</th><th>Hisse</th><th>İşlem</th><th>Adet</th><th>Fiyat</th><th>Komisyon</th><th>Kaynak</th><th>Sonuç</th><th>Düzenle</th></tr></thead>
            <tbody>{listed.map(row => <tr key={row.id}><td>{dateText(row.date)} {row.executedAt && shortTime(row.executedAt)}</td><th scope="row">{row.symbol}</th>
              <td>{row.operation ? portfolioOperationLabels[row.operation] : row.side === 'BUY' ? 'Alım' : 'Satım'}</td><td>{row.quantity}</td><td>{tl(row.price)}</td><td>{tl(row.fee)}</td>
              <td>{[row.actor, attributionLabels[row.attribution ?? 'UNKNOWN'],row.match?.strategy].filter(Boolean).join(' · ')}
                {row.recordedBy && <small className="portfolio-price-source">Kaydı giren {row.recordedBy}</small>}</td><td className={tone(row.realized)}>{tl(row.realized)}</td>
              <td><button className="button secondary small" onClick={() => {
                setForm(stringify(row)); setEdit(true); window.scrollTo({ top: 0, behavior: 'smooth' })
              }}>Düzelt</button></td></tr>)}</tbody>
          </table>
        </div> : <p className="muted-text">Bu görünümde işlem kaydı yok.</p>}</div>
      </section>
      {Boolean(analytics?.matches.length) && <section className="panel">
        <PanelHeading title="Model ve gerçek alış karşılaştırması" />
        <div className="portfolio-body fundamental-table-wrap" role="region" tabIndex={0} aria-label="Model ve gerçek alış karşılaştırması"><table className="fundamental-table">
          <thead><tr><th>Hisse / sinyal</th><th>Model / gerçekleşen</th><th>Gecikme (sn)</th><th>Fiyat farkı %</th><th>Satılan adet</th><th>Gerçek net %</th><th>Model brüt %</th><th>R farkı</th></tr></thead>
          <tbody>{analytics?.matches.map(row => <tr key={row.tradeId}><th scope="row">{row.symbol}<span>{row.signalId}</span></th>
            <td>{tl(row.modelEntry)} / {tl(row.executedPrice)}</td><td>{value(row.delaySeconds)}</td><td>{value(row.priceDifferencePercent)}</td>
            <td>{row.realizedQuantity ?? '—'}</td><td>{value(row.actualNetPercent)}</td><td>{value(row.modelGrossPercent)}</td><td>{value(row.rDifference)}</td></tr>)}</tbody>
        </table></div>
      </section>}
    </>}
  </div>
}
