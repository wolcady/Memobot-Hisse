// Borsa İstanbul, Pay Piyasası / Piyasa İşleyişi — paylar için fiyat adımları.
const stockBands = [
  [20_000, 10], [50_000, 20], [100_000, 50], [250_000, 100],
  [500_000, 250], [1_000_000, 500], [2_500_000, 1_000], [Infinity, 2_500],
] as const

function step(milliLira: number) {
  return stockBands.find(([limit]) => milliLira < limit)![1]
}

export function stockTickAligned(value: number) {
  const scaled = value * 1000
  const units = Math.round(scaled)
  return Number.isSafeInteger(units) && units >= 10 && Math.abs(scaled - units) < 1e-6 && units % step(units) === 0
}

export function roundStockTick(value: number, direction: 'UP' | 'DOWN') {
  if (!Number.isFinite(value) || value < 0.01 || !Number.isSafeInteger(Math.round(value * 1000))) return null
  const scaled = value * 1000
  const tick = step(scaled)
  return (direction === 'UP' ? Math.ceil(scaled / tick - 1e-9) : Math.floor(scaled / tick + 1e-9)) * tick / 1000
}
