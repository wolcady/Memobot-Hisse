import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { DailyAnalysisView, MarketAnalysis } from '../../shared/daily-analysis.ts'
import type { MonitorReport } from '../../shared/monitor.ts'
import type { PortfolioInput } from '../../shared/portfolio.ts'
import { knownTradingStatus, comparisonExecution } from '../monitor/execution-v2.ts'
import { stockTickAligned, roundStockTick } from '../monitor/price-tick.ts'
import { parseBrokerMail, disclosureImpact } from '../mail/disclosures.ts'
import { startBrokerMail } from '../mail/runtime.ts'
import { startClosingReports } from '../report/runtime.ts'
import { startPortfolio } from '../portfolio/runtime.ts'
import { modelObservations } from '../statistics/observations.ts'
import { portfolioRisk } from '../portfolio/risk.ts'

const day = '2026-12-02'
const closeAt = day + 'T15:28:00.000Z'
const clock = Date.parse(day + 'T15:35:00Z')
const mail = { host: 'imap.gmail.com', port: 993, user: 'fixture@gmail.com', password: 'unused', folder: 'INBOX', senders: [] }
const fixture = (text: string, auth = true) => Buffer.from([
  'From: BorsaDirekt <borsadirekt@osmanlimenkul.com.tr>', 'Subject: Mail Alarm',
  ...(auth ? ['Authentication-Results: mx.google.com; dmarc=pass header.from=osmanlimenkul.com.tr'] : []),
  'Content-Type: text/plain; charset=utf-8', '', 'Sayın Örnek, GARAN için 02.12.2026 tarihinde haber yayınlandı.',
  'KAP: GARAN ' + text, 'ORJINAL LINK: HTTPS://WWW.KAP.ORG.TR/Bildirim/1705670',
].join('\r\n'))

test('Gmail KAP reader authenticates BorsaDirekt and stores interpretation with its original disclosure link', async () => {
  const event = await parseBrokerMail(fixture('PAYLARIN GERİ ALINMASINA İLİŞKİN BİLDİRİM · GÜNLÜK PAY GERİ ALIM İŞLEMLERİ'), clock - 1000, clock)
  assert.equal(event?.symbol, 'GARAN')
  assert.equal(event?.impact, 'OLUMLU')
  assert.equal(event?.url, 'https://www.kap.org.tr/tr/Bildirim/1705670')
  assert.equal(JSON.stringify(event).includes('Örnek'), false)
  assert.equal(await parseBrokerMail(fixture('TAHVİL İHRACI', false), clock - 1000, clock), null)
  assert.equal(await parseBrokerMail(fixture('TAHVİL İHRACI'), clock + 10, clock), null)
  assert.equal(disclosureImpact('Devre kesici uygulaması işlem sırası durdurulmuştur.').impact, 'NÖTR')
  assert.equal(disclosureImpact('Faaliyetin durdurulmasına karar verildi, konkordato başvurusu.').impact, 'OLUMSUZ')
  assert.equal(disclosureImpact('Mali tablo yayımlandı · finansal rapor').impact, 'BELİRSİZ')
  assert.equal(disclosureImpact('Tahvil ihracı tamamlandı').impact, 'NÖTR')
  assert.equal(disclosureImpact('Sözleşme imzalanmadı, teklif verildi.').impact, 'BELİRSİZ')
})

test('KAP source respects observation cutoff and deduplicates repeated mailbox UIDs and disclosure IDs', async t => {
  const event = await parseBrokerMail(fixture('KONKORDATO BAŞVURUSU'), clock - 100_000, clock)
  let polled = 0
  const reader = startBrokerMail(() => mail, { auto: false, file: ':memory:', clock: () => clock,
    async read(_config, known, _, _signal, accept) {
      polled++
      if (!known('uid/1')) accept('uid/1', event)
      if (!known('uid/2')) accept('uid/2', event)
    },
  })
  t.after(() => reader.stop())
  await reader.tick()
  await reader.tick()
  assert.equal(polled, 2)
  assert.equal(reader.events(day, new Date(clock - 1).toISOString()).length, 0)
  assert.equal(reader.events(day).length, 1)
})

test('manual portfolio persists consistent transactions and rejects excess and backdated sales', async t => {
  let time = clock
  const portfolio = startPortfolio({ file: ':memory:', clock: () => time,
    history: async symbol => ({ status:'READY', rows:[{ symbol, start:day, open:15, high:15, low:15, close:15, volume:1000 }] }),
    snapshot: () => undefined,
  })
  t.after(() => portfolio.stop())
  const basic: PortfolioInput = { id: randomUUID(), symbol:'GARAN', date:day, side:'BUY', price:10, quantity:10, fee:5, origin:'MEMOBOT' }
  const sell: PortfolioInput = { ...basic, side:'SELL', id:randomUUID(), price:14, fee:1, quantity:4 }
  portfolio.save(basic); portfolio.save(basic)
  time++
  portfolio.save(sell)
  assert.throws(() => portfolio.save({ ...sell, id:randomUUID(), quantity:7 }), /yeterli adet/)
  assert.throws(() => portfolio.save({ ...sell, date:'2026-12-01' }), /yeterli adet/)
  const view = await portfolio.view()
  assert.equal(view.trades.length, 2)
  assert.equal(view.holdings[0].quantity, 6)
  assert.equal(view.holdings[0].averageCost, 10.5)
  assert.equal(view.realized, 13)
  assert.equal(view.unrealized, 27)
  assert.ok(view.warnings.some(row => row.kind === 'CONCENTRATION'))
})

test('portfolio revalues open positions from each intraday mark and uses daily prices outside the session', async t => {
  const day = '2026-12-03'
  const prior = '2026-12-02'
  let now = Date.parse(day + 'T10:31:00+03:00')
  let livePrice = 108
  let stamp = day + 'T07:15:00.000Z'
  const requested: string[] = []
  const portfolio = startPortfolio({ file: ':memory:', clock: () => now, snapshot: () => undefined,
    intradayPrices: () => ({ expectedAt: stamp, marks: new Map([['THYAO', { close: livePrice, at: stamp }]]) }),
    history: async symbol => {
      requested.push(symbol)
      return { status: 'READY', rows: [prior, day].map((start, i) => ({
        symbol, start, open: 90, low: 90, high: 120, close: (symbol === 'THYAO' ? 100 : 50) + 10 * i, volume: 1,
      })) }
    },
  })
  t.after(() => portfolio.stop())
  for (const symbol of ['THYAO', 'GARAN']) {
    portfolio.save({ id: randomUUID(), date: prior, symbol, side: 'BUY', quantity: 2, price: 40, fee: 0, origin: 'MANUAL' })
  }
  assert.deepEqual(portfolio.openSymbols().sort(), ['GARAN', 'THYAO'])
  const first = await portfolio.view()
  assert.equal(first.intradayExpectedAt, stamp)
  assert.equal(first.holdings.find(row => row.symbol === 'THYAO')?.price, 108)
  assert.equal(first.holdings.find(row => row.symbol === 'GARAN')?.date, prior)
  assert.equal(first.knownValue, 316)
  assert.ok(first.warnings.some(row => row.kind === 'PRICE' && row.text.includes('GARAN')))
  livePrice = 112
  stamp = day + 'T07:30:00.000Z'
  now += 900_000
  assert.equal((await portfolio.view()).knownValue, 324)
  assert.equal(requested.length, 2)
  now = Date.parse(day + 'T18:30:00+03:00')
  const closing = await portfolio.view()
  assert.equal(closing.intradayExpectedAt, null)
  assert.equal(closing.holdings.find(row => row.symbol === 'THYAO')?.price, 110)
  assert.equal(closing.holdings.find(row => row.symbol === 'THYAO')?.priceAt, undefined)
})

test('portfolio beta, correlation and risk contribution preserve common date alignment', () => {
  const holdings = ['AAA', 'BBB'].map(symbol => ({ symbol, quantity:1, cost:100, averageCost:100,
    price:100,date:day,value:100,unrealized:0,weight:50,beta:null,riskContribution:null }))
  const dates = Array.from({ length: 61 }, (_, i) => String(i).padStart(2, '0'))
  const benchmark = new Map(dates.map((date,i) => [date,100 + i + 3*Math.sin(i)]))
  const prices = new Map(holdings.map(row => [row.symbol, new Map(benchmark)]))
  const data = portfolioRisk(holdings, dates, prices, benchmark)
  assert.equal(data.sample, 60)
  assert.ok(Math.abs(data.beta! - 1) < 1e-9)
  assert.ok(Math.abs(data.pairs[0].correlation - 1) < 1e-9)
  assert.ok(Math.abs(holdings[0].riskContribution! - 50) < 1e-9)
  prices.get('AAA')!.delete(dates[40])
  assert.equal(portfolioRisk(holdings,dates,prices,benchmark).volatility, null)
})

test('linked strategies calculate different real statistics and avoid unavailable Binance and VWAP inputs', () => {
  const series = Array.from({length:65}, (_, i) => ({
    close:100 + i + Math.sin(i),high:105 + i,low:98 + i,volume:10000 + i*120,
  }))
  const ema = modelObservations(series, 'S02', 'STRONG')
  assert.deepEqual([...new Set(ema.map(row => row.id))], ['SM05','SM06','SM18'])
  assert.equal(modelObservations(series, 'S08').length, 0)
  assert.equal(modelObservations(series, 'S06').length, 0)
  assert.ok(modelObservations(series.map(row => ({...row,session:day})), 'S06').some(row => row.id === 'SM02'))
  assert.ok(modelObservations(series, 'S18').some(row => row.id === 'SM14'))
  assert.equal(modelObservations(series.slice(-12), 'S02').length, 0)
})

test('closing report waits for market and then freezes and emails one JSON/Markdown pair', async t => {
  const report: MonitorReport = { id:'close',kind:'CLOSE', sessionDate:day,publishedAt:closeAt,dataAt:closeAt,
    coverage:{ total:575,technical:0,fundamentals:0,evaluated:0,missing:[] },
    activeCount:0,entries:[],exits:[],candidates:[],outcomes:[] }
  let ready = false
  let deliveries = 0
  const market: MarketAnalysis = { observedAt:closeAt,total:575,checked:575,rising:300,falling:250,flat:20,
    index:[],indexDay:1,indexWeek:2,sectors:[],ranking:{version:'bist-s19-shadow-1',eligible:0,rows:[]} }
  const view = (): DailyAnalysisView => ({ date:day,dates:[day],reports:[report],market:ready ? market : null,
    preopenComparison:null,status:ready ? 'PARTIAL' : 'COLLECTING' })
  const current = startClosingReports({ auto:false,file:':memory:',clock:() => clock,view,evaluations:()=>[],
    trades:()=>[],manual:()=>[],portfolio:async()=>null,mail:()=>mail,
    async send(config, files) {
      deliveries++
      assert.equal(config.user, mail.user)
      assert.ok(files.markdown.includes('BorsaDirekt KAP yön analizi'))
      assert.equal(JSON.parse(files.json).summary.marketCount, 570)
    },
  })
  t.after(() => current.stop())
  await current.tick()
  assert.equal(current.status(day).state, 'WAITING')
  ready = true
  await Promise.all([current.tick(),current.tick()])
  assert.equal(current.status(day).state, 'SENT')
  ready = false
  await current.tick()
  assert.equal(deliveries, 1)
  assert.equal(JSON.parse(current.get(day)!.json).summary.marketCount, 570)
})


test('BIST pay adımında fiyat bantlarının sınırları ve muhafazakâr dolum yönü doğrulanır', () => {
  for (const price of [0.01, 19.99, 20, 49.98, 50, 99.95, 100, 249.9, 250, 499.75, 500, 999.5, 1000, 2499, 2500, 2502.5]) {
    assert.equal(stockTickAligned(price), true, String(price))
  }
  for (const price of [0.001, 20.01, 49.99, 50.01, 100.01, 250.1, 500.1, 1000.5, 2501]) {
    assert.equal(stockTickAligned(price), false, String(price))
  }
  assert.equal(roundStockTick(49.999, 'UP'), 50)
  assert.equal(roundStockTick(249.99, 'DOWN'), 249.9)
  assert.equal(roundStockTick(250.01, 'UP'), 250.25)
})

test('a confirmed halt takes priority and only a later known reopening clears it', () => {
  const halt = disclosureImpact('Devre kesici uygulaması. Pay işlem sırası geçici olarak durdurulmuştur.')
  const resume = disclosureImpact('Pay işlem sırası yeniden açılmıştır.')
  const event = (receivedAt: string, observedAt: string) => ({
    id: receivedAt, receivedAt, observedAt, symbol: 'AAA', url: 'https://kap.org.tr/tr/Bildirim/1',
  })
  const events = [
    { ...event('2026-12-04T07:01:00Z', '2026-12-04T07:02:00Z'), ...halt },
    { ...event('2026-12-04T07:03:00Z', '2026-12-04T07:04:00Z'), ...resume },
  ]
  const before = knownTradingStatus(events, '2026-12-04T07:03:30Z')
  const after = knownTradingStatus(events, '2026-12-04T07:04:30Z')
  assert.equal(before, 'HALTED')
  assert.equal(comparisonExecution(undefined, undefined, before).reason, 'ISLEM_SIRASI_DURDURULDU')
  assert.equal(after, 'RESUMED')
  const unknown = disclosureImpact('Devre kesici uygulanabileceği duyurulmuştur.')
  assert.equal('tradingStatus' in unknown, false)
})
