// UDA-001: isolated IEX-only metadata probe. No runtime import, persistence or order API.
export type ProbeCredentials = { key: string; secret: string }
const symbols = ['AAPL', 'MSFT', 'SPY']
export const windows = [
  ...['1Min', '5Min', '15Min', '30Min', '1Hour'].map(timeframe => ({
    timeframe, start: '2026-12-18T14:30:00Z', end: '2026-12-18T21:00:00Z', symbols,
  })),
  { timeframe: '1Day', start: '2026-12-18T00:00:00Z', end: '2026-12-19T00:00:00Z', symbols },
  { timeframe: '1Week', start: '2026-11-02T00:00:00Z', end: '2026-12-14T00:00:00Z', symbols },
  { timeframe: '1Month', start: '2026-09-01T00:00:00Z', end: '2026-12-01T00:00:00Z', symbols },
  { timeframe: '1Day', start: '2016-01-04T00:00:00Z', end: '2016-01-09T00:00:00Z', symbols: ['AAPL'] },
] as const
function numericHeader(headers: Headers, name: string) {
  const value = headers.get(name)
  return value !== null && /^\d{1,16}$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null
}
type ProbeWindow = {timeframe: string; start: string; end: string; symbols: readonly string[]}
function summarize(value: unknown, window: ProbeWindow) {
  if (!value || typeof value !== 'object') return null
  const body = value as {bars?: unknown; next_page_token?: unknown}
  if (!body.bars || typeof body.bars !== 'object' || Array.isArray(body.bars)) return null
  if (body.next_page_token !== null && body.next_page_token !== undefined && typeof body.next_page_token !== 'string') return null
  const bars = body.bars as Record<string, unknown>
  if (Object.keys(bars).some(symbol => !(window.symbols as readonly string[]).includes(symbol))) return null
  const result = []
  for (const symbol of window.symbols) {
    const rows = bars[symbol] ?? []
    if (!Array.isArray(rows)) return null
    const times = new Set<number>()
    for (const row of rows) {
      if (!row || typeof row.t !== 'string') return null
      const at = Date.parse(row.t)
      if (!Number.isFinite(at) || at < Date.parse(window.start) || at > Date.parse(window.end) || times.has(at)) return null
      if (![row.o,row.h,row.l,row.c,row.v].every(Number.isFinite) || row.l <= 0 || row.h < Math.max(row.o,row.c) || row.l > Math.min(row.o,row.c) || row.v < 0) return null
      times.add(at)
    }
    const sorted = [...times].sort((a,b) => a-b)
    result.push({symbol, count: sorted.length, firstUtc: sorted.length ? new Date(sorted[0]).toISOString() : null, lastUtc: sorted.length ? new Date(sorted[sorted.length-1]).toISOString() : null})
  }
  return {symbols: result, hasMore: Boolean(body.next_page_token), allPresent: result.every(row => row.count > 0)}
}
async function probeWindows(access: ProbeCredentials, authorized: boolean, request: typeof fetch, now: number, selected: readonly ProbeWindow[]) {
  if (!authorized || !access.key || !access.secret) return { outcome: 'NOT_AUTHORIZED_OR_MISSING', results: [] }
  if (selected.some(w => Date.parse(w.end) > now - 20*60_000)) return {outcome: 'WINDOW_NOT_CLOSED', results: []}
  const results = []
  for (const window of selected) {
    const url = new URL('https://data.alpaca.markets/v2/stocks/bars')
    url.search = new URLSearchParams({symbols: window.symbols.join(','), timeframe: window.timeframe, start: window.start, end: window.end, feed:'iex', adjustment:'raw', limit:'10000'}).toString()
    const started = performance.now()
    try {
      const response = await request(url, {method:'GET', redirect:'error', signal:AbortSignal.timeout(12_000), headers:{'APCA-API-KEY-ID':access.key,'APCA-API-SECRET-KEY':access.secret,Accept:'application/json'}})
      const metadata = {timeframe:window.timeframe, start:window.start, end:window.end, status:response.status, rateLimit:numericHeader(response.headers,'x-ratelimit-limit'), rateRemaining:numericHeader(response.headers,'x-ratelimit-remaining')}
      if (!response.ok) {
        results.push({...metadata,elapsedMs:Math.round(performance.now()-started)})
        return {outcome:'HTTP_ERROR_STOP', results}
      }
      const summary = summarize(await response.json(), window)
      results.push({...metadata,elapsedMs:Math.round(performance.now()-started),summary})
      if (!summary) return {outcome:'INVALID_RESPONSE_STOP',results}
    } catch {
      return {outcome:'REQUEST_FAILED_STOP',results}
    }
  }
  return {outcome:'PROBE_COMPLETE_NOT_ENTITLEMENT_PROOF',results}
}

// Separate optional historical test; do not repeat the original eight per-period checks.
export function probeIex(access: ProbeCredentials, authorized: boolean, request: typeof fetch = fetch, now = Date.now()) {
  return probeWindows(access,authorized,request,now,windows)
}
export async function probeIexHistory(access: ProbeCredentials, authorized: boolean, request: typeof fetch = fetch, now = Date.now()) {
  const daily = await probeWindows(access,authorized,request,now,[
    {timeframe:'1Day',start:'2016-01-01T00:00:00Z',end:'2026-12-19T00:00:00Z',symbols:['AAPL']},
  ])
  if (daily.outcome !== 'PROBE_COMPLETE_NOT_ENTITLEMENT_PROOF') return daily
  const entry = daily.results[0]
  const summary = entry && 'summary' in entry ? entry.summary : null
  const first = summary?.symbols[0]?.firstUtc
  if (summary?.hasMore || !first) return {outcome:'HISTORY_BOUNDARY_UNRESOLVED',results:daily.results}
  const start = first.slice(0,10)+'T00:00:00Z'
  const end = new Date(Date.parse(start)+86_400_000).toISOString()
  const minute = await probeWindows(access,authorized,request,now,[{timeframe:'1Min',start,end,symbols:['AAPL']}])
  return {outcome:minute.outcome,results:[...daily.results,...minute.results]}
}
