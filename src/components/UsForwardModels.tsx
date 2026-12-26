import { useEffect, useState } from 'react'
import type { UsForwardModelView, UsForwardView } from '../../shared/us-market'
import { usMarketRequest } from '../data/us-market'
import { Field } from './ui'

const decimal = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 4 })
const percent = new Intl.NumberFormat('tr-TR', { style: 'percent', maximumFractionDigits: 1 })
const time = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', dateStyle: 'short', timeStyle: 'short' })
const show = (value: number | null) => value === null ? '—' : decimal.format(value)
const states: Record<UsForwardModelView['models'][number]['evaluation']['state'], string> = {
  COLLECTING: 'İleri örnekler birikiyor', INSUFFICIENT: 'İleri örnek yetersiz',
  IMPROVED: 'İleri dönemde Brier kaybı azaldı', NO_GAIN: 'İleri dönemde tutarlı iyileşme ölçülmedi',
}

export function UsForwardModels({ cohorts }: { cohorts: UsForwardView['cohorts'] }) {
  const [view, setView] = useState<UsForwardModelView>()
  const [selected, setSelected] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const loaded = !!view
  const minimumSamples = view?.minimumSamples ?? 30
  const minimumSessions = view?.minimumSessions ?? 10
  const frozen = new Set(view?.models.map(item => item.model.id))
  const choices = cohorts.filter(row => row.sample >= minimumSamples && row.sessions >= minimumSessions && !frozen.has(row.id))
  const chosen = choices.some(row => row.id === selected) ? selected : ''

  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function update() {
      try {
        const result = await usMarketRequest<UsForwardModelView>(undefined, undefined, 'forwardModels')
        if (active) setView(result)
      } catch (failure) {
        if (active) setError(failure instanceof Error ? failure.message : 'Model arşivi okunamadı.')
      } finally {
        if (active) timer = setTimeout(() => void update(), 60_000)
      }
    }
    void update()
    return () => { active = false; clearTimeout(timer) }
  }, [])

  async function freeze() {
    if (!chosen) return
    setBusy(true)
    setError('')
    try {
      setView(await usMarketRequest<UsForwardModelView>('freezeForwardModel', { cohortId: chosen }))
      setSelected('')
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Model sabitlenemedi.') }
    finally { setBusy(false) }
  }

  return <div>
    <h3>ABD istatistik modeli · İleri dönem kıyası</h3>
    <p>Örnekler, sanal girişi gerçekleşen AL kurulumlarından gelir. Sabit model, sonraki 45 günde net kazanç olasılığını
      {' '}geçmiş örneklerin ortak başarı oranıyla kıyaslar. Brier kaybında düşük değer daha iyi.</p>
    {!!choices.length && <div className="settings-connection-actions">
      <Field label="Strateji ve veri grubu"><select disabled={!loaded || busy} value={chosen} onChange={event => setSelected(event.target.value)}>
        <option value="">Bir grup seç</option>
        {choices.map(row => <option key={row.id} value={row.id}>{row.strategy} · {row.strategyVersion} · {row.feed.toUpperCase()}
          {' · '}{row.decisionVersion} · {row.policyVersion} · {row.ruleVersion} · {row.sample} kapanış</option>)}
      </select></Field>
      <button className="button secondary small" type="button" disabled={!loaded || !chosen || busy} onClick={() => void freeze()}>
        {busy ? 'Sabitleniyor…' : 'Modeli sabitle'}</button>
    </div>}
    {error && <p role="status">{error}</p>}
    {!choices.length && !view?.models.length && <p>Model sabitleme için en az {minimumSamples} kapanış ve {minimumSessions} farklı seans gerekiyor.</p>}
    {view?.models.map(({ model, evaluation }) => <details key={model.id}>
      <summary>{model.cohort.strategy} · {model.cohort.feed.toUpperCase()} · {states[evaluation.state]}</summary>
      <p>{model.version} · {model.cohort.strategyVersion} · {model.cohort.decisionVersion} · {model.cohort.policyVersion} · {model.cohort.ruleVersion}</p>
      <p>{time.format(new Date(model.frozenAt))} tarihinde sabitlendi · Eğitim {model.trainingSample} kapanış / {model.trainingSessions} seans
        {' · Değerlendirme '}{model.evaluateFrom} – {model.evaluateThrough}</p>
      <p>İleri örnek {evaluation.sample} / {evaluation.sessions} seans · Brier referans {show(evaluation.baselineBrier)}
        {' · Model '}{show(evaluation.modelBrier)}{' · Seans başına ortalama Brier iyileşmesi '}{show(evaluation.pairedSessionGain)}</p>
      <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Karar puanı ve model olasılığı dağılımı"><table className="fundamental-table">
        <thead><tr><th scope="col">Karar puanı</th><th scope="col">Eğitim örneği</th><th scope="col">Model olasılığı</th>
          <th scope="col">İstatistik puanı önizlemesi</th></tr></thead>
        <tbody>{model.buckets.map((bucket, index) => <tr key={bucket.minimum}>
          <th scope="row">{model.buckets[index + 1] ? `${bucket.minimum}–${model.buckets[index + 1].minimum - 1}` : `${bucket.minimum}+`}</th>
          <td>{bucket.sample}</td><td>{percent.format(bucket.probability)}</td>
          <td>{bucket.shadowPoints > 0 ? '+' : ''}{bucket.shadowPoints}</td>
        </tr>)}</tbody>
      </table></div>
      <p>Ortak başarı olasılığı {percent.format(model.baselineProbability)} · Karar puanına istatistik katkısı onay bekliyor.</p>
    </details>)}
  </div>
}
