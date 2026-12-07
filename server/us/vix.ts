export const vixSource = 'https://cdn.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv'
export interface VixClose { day: string; close: number; changePercent: number | null; observedAt: string }
export function parseVixClose(csv: string, through: string, observedAt: string): VixClose | null {
  const rows = new Map<string,number>()
  for (const line of csv.split(/\r?\n/)) {
    const [date,,,,value] = line.trim().split(',')
    const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(date ?? '')
    if (!match) continue
    const day = match[3]+'-'+match[1]+'-'+match[2]
    const close = Number(value)
    if (day <= through && Number.isFinite(close) && close > 0) rows.set(day,close)
  }
  const sorted = [...rows].sort(([a],[b])=>a.localeCompare(b))
  const latest = sorted.at(-1), previous = sorted.at(-2)
  return latest ? {day:latest[0],close:latest[1],changePercent:previous?(latest[1]/previous[1]-1)*100:null,observedAt} : null
}
export async function fetchVixClose(through: string): Promise<VixClose | null> {
  const response = await fetch(vixSource,{signal:AbortSignal.timeout(12000),headers:{Accept:'text/csv'}})
  if (!response.ok) throw new Error('Cboe VIX HTTP '+response.status)
  const csv = await response.text()
  if (csv.length > 2000000 || !/^\s*DATE,OPEN,HIGH,LOW,CLOSE/i.test(csv)) throw new Error('Cboe VIX CSV biçimi geçersiz')
  return parseVixClose(csv,through,new Date().toISOString())
}
