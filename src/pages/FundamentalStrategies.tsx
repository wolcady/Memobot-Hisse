import { BookOpen, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { fundamentalStrategiesPath, fundamentalStrategyRules } from '../../shared/fundamental-strategies'
import type {
  FundamentalRuleStatus, FundamentalStrategiesView, FundamentalStrategyRule, FundamentalUnit,
} from '../../shared/fundamental-strategies'
import { monitorRules } from '../../shared/monitor'
import { Badge, EmptyState, Field, LoadingState, PageHeader, PanelHeading, Select } from '../components/ui'
import { dateText, decimal, integer, shortTime } from '../data/format'
import type { Tone } from '../data/types'

const ruleStatus: Record<FundamentalRuleStatus, { label: string; tone: Tone }> = {
  INVALID: { label: 'Geçersiz', tone: 'orange' },
  PASS: { label: 'Geçti', tone: 'teal' },
  FAIL: { label: 'Geçemedi', tone: 'muted' },
  MISSING: { label: 'Veri eksik', tone: 'orange' },
  NOT_APPLICABLE: { label: 'Uygulanmaz', tone: 'muted' },
}

const statusText: Partial<Record<FundamentalStrategiesView['status'], string>> = {
  NO_DATA: 'Bu hisse için dönem mali tablosu alınamadı.',
  INVALID_SYMBOL: 'Hisse güncel BIST Tüm listesinde bulunamadı.',
  SOURCE_UNAVAILABLE: 'Mali veri kaynağına ulaşılamadı.',
  SOURCE_REQUIRED: 'Borsapy ortamı kurulunca mali tablolar yüklenebilir.',
  RATE_LIMITED: 'Kaynağın sorgu sınırına ulaşıldı. Birkaç dakika sonra yeniden deneyebilirsin.',
  ACCESS_DENIED: 'Mali veri kaynağı isteği kabul etmedi.',
}

const comparisons = { GT: '>', GTE: '≥', LTE: '≤' } as const

function metric(value: number | null, unit: FundamentalUnit) {
  if (value === null) return '—'
  if (unit === 'TRY') return integer(value) + ' TL'
  return unit === 'PERCENT' ? '%' + decimal(value) : decimal(value) + '×'
}

function StrategyTable({ rows }: { rows?: FundamentalStrategyRule[] }) {
  return (
    <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Temel strateji koşulları ve mali göstergeler">
      <table className="fundamental-table">
        <thead><tr>
          <th scope="col">Gösterge</th><th scope="col">Strateji</th><th scope="col">Ölçülen değer</th>
          <th scope="col">Koşul</th><th scope="col">Ağırlık</th><th scope="col">Sonuç</th>
        </tr></thead>
        <tbody>{fundamentalStrategyRules.map(definition => {
          const rule = rows?.find(({ id }) => id === definition.id)
          const { id, indicator, strategy, unit, comparison, threshold, weight } = rule ?? definition
          const status = rule && ruleStatus[rule.status]
          const applicable = rule?.status !== 'NOT_APPLICABLE'
          return <tr key={id}>
            <th scope="row">{indicator}</th>
            <td>{strategy}{rule?.note && <span>{rule.note}</span>}</td>
            <td className="mono">{metric(rule?.value ?? null, unit)}</td>
            <td>{applicable ? comparisons[comparison] + ' ' + metric(threshold, unit) : '—'}</td>
            <td className="mono">{applicable ? weight : '—'}</td>
            <td>{status ? <Badge tone={status.tone}>{status.label}</Badge> : '—'}</td>
          </tr>
        })}</tbody>
      </table>
    </div>
  )
}

export function FundamentalStrategies() {
  const [params, setParams] = useSearchParams()
  const requested = params.get('symbol')?.trim().toUpperCase() ?? ''
  const path = requested ? fundamentalStrategiesPath + '?' + new URLSearchParams({ symbol: requested }) : fundamentalStrategiesPath
  const [reload, setReload] = useState(0)
  const [response, setResponse] = useState<{ key: string; data?: FundamentalStrategiesView; error?: string }>()
  const [symbols, setSymbols] = useState<FundamentalStrategiesView['symbols']>([])
  const key = path + '/' + reload
  const current = response?.key === key ? response : undefined
  const view = current?.data
  const report = view?.report
  const error = current?.error ?? (view && statusText[view.status])
  const selected = symbols.some(({ symbol }) => symbol === requested) ? requested : view?.selected ?? ''
  const passes = report?.value != null && report.eligible && report.value >= monitorRules.fundamentalMin

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const response = await fetch(path, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(55_000)]) })
        if (!response.ok) throw new Error()
        const data: FundamentalStrategiesView = await response.json()
        if (!Array.isArray(data?.symbols)) throw new Error()
        if (!controller.signal.aborted) {
          if (data.symbols.length) setSymbols(data.symbols)
          setResponse({ key, data })
        }
      } catch {
        if (!controller.signal.aborted) setResponse({ key, error: 'Mali değerlendirme alınamadı. Yeniden deneyebilirsin.' })
      }
    }
    void load()
    return () => controller.abort()
  }, [key, path])

  return (
    <div className="page-stack">
      <PageHeader title="Temel Stratejiler" description="BIST Tüm hisselerinin mali filtreleri ve teknik aşamaya geçiş koşulları."
        actions={<Link className="button secondary" to="/">Otomatik tarama</Link>} />
      <section className="panel fundamental-panel">
        <PanelHeading title="Temel değerlendirme" actions={<Badge tone="teal">İş Yatırım · Mali tablolar</Badge>} />
        <div className="fundamental-body">
          <Field label="Hisse">
            <Select value={selected} options={[
              { value: '', label: symbols.length ? 'Hisse seç' : 'BIST Tüm listesi yükleniyor' },
              ...symbols.map(({ symbol, name }) => ({ value: symbol, label: symbol + ' · ' + name })),
            ]} onChange={symbol => setParams(symbol ? { symbol } : {})} disabled={!symbols.length} />
          </Field>
          {!current && <LoadingState text="Mali tablolar alınıyor…" />}
          {error && <EmptyState compact icon={BookOpen} title={error}
            action={<button type="button" className="button secondary small" onClick={() => setReload(value => value + 1)}>
              <RefreshCw size={14} /> Yeniden dene
            </button>} />}
          {report && <div aria-live="polite">
            <dl className="fundamental-scores">
              <div><dt>Mali dönem sonu</dt><dd>{report.periodEnd ? dateText(report.periodEnd) : '—'}</dd></div>
              <div><dt>Temel puan</dt><dd className="mono">{report.value === null ? '—' : decimal(report.value) + ' / 100'}</dd></div>
              <div><dt>Doğrulanan ağırlık</dt><dd className="mono">{report.availableWeight} / {report.applicableWeight}</dd></div>
              <div><dt>Otomatik tarama</dt><dd><Badge tone={passes ? 'teal' : 'muted'}>
                {report.value === null ? 'Puan bekleniyor' : passes ? 'Teknik aşamaya geçer' : 'Temel filtre dışında'}
              </Badge></dd></div>
            </dl>
            {report.issue && <p className="notice tone-orange">{report.issue}</p>}
            {report.finance && <p>Banka ve sigorta profili uygulanır. Puan, geçerli ölçütlerle 100 üzerinden hesaplanır.</p>}
            <p>Mali veri alımı {shortTime(report.observedAt ?? undefined)}</p>
            {passes && selected && <Link className="text-link" to={'/teknik-stratejiler?symbol=' + selected}>Teknik stratejileri incele</Link>}
          </div>}
        </div>
      </section>
      <section className="panel fundamental-panel">
        <PanelHeading title="10 gösterge ve strateji" />
        <div className="fundamental-body">
          <StrategyTable rows={report?.rules} />
          <details className="fundamental-details">
            <summary>Puan nasıl hesaplanır?</summary>
            <p>Otomatik taramada dönem net kârı ve öz kaynak pozitif, temel puan en az {monitorRules.fundamentalMin} olmalı. Bu koşulu geçen hisseler teknik filtreye alınır.</p>
            <p>Puan için uygulanabilir ağırlığın en az %80’i doğrulanmalıdır. Eksik göstergeler puan kazandırmaz. Öz kaynak ve aktif kârlılığı hesaplanırken dönem net kârı yıllığa ölçeklenir.</p>
            <p>Net borç hesabı kısa ve uzun vadeli finansal borçlardan nakit ve benzerlerini çıkarır. Net kâr marjında aynı dönemin satış ve finans sektörü gelirleri kullanılır.</p>
          </details>
        </div>
      </section>
    </div>
  )
}
