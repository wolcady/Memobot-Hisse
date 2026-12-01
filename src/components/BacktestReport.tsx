import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { backtestPath, backtestScopes } from '../../shared/backtest'
import type { BacktestEvidence, BacktestHorizon, BacktestMetric, BacktestReadiness, BacktestRun } from '../../shared/backtest'
import { fundamentalCategories } from '../../shared/fundamental'
import { frameLabels, strategyCatalog } from '../../shared/strategy'
import { decimal, percent } from '../data/format'
import { Badge, Field, LoadingState, PanelHeading, Select } from './ui'

const dateTime = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', dateStyle: 'medium', timeStyle: 'short' })
export const backtestStamp = (value: string | null | undefined) => value ? dateTime.format(new Date(value)) : '—'
const rate = (value: number | null) => value === null ? '—' : percent(value * 100)
const excess = (value: number | null) => value === null ? '—' : `${decimal(value * 100)} yp`
const strategyNames = new Map<string, string>(strategyCatalog.map(({ id, name }) => [id, name]))

export function BacktestCoverage({ readiness }: { readiness: BacktestReadiness }) {
  const { source, calendar, historicalUniverse, warnings, symbols, benchmarks, unavailableStrategies } = readiness
  return (
    <div className="backtest-data">
      <dl className="backtest-facts">
        <div><dt>Fiyat kaynağı</dt><dd>{source?.name ?? 'Yok'}{source?.version && ` · ${source.version}`}</dd></div>
        <div><dt>Son fiyat güncellemesi</dt><dd>{backtestStamp(source?.updatedAt)}</dd></div>
        <div><dt>Doğrulanmış seans takvimi</dt><dd>{calendar ? `${calendar.from} – ${calendar.through}` : 'Yok'}</dd></div>
        <div><dt>Tarihsel evren</dt><dd>{historicalUniverse ? `${historicalUniverse.from} – ${historicalUniverse.through}` : 'Yok'}</dd></div>
        <div><dt>Kot dışı şirketler</dt><dd>{historicalUniverse?.includesDelisted ? 'Kaynak kapsamında' : 'Kapsam doğrulanamadı'}</dd></div>
      </dl>
      {warnings.length > 0 && <ul className="backtest-warnings">{warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>}
      {!!symbols.length && <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Sembol bazında tarihsel veri kapsamı">
        <table className="fundamental-table backtest-table">
          <thead><tr><th scope="col">Sembol</th><th scope="col">Fiyat aralığı</th><th scope="col">Fiyat / beklenen / boşluk</th>
            <th scope="col">Düzeltme yöntemi</th><th scope="col">Temel anlık görüntü</th><th scope="col">Haber/KAP</th>
            <th scope="col">Tam birleşik / eşleşen</th></tr></thead>
          <tbody>{symbols.map((row) => <tr key={row.symbol}>
            <th scope="row">{row.symbol}</th><td>{row.firstPrice ? `${row.firstPrice} – ${row.lastPrice}` : '—'}</td>
            <td>{row.prices} / {row.expected ?? '—'} / {row.gaps ?? '—'}</td><td>{row.adjustment ?? 'Doğrulanamadı'}</td>
            <td>{row.financialSnapshots}<span>İlk kayıt {backtestStamp(row.firstFinancialSnapshot)}</span></td>
            <td>{row.newsEvents}<span>İlk gözlem {backtestStamp(row.firstNewsEvent)}</span></td>
            <td>{row.completeCombined} / {row.matchingObservations}</td>
          </tr>)}</tbody>
        </table>
      </div>}
      {!!benchmarks.length && <ul className="backtest-plain">{benchmarks.map((index) => <li key={index.symbol}>
        {index.name} ({index.symbol}) · {index.kind === 'price' ? 'Fiyat endeksi' : 'Toplam getiri endeksi'} · {index.prices}/{index.expected} seans
      </li>)}</ul>}
      {!!unavailableStrategies.length && <details className="fundamental-details">
        <summary>Ölçülemeyen stratejiler</summary>
        <ul className="backtest-plain">{unavailableStrategies.map((item) => <li key={item.id}>
          {strategyNames.get(item.id)} · {item.count} kayıt · {item.reason}
        </li>)}</ul>
      </details>}
    </div>
  )
}

function MetricTable({ metrics, title }: { metrics: BacktestMetric[]; title: string }) {
  return <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label={title}>
    <table className="fundamental-table backtest-table metrics-table">
      <thead><tr><th scope="col">Grup</th><th scope="col">Ufuk</th><th scope="col">Gözlem</th><th scope="col">Ölçülen</th>
        <th scope="col">Eksik</th><th scope="col">Örtüşen</th><th scope="col">Ort. brüt</th><th scope="col">Medyan</th>
        <th scope="col">Pozitif</th><th scope="col">Negatif</th><th scope="col">Maliyetli alım ort.</th>
        <th scope="col">BIST 100 farkı</th><th scope="col">Sektör farkı</th></tr></thead>
      <tbody>{metrics.map((metric) => <tr key={`${metric.group}/${metric.horizon}`}>
        <th scope="row">{strategyNames.get(metric.group) ?? metric.group}</th><td>{metric.horizon} gün</td>
        <td>{metric.total}</td><td>{metric.measured}</td><td>{metric.unavailable}</td><td>{metric.overlapping}</td>
        <td>{rate(metric.mean)}</td><td>{rate(metric.median)}</td><td>{rate(metric.positive)}</td><td>{rate(metric.negative)}</td>
        <td>{rate(metric.netMean)}</td>
        <td>{excess(metric.bist100Excess)}<span>{metric.bist100Count} eşleşme</span></td>
        <td>{excess(metric.sectorExcess)}<span>{metric.sectorCount} eşleşme</span></td>
      </tr>)}</tbody>
    </table>
  </div>
}

function Snapshot({ runId, observation }: { runId: string; observation: string }) {
  const [response, setResponse] = useState<{ key: string; data?: BacktestEvidence }>()
  const path = `${backtestPath}?${new URLSearchParams({ run: runId, observation })}`
  useEffect(() => {
    const controller = new AbortController()
    async function read() {
      try {
        const reply = await fetch(path, { signal: controller.signal })
        if (!reply.ok) throw new Error()
        const data = await reply.json() as BacktestEvidence
        if (!controller.signal.aborted) setResponse({ key: path, data })
      } catch {
        if (!controller.signal.aborted) setResponse({ key: path })
      }
    }
    void read()
    return () => controller.abort()
  }, [path])
  if (response?.key !== path) return <LoadingState text="Ajan kaydı okunuyor…" />
  if (!response.data) return <p role="alert">Ajan kaydı okunamadı.</p>
  const { snapshot, observation: row } = response.data
  return <div className="backtest-snapshot">
    <h3>{row.symbol} · {row.label}</h3>
    <p>Analiz anı {backtestStamp(row.analysisAsOf)} · erişilebilir karar {backtestStamp(row.decidedAt)} · {row.ref.version}</p>
    <p className="mono">{row.ref.id}</p>
    <ul className="backtest-plain">{row.outcomes.map((item) => <li key={item.horizon}>
      {item.horizon} gün · {item.entry ? `${backtestStamp(item.entry.at)} açılış ${decimal(item.entry.price)}` : 'Giriş fiyatı yok'}
      {' · '}{item.exit ? `${backtestStamp(item.exit.at)} kapanış ${decimal(item.exit.price)}` : item.issue}
    </li>)}</ul>
    {snapshot === null ? <p>Kaynak anlık görüntüsü arşivde artık erişilebilir değil.</p> : <details className="fundamental-details">
      <summary>Kayıtlı ajan çıktısı</summary><pre tabIndex={0}>{JSON.stringify(snapshot, null, 2)}</pre>
    </details>}
  </div>
}

const breakdownOptions = [
  { value: 'labels', label: 'Etiket' }, { value: 'symbols', label: 'Sembol' },
  { value: 'sectors', label: 'Sektör' }, { value: 'strategies', label: 'Strateji' },
] as const

export function BacktestReport({ run, total, offset, observation }: { run: BacktestRun; total: number; offset: number; observation?: string }) {
  const [unique, setUnique] = useState(false)
  const [group, setGroup] = useState<typeof breakdownOptions[number]['value']>('labels')
  const [horizon, setHorizon] = useState<BacktestHorizon>(run.config.horizons[0])
  const result = unique ? run.results.unique : run.results.all
  const link = (nextOffset: number, key?: string) => `?${new URLSearchParams({ run: run.id, offset: String(nextOffset),
    ...(key ? { observation: key } : {}) })}`
  const status = run.status === 'READY' ? 'Ölçüm hazır' : run.status === 'PARTIAL' ? 'Kısmi ölçüm' : 'Veri yetersiz'
  return (
    <section className="panel fundamental-panel" aria-label="Tarihsel doğrulama raporu">
      <PanelHeading title={`${backtestScopes[run.config.scope]} · tarihsel doğrulama`}
        description={`${run.config.from} – ${run.config.through} · ${frameLabels[run.config.frame]}`}
        actions={<Badge tone={run.status === 'READY' ? 'teal' : 'orange'} dot>{status}</Badge>} />
      <div className="fundamental-body backtest-report">
        <p>Çalışma {run.id} · kayıt {backtestStamp(run.recordedAt)}</p>
        <details className="fundamental-details" open={!total}><summary>Kayıtlı veri kapsamı</summary>
          <BacktestCoverage readiness={run.readiness} />
        </details>
        {total > 0 && <>
          <div className="fundamental-controls">
            <Field label="Örneklem"><Select label="Örneklem" value={unique ? 'unique' : 'all'}
              options={[{ value: 'all', label: 'Tüm sinyaller' }, { value: 'unique', label: 'Benzersiz karar günleri' }]}
              onChange={(value) => setUnique(value === 'unique')} /></Field>
            <Field label="Kırılım"><Select label="Kırılım" value={group} options={[...breakdownOptions]} onChange={setGroup} /></Field>
          </div>
          <h3>Genel ölçüm</h3>
          <MetricTable metrics={result.overall} title="Genel tarihsel sonuçlar" />
          <h3>Seçili kırılım</h3>
          {result[group].length ? <MetricTable metrics={result[group]} title="Tarihsel sonuç kırılımı" /> : <p>Bu kapsamda kırılım kaydı yok.</p>}
          <p>Oranlar gözlenen örnekleme aittir. Fazla getiri yüzde puanla ve endeksle eşleşen gözlem sayısıyla gösterilir.</p>
          <div className="fundamental-controls">
            <Field label="Gözlem ufku"><Select label="Gözlem ufku" value={String(horizon)}
              options={run.config.horizons.map((value) => ({ value: String(value), label: `${value} işlem günü` }))}
              onChange={(value) => setHorizon(Number(value) as BacktestHorizon)} /></Field>
          </div>
          <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Kayıtlı karar gözlemleri">
            <table className="fundamental-table backtest-table">
              <thead><tr><th scope="col">Sembol / etiket</th><th scope="col">Karar zamanı</th><th scope="col">Giriş / çıkış</th>
                <th scope="col">Brüt</th><th scope="col">Maliyetli alım</th><th scope="col">Arşiv</th></tr></thead>
              <tbody>{run.observations.map((row) => {
                const outcome = row.outcomes.find((item) => item.horizon === horizon)
                return <tr key={row.key}><th scope="row">{row.symbol}<span>{row.label}{row.uniqueDay ? '' : ' · Aynı gün tekrar'}</span></th>
                  <td>{backtestStamp(row.decidedAt)}</td><td>{outcome?.entry?.date ?? '—'} / {outcome?.exit?.date ?? '—'}
                    {outcome?.issue && <span>{outcome.issue}</span>}</td>
                  <td>{rate(outcome?.gross ?? null)}</td><td>{rate(outcome?.net ?? null)}</td>
                  <td><Link className="back-link" to={link(offset, row.key)}>Anlık görüntü</Link></td></tr>
              })}</tbody>
            </table>
          </div>
          <nav className="backtest-pagination" aria-label="Gözlem sayfaları">
            {offset > 0 && <Link className="button secondary small" to={link(Math.max(0, offset - 40))}>Önceki</Link>}
            <span>{Math.min(offset + 1, total)}–{Math.min(offset + run.observations.length, total)} / {total}</span>
            {offset + run.observations.length < total && <Link className="button secondary small" to={link(offset + 40)}>Sonraki</Link>}
          </nav>
          {observation && <div className="fundamental-decision">
            <Link className="back-link" to={link(offset)}>Anlık görüntüyü kapat</Link>
            <Snapshot runId={run.id} observation={observation} />
          </div>}
        </>}
        <details className="fundamental-details"><summary>Formüller ve kayıtlı sürümler</summary>
          <p>Brüt getiri = çıkış kapanışı ÷ sonraki işlem yapılabilir seans açılışı − 1. Fazla getiri = brüt getiri − aynı seanslardaki endeks getirisi.</p>
          <p>Alım etiketlerinin maliyetli referansı her tarafta {decimal(run.config.commissionBps)} baz puan komisyon ve {decimal(run.config.slippageBps)} baz puan kayma kullanır.</p>
          <p>Ölçüm {run.version}{run.versions.length > 0 && ` · Ajan sürümleri ${run.versions.join(', ')}`}</p>
          {run.rules.map((model) => <p key={JSON.stringify(model)}>
            {model.version} · S = {percent(model.weights.fundamental * 100)} F + {percent(model.weights.technical * 100)} T.
            GÜÇLÜ AL {model.thresholds.strongBuy.combined}/{model.thresholds.strongBuy.fundamental}/{model.thresholds.strongBuy.technical}.
            AL {model.thresholds.buy.combined}/{model.thresholds.buy.fundamental}/{model.thresholds.buy.technical}.
            Çıkış S &lt; {model.thresholds.exit}. Yüksek risk S &lt; {model.thresholds.highRisk.combined} ve bir bileşen &lt; {model.thresholds.highRisk.component}
            {' '}veya doğrulanmış ciddi risk. Ayrışma {model.thresholds.disagreement} puan.
          </p>)}
          {run.rules.some(({ version }) => version === 'bist-decision-1') &&
            <p>İstek tanımındaki yüksek risk eşiği iki bileşeni kapsıyordu. Kayıtlı bist-decision-1 kuralı en az bir bileşeni kontrol ediyor.</p>}
          {run.fundamentalModels.map((model) => <p key={`${model.modelVersion}/${model.profile}`}>
            {model.modelVersion} · {model.profile} · {model.categories.map(({ id, weight }) =>
              `${fundamentalCategories[id as keyof typeof fundamentalCategories] ?? id} ${percent(weight)}`).join(' · ')}
          </p>)}
        </details>
      </div>
    </section>
  )
}
