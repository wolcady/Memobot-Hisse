import type { CombinedFundamental, CombinedLabel, FundamentalResult, TechnicalEvidence } from '../../shared/fundamental.ts'
import type { TechnicalRun } from '../../shared/strategy.ts'
import { fundamentalConfig as config } from './config.ts'

export function technicalEvidence(run: TechnicalRun | null): TechnicalEvidence {
  const score = run?.technical_score
  const exits = run?.decisions.filter((item) => item.recommendation === 'SAT/ÇIKIŞ' && item.status === 'READY' &&
    item.symbol === run.symbol && Date.parse(item.decisionAt) <= Date.parse(run.decidedAt)) ?? []
  return {
    runId: run?.id ?? null, decidedAt: run?.decidedAt ?? null,
    technical_score: typeof score === 'number' && Number.isFinite(score) && score >= 0 && score <= 100 ? score : null,
    reason: typeof run?.technical_reason === 'string' && run.technical_reason.trim() ? run.technical_reason : null,
    exits: exits.map(({ id, name, explanation }) => ({ id, name, explanation })),
  }
}

const display = (value: number) => value.toLocaleString('tr-TR', { maximumFractionDigits: 2 })

export function combineFundamentals(fundamental: FundamentalResult, technical: TechnicalEvidence, holding: boolean): CombinedFundamental {
  const f = fundamental.status === 'READY' ? fundamental.fundamental_score : null
  const t = technical.technical_score
  const eligible = f !== null && t !== null
  const s = eligible ? config.fundamentalWeight * f + config.technicalWeight * t : null
  const thresholds = config.thresholds
  const critical = fundamental.risks.filter(({ severity }) => severity === 'CRITICAL')
  const serious = critical.find(({ verifiedSerious }) => verifiedSerious)
  const lowBoth = s !== null && s < thresholds.highRisk.combined &&
    Math.min(f!, t!) < thresholds.highRisk.component
  const confirmedExit = holding && technical.exits.length > 0
  const divergent = eligible && Math.abs(f - t) >= thresholds.divergence
  const exit = s !== null && s < thresholds.exit
  function buy(level: typeof thresholds.strong | typeof thresholds.buy) {
    return s !== null && s >= level.combined && f! >= level.fundamental && t! >= level.technical && !critical.length
  }
  const strongBuy = buy(thresholds.strong)
  const regularBuy = buy(thresholds.buy)
  const conditions: CombinedFundamental['conditions'] = [
    { label: 'Her iki puan mevcut', passed: eligible, available: true },
    { label: 'Temel veri kapsamı yeterli', passed: f !== null, available: true },
    { label: 'Kritik finansal risk yok', passed: critical.length === 0, available: fundamental.report !== null },
    { label: 'Doğrulanmış ciddi finansal veya denetim riski', passed: Boolean(serious), available: fundamental.report !== null },
    { label: `Yüksek risk puan sınırı · S < ${thresholds.highRisk.combined} ve F veya T < ${thresholds.highRisk.component}`, passed: lowBoth, available: eligible },
    { label: 'Eldeki pozisyon için teknik çıkış', passed: confirmedExit, available: technical.runId !== null || !holding },
    { label: `Ayrışma · |F − T| ≥ ${thresholds.divergence}`, passed: divergent, available: eligible },
    { label: `Çıkış puan sınırı · S < ${thresholds.exit}`, passed: exit, available: eligible },
    { label: `GÜÇLÜ AL · S ≥ ${thresholds.strong.combined}, F ≥ ${thresholds.strong.fundamental}, T ≥ ${thresholds.strong.technical}`, passed: strongBuy, available: eligible },
    { label: `AL · S ≥ ${thresholds.buy.combined}, F ≥ ${thresholds.buy.fundamental}, T ≥ ${thresholds.buy.technical}`, passed: regularBuy, available: eligible },
  ]

  const explanation: string[] = []
  if (f !== null) {
    const best = [...fundamental.indicators].filter((item) => item.indicator_score !== null)
      .sort((a, b) => b.indicator_score! - a.indicator_score!)[0]
    const evidence = best?.indicator_score == null ? '' : ` En yüksek gösterge ${best.name} (${display(best.indicator_score)}).`
    explanation.push(`Temel puan ${display(f)}, gösterge kapsamı %${display(fundamental.coverage)}.${evidence}`)
  } else {
    explanation.push(`Temel puan hesaplanamadı. Gösterge kapsamı %${display(fundamental.coverage)}.`)
  }
  if (t !== null) explanation.push(`Teknik Ajanın kayıtlı puanı ${display(t)}.`)
  else explanation.push(technical.runId ? 'Kayıtlı Teknik Ajan çıktısında geçerli technical_score bulunmuyor.'
    : 'Analiz zamanı itibarıyla kayıtlı teknik karar bulunmuyor.')
  if (technical.reason) explanation.push(technical.reason)
  if (divergent) {
    explanation.push(`Temel ve teknik puanlar ${display(Math.abs(f! - t!))} puan ayrışıyor. ${f! > t!
      ? 'Temel göstergeler daha güçlü, teknik görünüm aynı düzeyde teyit vermiyor.'
      : 'Teknik görünüm daha güçlü, temel göstergeler aynı düzeyde destek vermiyor.'}`)
  }
  if (critical.length) explanation.push(`Kritik riskler AL etiketlerini engeller. ${critical.map(({ message }) => message).join(' ')}`)
  const warning = fundamental.risks.find(({ effect }) => effect === 'DIVIDEND_CAP') ??
    fundamental.risks.find(({ effect }) => effect === 'CONTEXT')
  if (warning) explanation.push(warning.message)
  if (!eligible) {
    explanation.push('Birleşik puan ve etiket için her iki puan gerekli.')
    return { technical_score: t, combined_score: null, label: null, explanation: explanation.join(' '), conditions, holding }
  }

  let label: CombinedLabel
  if (serious || lowBoth) {
    label = 'GÜÇLÜ SAT/YÜKSEK RİSK'
    explanation.push(serious ? 'Doğrulanmış ciddi risk yüksek risk sınıfını belirledi.'
      : 'Ağırlıklı puan ve bileşen puanı yüksek risk eşiklerinin altında.')
  } else if (confirmedExit) {
    label = 'SAT/ÇIKIŞ'
    explanation.push(`Eldeki pozisyon için ${technical.exits.map(({ name }) => name).join(', ')} çıkış sinyali kaydetti.`)
  } else if (divergent) {
    label = 'NÖTR'
    explanation.push('Puanlar arasındaki fark nedeniyle karar nötr.')
  } else if (exit) {
    label = 'SAT/ÇIKIŞ'
    explanation.push(holding ? 'Birleşik puan çıkış değerlendirme eşiğinin altında.' : 'Birleşik puan çıkış eşiğinin altında. Yeni alım önerisi yok.')
  } else if (strongBuy || regularBuy) {
    label = strongBuy ? 'GÜÇLÜ AL' : 'AL'
    explanation.push(`${label} için ağırlıklı puan ve bileşen eşikleri karşılandı.`)
  } else {
    label = 'NÖTR'
    explanation.push('Puanlar ve risk durumu alım koşullarının tamamını karşılamıyor.')
  }
  if (label === 'GÜÇLÜ SAT/YÜKSEK RİSK' && !holding) explanation.push('Yeni alım önerisi yok.')
  return { technical_score: t, combined_score: s, label, explanation: explanation.join(' '), conditions, holding }
}
