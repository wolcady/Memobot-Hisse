import { stockTickAligned } from './price-tick.ts'
import type { ScanQuote } from './source.ts'
import type { BrokerDisclosure } from '../../shared/disclosure.ts'

export function knownTradingStatus(events: readonly BrokerDisclosure[], cutoff: string) {
  const time = Date.parse(cutoff)
  return events.filter(event => event.tradingStatus && Number.isFinite(Date.parse(event.observedAt)) &&
    Date.parse(event.observedAt) <= time && Date.parse(event.publishedAt ?? event.receivedAt) <= time)
    .sort((a, b) => Date.parse(b.publishedAt ?? b.receivedAt) - Date.parse(a.publishedAt ?? a.receivedAt) ||
      Date.parse(b.observedAt) - Date.parse(a.observedAt) || Number(b.tradingStatus === 'HALTED') - Number(a.tradingStatus === 'HALTED'))[0]?.tradingStatus
}

type Boundaries = { lower: number; upper: number; reference: number }

export function comparisonExecution(quote: ScanQuote | undefined, margins: Boundaries | undefined,
  tradingStatus?: BrokerDisclosure['tradingStatus']) {
  if (tradingStatus === 'HALTED') return { ready: true, veto: true, reason: 'ISLEM_SIRASI_DURDURULDU' } as const
  if (!quote) return { ready: false, veto: false, reason: 'SEANS_FIYATI_BEKLENIYOR' } as const
  if (!margins || ![margins.reference, margins.lower, margins.upper].every(Number.isFinite) ||
    margins.lower <= 0 || margins.reference < margins.lower || margins.reference > margins.upper) {
    return { ready: false, veto: false, reason: 'RESMI_MARJ_BEKLENIYOR' } as const
  }
  if (!Number.isFinite(quote.price) || quote.price < margins.lower || quote.price > margins.upper) {
    return { ready: false, veto: true, reason: 'FIYAT_MARJ_DISINDA' } as const
  }
  if (quote.price === margins.upper || quote.price === margins.lower) {
    return { ready: true, veto: true, reason: 'FIYAT_MARJI_TEMASI' } as const
  }
  if (!stockTickAligned(quote.price)) {
    return { ready: false, veto: true, reason: 'FIYAT_ADIMI_UYUSMAZLIGI' } as const
  }
  if (quote.volume == null || !Number.isFinite(quote.volume) || quote.volume <= 0) {
    return { ready: false, veto: false, reason: 'ISLEM_HACMI_DOGRULANMADI' } as const
  }
  return { ready: true, veto: false, reason: 'MARJ_VE_HACIM_DOGRULANDI' } as const
}
