import type { DecisionNewsInput, DecisionNewsItem } from '../../shared/decision.ts'
import type { FundamentalReportRef, FinancialRisk } from '../../shared/fundamental.ts'
import type { NewsDecisionSnapshot, NewsEvent } from '../../shared/news.ts'

const reliable = new Set(['READY', 'SOURCE_DELAYED'])
const riskTags: Record<string, { message: string; effect: 'HIGH_RISK' | 'BLOCK_BUY'; financialRiskId?: string }> = {
  'olumsuz-denetçi-görüşü': { effect: 'HIGH_RISK', message: 'Bağımsız denetçinin olumsuz görüşü doğrulandı.', financialRiskId: 'AUDIT_OPINION' },
  'denetçi-görüş-vermekten-kaçındı': { effect: 'HIGH_RISK', message: 'Bağımsız denetçinin görüş vermekten kaçınması doğrulandı.', financialRiskId: 'AUDIT_OPINION' },
  'önemli-süreklilik-belirsizliği': { effect: 'HIGH_RISK', message: 'İşletmenin sürekliliğine ilişkin önemli belirsizlik doğrulandı.', financialRiskId: 'GOING_CONCERN' },
  'temerrüt': { effect: 'HIGH_RISK', message: 'Temerrüt KAP kaydında doğrulandı.' },
  'ciddi-finansal-usulsüzlük': { effect: 'HIGH_RISK', message: 'Ciddi finansal usulsüzlük KAP kaydında doğrulandı.' },
  'işlem-sırası-durduruldu': { effect: 'BLOCK_BUY', message: 'Doğrulanmış işlem durdurma kaydı alım etiketlerini engelliyor.' },
  'faaliyet-durması': { effect: 'BLOCK_BUY', message: 'Doğrulanmış faaliyet durması alım etiketlerini engelliyor.' },
}

const timeAtOrBefore = (at: string, cutoff: string) => Number.isFinite(Date.parse(at)) && Date.parse(at) <= Date.parse(cutoff)

function visible(event: NewsEvent, symbol: string, from: string, cutoff: string) {
  return event.issuers.some((issuer) => issuer.symbol === symbol) && event.publishedAt &&
    Date.parse(event.publishedAt) >= Date.parse(from) &&
    [event.publishedAt, event.firstSeenAt, event.lastSeenAt, event.receivedAt, event.availableAt, event.updatedAt]
      .every((at) => at === null || timeAtOrBefore(at, cutoff))
}

function official(event: NewsEvent) {
  return event.source.kind === 'kap' && reliable.has(event.quality) && event.unmatchedClaims.length === 0
}

function relatesToReport(event: NewsEvent, report: FundamentalReportRef | null) {
  return event.source.kind === 'kap' && report !== null &&
    ([event.id, event.kapDisclosureId, ...event.relatedIds].includes(report.disclosureId))
}

const key = (source: string, id: string) => JSON.stringify([source, id])
const eventTime = (event: NewsEvent) => Date.parse(event.updatedAt ?? event.publishedAt ?? '')

export function decisionNews(snapshot: NewsDecisionSnapshot, symbol: string, cutoff: string, report: FundamentalReportRef | null,
  risks: FinancialRisk[]): DecisionNewsInput {
  const events = snapshot.events.filter((event) => visible(event, symbol, snapshot.from, cutoff))
  const byKey = new Map(events.map((event) => [key(event.source.id, event.id), event]))
  const superseded = new Set<string>()
  for (const event of [...events].sort((a, b) => eventTime(b) - eventTime(a))) {
    if (!official(event) || superseded.has(key(event.source.id, event.id))) continue
    const revision = event.revision === 'cancellation' || event.revision === 'correction'
    const reopening = event.tags.includes('işlem-sırası-açıldı')
    for (const id of event.relatedIds) {
      const targetKey = key(event.source.id, id)
      const target = byKey.get(targetKey)
      if (target && eventTime(target) <= eventTime(event) && (revision || (reopening && target.tags.includes('işlem-sırası-durduruldu')))) {
        superseded.add(targetKey)
      }
    }
  }
  const items = events.map((event): DecisionNewsItem => {
    const verified = official(event) && event.confidence !== 'düşük'
    const isSuperseded = superseded.has(key(event.source.id, event.id))
    if (isSuperseded) return { event, verified, effect: 'SUPERSEDED', reason: 'Bağlantılı ve doğrulanmış KAP kaydı bu sürümü geçersiz kıldı.' }
    const risk = verified && event.revision !== 'cancellation' && (event.direction === 'olumsuz' || event.direction === 'karma') &&
      event.importance === 'yüksek'
      ? event.tags.flatMap((tag) => Object.hasOwn(riskTags, tag) ? [riskTags[tag]] : []).sort((a, b) =>
        Number(b.effect === 'HIGH_RISK') - Number(a.effect === 'HIGH_RISK'))[0] : undefined
    const sameReport = relatesToReport(event, report)
    if (sameReport && (!risk || (risk.financialRiskId && risks.some((item) => item.verifiedSerious && item.id === risk.financialRiskId)))) {
      return { event, verified, effect: 'ALREADY_REFLECTED', reason: 'Aynı açıklama kullanılan finansal rapor veya risk kaydında yer alıyor.' }
    }
    if (risk) return { event, verified, effect: risk.effect, reason: risk.message }
    return { event, verified, effect: 'CONTEXT', reason: verified
      ? 'Kayıt karar açıklamasında bağlam olarak gösteriliyor.'
      : 'Nihai etiketi sınırlayacak doğrulanmış resmî kanıt yok.' }
  })
  const available = snapshot.sources.filter((source) => reliable.has(source.quality) && source.lastSuccessAt &&
    timeAtOrBefore(source.lastSuccessAt, cutoff))
  const coverage = available.some((source) => source.kind === 'kap') && available.length === snapshot.sources.length && !snapshot.truncated
    ? 'AVAILABLE' : available.length || items.length ? 'PARTIAL' : 'UNAVAILABLE'
  return { version: snapshot.version, from: snapshot.from, sources: snapshot.sources, truncated: snapshot.truncated, coverage, items, affectedLabel: false }
}
