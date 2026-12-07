import { ClipboardCheck, Play } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { backtestHorizons, backtestLabels, backtestPath, backtestScopes } from '../../shared/backtest'
import type { BacktestConfig, BacktestPageData, BacktestReadiness } from '../../shared/backtest'
import { frameLabels, strategyCatalog } from '../../shared/strategy'
import { BacktestCoverage, BacktestReport, backtestStamp } from '../components/BacktestReport'
import { IntradayPilot } from '../components/IntradayPilot'
import { Badge, Field, LoadingState, PageHeader, PanelHeading, Select } from '../components/ui'
import { dateKey } from '../data/format'

type Draft = Omit<BacktestConfig, 'symbols' | 'minScore' | 'maxScore' | 'sector'> &
  { symbols: string; minScore: string; maxScore: string; sector: string }

function initialConfig(): Draft {
  const now = Date.now()
  return {
    from: dateKey(new Date(now - 90 * 86_400_000).toISOString()), through: dateKey(new Date(now).toISOString()),
    universe: 'selected', symbols: '', scope: 'combined', frame: '1d', horizons: [...backtestHorizons],
    benchmark: 'both', commissionBps: 0, slippageBps: 0, strategy: null, sector: '', label: null, minScore: '', maxScore: '',
  }
}

const scopeOptions = (Object.keys(backtestScopes) as BacktestConfig['scope'][]).map((value) => ({ value, label: backtestScopes[value] }))
const strategyOptions = strategyCatalog.filter(({ id }) => id !== 'S08' && id !== 'S11').map(({ id, name }) => ({ value: id, label: name }))

async function fetchJson<T>(path: string, init?: RequestInit) {
  const response = await fetch(path, init)
  const result = await response.json().catch(() => null) as T | { error: string } | null
  if (!response.ok) {
    if (result && typeof result === 'object' && 'error' in result && typeof result.error === 'string') throw new Error(result.error)
    throw new Error(response.status === 403
      ? 'Ajan arşivi isteğini yerel MemoBot adresinden çalıştır. Yerel strateji testine bu ekrandan erişebilirsin.'
      : 'Tarihsel doğrulama isteği tamamlanamadı (HTTP ' + response.status + ').')
  }
  if (result === null) throw new Error('Sunucu geçerli bir çalışma sonucu döndürmedi.')
  return result as T
}

export function Backtest() {
  const [form, setForm] = useState(initialConfig)
  const [readiness, setReadiness] = useState<BacktestReadiness>()
  const [busy, setBusy] = useState<'prepare' | 'run'>()
  const [error, setError] = useState('')
  const [archive, setArchive] = useState<{ path: string; data?: BacktestPageData }>()
  const [params, setParams] = useSearchParams()
  const id = params.get('run') ?? ''
  const offset = Number(params.get('offset') ?? 0)
  const observation = params.get('observation') ?? undefined
  const dataPath = id ? `${backtestPath}?${new URLSearchParams({ run: id, offset: String(offset) })}` : backtestPath
  const data = archive?.path === dataPath ? archive.data : undefined
  const technical = form.scope === 'combined' || form.scope === 'technical'
  const localAlpha = !data?.canRecord && technical && form.strategy === 'S01'
  const frames: BacktestConfig['frame'][] = form.scope === 'technical' || localAlpha ?
    ['15m', '30m', '1h', '4h', '1d', '1w'] : ['1d', '1w']

  useEffect(() => {
    const cancel = new AbortController()
    void fetchJson<BacktestPageData>(dataPath, { signal: AbortSignal.any([cancel.signal, AbortSignal.timeout(15_000)]) }).then(
      (result) => { if (!cancel.signal.aborted) setArchive({ path: dataPath, data: result }) },
      () => { if (!cancel.signal.aborted) setArchive({ path: dataPath }) },
    )
    return () => cancel.abort()
  }, [dataPath])

  function change(update: Partial<Draft>) {
    setForm((current) => ({ ...current, ...update }))
    setError('')
    setReadiness(undefined)
  }

  async function submit(action: 'prepare' | 'run', event?: FormEvent) {
    event?.preventDefault()
    if (busy || (action === 'run' && (!readiness?.canRun || !data?.canRecord))) return
    if (localAlpha) {
      const symbol = form.symbols.trim().toUpperCase()
      if (!/^[A-Z0-9]{1,16}$/.test(symbol)) {
        setError('Yerel AlphaTrend testi için THYAO gibi bir hisse kodu gir.')
        return
      }
      if (form.from > form.through) {
        setError('Başlangıç tarihi bitiş tarihinden sonra olamaz.')
        return
      }
      const next = new URLSearchParams(params)
      next.set('hisse', symbol)
      next.set('strateji', 'S01')
      next.set('periyot', form.frame)
      next.set('ilk', form.from)
      next.set('son', form.through)
      setError('')
      setParams(next)
      document.getElementById('yerel-backtest')?.focus()
      return
    }
    setBusy(action)
    setError('')
    const { symbols, minScore, maxScore, sector, ...rest } = form
    const config: BacktestConfig = {
      ...rest, symbols: symbols.toUpperCase().split(/[,\s]+/).filter(Boolean),
      sector: sector.trim() || null, minScore: minScore === '' ? null : Number(minScore), maxScore: maxScore === '' ? null : Number(maxScore),
    }
    const request = {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(60_000),
      body: JSON.stringify({ action, config }),
    }
    try {
      if (action === 'prepare') setReadiness(await fetchJson<BacktestReadiness>(backtestPath, request))
      else {
        const result = await fetchJson<{ run: NonNullable<BacktestPageData['run']> }>(backtestPath, request)
        setReadiness(result.run.readiness)
        setParams({ run: result.run.id })
      }
    } catch (failure) {
      setError(failure instanceof Error && failure.name === 'Error' ? failure.message : 'Tarihsel doğrulama isteği tamamlanamadı.')
    } finally {
      setBusy(undefined)
    }
  }

  return <div className="page-stack backtest-page">
    <PageHeader title="Backtest / Tarihsel Doğrulama" description="Kayıtlı BIST sinyallerini sonraki seansların fiyatlarıyla ölç."
      actions={<Link className="button secondary" to="/strateji-tekrar">BIST ve ABD strateji doğrulama</Link>} />
    <IntradayPilot />
    <section className="panel fundamental-panel" aria-label="Tarihsel çalışma ayarları">
      <PanelHeading title="Çalışma ayarları" description={localAlpha ? 'AlphaTrend · Yerel mumlar · 4 mumluk ölçüm' :
        'Kayıtlı ajan kararlarının tarihsel doğrulaması'} />
      <form className="fundamental-body" onSubmit={(event) => void submit('prepare', event)}>
        <fieldset className="backtest-fields fields-grid" disabled={Boolean(busy)}>
          <Field label="Başlangıç tarihi"><input aria-label="Başlangıç tarihi" type="date" required value={form.from}
            onChange={(event) => change({ from: event.target.value })} /></Field>
          <Field label="Bitiş tarihi"><input aria-label="Bitiş tarihi" type="date" required value={form.through}
            onChange={(event) => change({ through: event.target.value })} /></Field>
          {!localAlpha && <Field label="Evren"><Select label="Evren" value={form.universe}
            options={[{ value: 'selected', label: 'Seçili hisseler' }, { value: 'historical', label: 'Tarihsel evren' }]}
            onChange={(universe) => change({ universe })} /></Field>}
          {(form.universe === 'selected' || localAlpha) && <Field label={localAlpha ? 'AlphaTrend hissesi' : 'Hisse sembolleri'}>
            <input aria-label={localAlpha ? 'AlphaTrend hissesi' : 'Hisse sembolleri'}
              placeholder={localAlpha ? 'THYAO' : 'THYAO, ASELS'} value={form.symbols} required
              onChange={(event) => change({ symbols: event.target.value })} /></Field>}
          <Field label="Analiz kapsamı"><Select label="Analiz kapsamı" value={form.scope} options={scopeOptions} onChange={(scope) =>
            change({ scope, frame: '1d', strategy: null, label: null, minScore: '', maxScore: '' })} /></Field>
          {technical && <Field label="Karar aralığı"><Select label="Karar aralığı" value={form.frame}
            options={frames.map((value) => ({ value, label: frameLabels[value] }))}
            onChange={(frame) => change({ frame })} /></Field>}
          {!localAlpha && <><Field label="Karşılaştırma endeksi"><Select label="Karşılaştırma endeksi" value={form.benchmark}
            options={[{ value: 'both', label: 'BIST 100 ve sektör' }, { value: 'bist100', label: 'BIST 100' }, { value: 'sector', label: 'Sektör endeksi' }]}
            onChange={(benchmark) => change({ benchmark })} /></Field>
          <Field label="Sektör"><input aria-label="Sektör" list="backtest-sectors" value={form.sector} placeholder="Tüm sektörler"
            onChange={(event) => change({ sector: event.target.value })} /></Field>
          <datalist id="backtest-sectors">{(readiness?.sectors ?? data?.run?.readiness.sectors ?? []).map((sector) => <option key={sector} value={sector} />)}</datalist></>}
          {technical && <Field label="Strateji"><Select label="Strateji" value={form.strategy ?? ''}
            options={[{ value: '', label: 'Tüm stratejiler' }, ...strategyOptions]} onChange={(strategy) =>
              change({ strategy: strategy ? strategy as BacktestConfig['strategy'] : null,
                ...((strategy === 'S10' && form.scope === 'technical') || (strategy === 'S01' && !data?.canRecord) ? { frame: '15m' } : {}) })} /></Field>}
          {!localAlpha && <><Field label="Etiket"><Select label="Etiket" value={form.label ?? ''}
            options={[{ value: '', label: 'Tüm etiketler' }, ...backtestLabels[form.scope].map((value) => ({ value, label: value }))]}
            onChange={(label) => change({ label: label ? label as BacktestConfig['label'] : null })} /></Field>
          {form.scope !== 'news' && <>
            <Field label="En düşük puan"><input aria-label="En düşük puan" type="number" min="0" max="100" step="any"
              value={form.minScore} onChange={(event) => change({ minScore: event.target.value })} /></Field>
            <Field label="En yüksek puan"><input aria-label="En yüksek puan" type="number" min="0" max="100" step="any"
              value={form.maxScore} onChange={(event) => change({ maxScore: event.target.value })} /></Field>
          </>}
          <Field label="Komisyon (baz puan)"><input aria-label="Komisyon (baz puan)" type="number" min="0" max="1000" step="any"
            value={form.commissionBps} onChange={(event) => change({ commissionBps: event.target.valueAsNumber || 0 })} /></Field>
          <Field label="Kayma (baz puan)"><input aria-label="Kayma (baz puan)" type="number" min="0" max="1000" step="any"
            value={form.slippageBps} onChange={(event) => change({ slippageBps: event.target.valueAsNumber || 0 })} /></Field>
          </>}
        </fieldset>
        {!localAlpha && <fieldset className="backtest-horizons" disabled={Boolean(busy)}>
          <legend>İleri getiri ufukları</legend>
          {backtestHorizons.map((days) => <label key={days}><input type="checkbox" checked={form.horizons.includes(days)}
            onChange={(event) => change({ horizons: event.target.checked ? [...form.horizons, days] : form.horizons.filter((item) => item !== days) })} />
            {days} işlem günü</label>)}
        </fieldset>}
        <div className="fundamental-controls">
          <button type="submit" disabled={Boolean(busy) || (!localAlpha && !form.horizons.length)} className="button secondary">
            <ClipboardCheck size={16} />{localAlpha ? 'Yerel AlphaTrend’i çalıştır' :
              busy === 'prepare' ? 'Kapsam kontrol ediliyor…' : 'Veri hazırlığını kontrol et'}
          </button>
          {!localAlpha && <button type="button" className="button primary" disabled={Boolean(busy) || !readiness?.canRun || !data?.canRecord}
            onClick={() => void submit('run')}><Play size={16} />{busy === 'run' ? 'Ölçüm çalışıyor…' : 'Backtest çalıştır ve kaydet'}</button>}
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
      </form>
    </section>
    {readiness && <section className="panel fundamental-panel" aria-label="Veri hazırlık kontrolü">
      <PanelHeading title="Veri hazırlığı" description={`${readiness.measurable} ölçülebilir / ${readiness.matched} eşleşen gözlem`}
        actions={<Badge tone={readiness.canRun ? 'teal' : 'orange'} dot>{readiness.canRun ? 'Çalıştırılabilir' : 'Veri yetersiz'}</Badge>} />
      <div className="fundamental-body"><BacktestCoverage readiness={readiness} /></div>
    </section>}
    {archive?.path === dataPath && !data && <p role="alert" className="form-error">Çalışma arşivi okunamadı.</p>}
    {id && archive?.path !== dataPath && <LoadingState text="Tarihsel çalışma okunuyor…" />}
    {data?.run && <BacktestReport key={data.run.id} run={data.run} total={data.totalObservations} offset={offset} observation={observation} />}
    {!!data?.history.length && <section className="panel fundamental-panel">
      <PanelHeading title="Kaydedilen çalışmalar" />
      <div className="fundamental-body"><ul className="backtest-plain backtest-history">{data.history.map((entry) => <li key={entry.id}>
        <Link className="back-link" to={`?run=${entry.id}`}>{backtestScopes[entry.scope]} · {entry.from} – {entry.through}</Link>
        <span>{backtestStamp(entry.recordedAt)}</span>
      </li>)}</ul></div>
    </section>}
  </div>
}
