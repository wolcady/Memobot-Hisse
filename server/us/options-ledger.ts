import type { DatabaseSync } from 'node:sqlite'
import { defaultUsOptionSettings } from '../../shared/us-market.ts'
import type {
  UsAsset, UsExchange, UsOptionDecision, UsOptionEventGate, UsOptionFeed, UsOptionRecommendation, UsOptionSettings, UsOptionView, UsRiskGuardObservation, UsScanReport, UsStockFeed,
} from '../../shared/us-market.ts'
import type { alpacaPaperClient } from './alpaca.ts'
import { auditOptionChain } from './option-chain.ts'
import { optionReferenceCache } from './option-reference-cache.ts'
import { evaluateOptionLiquidity,liquidityShortlist } from './option-liquidity.ts'
import { evaluateOptionScore,summarizeOptionScores } from './option-score.ts'
import { parseOptionExit } from './option-exit.ts'
import { optionRiskSchema,parseOptionRisk,riskDay,riskReturns,optionRiskSnapshot,evaluateOptionRisk } from './option-risk.ts'
import { observeUsOptions } from '../risk/observe.ts'
import type { GuardState } from '../risk/cycle.ts'
import { guardBlocksNewRisk } from '../../shared/risk-guard.ts'
import type { UsOptionRiskEvidence } from '../../shared/us-market.ts'
import { fetchMonitorSource,monitorOption,sessionQuote,snapshotQuote,type MonitorSource } from './option-monitor.ts'
import { optionLearningSchema,optionLearningView,optionLearningEvidence,recordLearningOutcome } from './option-learning.ts'
import { optionBacktestSchema,archiveOptionEntry,archiveOptionObservation,runOptionBacktest,parseOptionBacktest } from './option-backtest.ts'
import { optionPortfolioSchema,optionPortfolioView,makePortfolioEntry,reservePortfolioEntry,settlePortfolioExit } from './option-portfolio.ts'
import { atm30Sample, optionIvSchema, storeOptionIv, optionIvHistory, volatilityContext, evaluateOptionVolatility } from './option-volatility.ts'
import {
  observeOption, optionDay, optionQuoteAge, optionDirection, optionModel, optionWait, parseUsOptionSettings, selectOption, UsOptionInputError,
} from './options-strategy.ts'

export const usOptionSchema = [
  optionIvSchema,
  optionRiskSchema,
  optionPortfolioSchema,
  optionBacktestSchema,
  optionLearningSchema,
  'CREATE TABLE IF NOT EXISTS us_option_settings (id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS us_option_records (id TEXT PRIMARY KEY, watch_key TEXT NOT NULL, at TEXT NOT NULL, status TEXT NOT NULL, value TEXT NOT NULL)',
  "CREATE UNIQUE INDEX IF NOT EXISTS us_option_open_symbol ON us_option_records(watch_key) WHERE status = 'OPEN'",
  'CREATE INDEX IF NOT EXISTS us_option_records_status ON us_option_records(status, at)',
  "CREATE INDEX IF NOT EXISTS us_option_records_closed_at ON us_option_records(json_extract(value,'$.closedAt')) WHERE status!='OPEN'",
  "CREATE INDEX IF NOT EXISTS us_option_records_recent_closed ON us_option_records(at DESC,id DESC) WHERE status!='OPEN'",
].join('; ')

type Provider = ReturnType<typeof alpacaPaperClient>
type Row = UsScanReport['results'][number]
type Recommendation = UsOptionRecommendation
const maxOpen = 24
type Quote = { at: string; bid: number; ask: number }

export function startUsOptions(database: () => DatabaseSync, guard?: GuardState) {
  const calendarCache=optionReferenceCache<Awaited<ReturnType<Provider['calendar']>>>()
  function sessions(provider:Provider,exchange:UsExchange,day:string,from=day){
    return calendarCache(exchange+'/'+from+'/'+day,()=>provider.calendar(exchange,from,day))
  }
  function settings() {
    const row = database().prepare('SELECT value FROM us_option_settings WHERE id = 1').get()
    const saved=row?JSON.parse(String(row.value)) as UsOptionSettings:{...defaultUsOptionSettings}
    return {...saved,risk:parseOptionRisk(saved.risk),exit:parseOptionExit(saved.exit)}
  }
  function saveSettings(value: unknown) {
    const config = parseUsOptionSettings(value)
    database().prepare('INSERT INTO us_option_settings(id, value) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET value=excluded.value')
      .run(JSON.stringify(config))
  }
  function records() {
    return database().prepare("SELECT value FROM us_option_records WHERE status='OPEN' UNION ALL SELECT value FROM (SELECT value FROM us_option_records WHERE status!='OPEN' ORDER BY at DESC,id DESC LIMIT 60)").all()
      .map(row => JSON.parse(String(row.value)) as Recommendation)
  }
  function training() {
    return database().prepare("SELECT value FROM us_option_records WHERE status IN ('TARGET', 'STOP', 'INVALIDATED', 'TIME_EXIT', 'EXPIRY_EXIT') ORDER BY at DESC LIMIT 300").all()
      .map(row => JSON.parse(String(row.value)) as Recommendation)
  }
  let lastGuardObservation: UsRiskGuardObservation | null = null
  /**
   * Gozlem kaydini gorunume uygun sade bir sekle indirger; yazilip okunmayan kayit dogrulanamaz.
   * `enforced: true` (26.12.2026, V6-XPH-0041, sahip onayi "2 sonra 1 yapalim"): guard artik
   * cagiranda (asagida) gercek bir veto uretir, yalniz hukmunu kaydetmez.
   */
  function summarizeGuard(observation: ReturnType<typeof observeUsOptions>): UsRiskGuardObservation {
    const pool = observation.outcome?.result.pools[0]
    return {
      at: new Date().toISOString(), enforced: true,
      mode: observation.outcome?.modes.US_OPTIONS ?? null,
      skipped: observation.skipped ?? null,
      reasons: pool?.reasons ?? [],
      reconciliation: pool?.reconciliation ?? null,
      lossFraction: pool?.lossFraction ?? null,
    }
  }

  function riskRecords(now:number){
    const cutoff=new Date(now-2*86400000).toISOString()
    return database().prepare("SELECT value FROM us_option_records WHERE status='OPEN' OR (status!='OPEN' AND json_extract(value,'$.closedAt')>=?)").all(cutoff)
      .map(row=>JSON.parse(String(row.value)) as Recommendation)
  }
  function portfolio(now:number){return optionPortfolioView(database(),parseOptionRisk(settings().risk).referenceCapitalUsd,now)}
  function riskBook(now:number,rows=riskRecords(now),latch=false){
    const db=database(),day=riskDay(now),locked=!!db.prepare('SELECT 1 FROM us_option_risk_locks WHERE day=?').get(day)
    const limits=parseOptionRisk(settings().risk)
    const capital=db.prepare('SELECT initial_cents FROM us_option_portfolio WHERE id=1').get()
    if(capital)limits.referenceCapitalUsd=Math.min(limits.referenceCapitalUsd,Number(capital.initial_cents)/100)
    const book=optionRiskSnapshot(rows,limits,now,locked)
    if(latch&&book.dailyLocked&&!locked)db.prepare('INSERT OR IGNORE INTO us_option_risk_locks(day,at) VALUES (?,?)').run(day,new Date(now).toISOString())
    return book
  }
  function view(error: string | null): UsOptionView {
    return { settings: settings(), risk:riskBook(Date.now()), portfolio:portfolio(Date.now()), learning:optionLearningView(database(),Date.now()), records: records(), model: optionModel(training(), new Date().toISOString()).model, riskGuard: lastGuardObservation, error }
  }
  const decode = (row: { value?: unknown } | undefined) => row ? JSON.parse(String(row.value)) as Recommendation : undefined
  function current(key: string) {
    return decode(database().prepare("SELECT value FROM us_option_records WHERE watch_key = ? AND status = 'OPEN'").get(key))
  }
  function hasOpen() {
    return Boolean(database().prepare("SELECT 1 FROM us_option_records WHERE status = 'OPEN' LIMIT 1").get())
  }

  async function recommend(provider: Provider, asset: UsAsset, row: Row | undefined, scan: UsScanReport | undefined,
    feed: unknown, expiration: unknown, stillAllowed: () => boolean = () => true, eventGate?: UsOptionEventGate): Promise<UsOptionDecision> {
    if (!stillAllowed()) return optionWait('Otomatik tarama artık geçerli değil.')
    const currentSettings = settings()
    if (feed !== undefined && feed !== 'indicative' && feed !== 'opra') throw new UsOptionInputError('Geçerli opsiyon fiyat akışı seç.')
    const config = { ...currentSettings, feed: feed ?? currentSettings.feed }
    const key = asset.symbol + '/' + config.feed
    const existing = current(key)
    if (existing) return { action: existing.contract.side, reason: 'Mevcut sanal takip sürüyor.', recommendation: existing }
    const now = Date.now()
    const earlyPortfolio=portfolio(now)
    if(earlyPortfolio.state==='INTEGRITY_ERROR'||earlyPortfolio.cashUsd===null||earlyPortfolio.cashUsd<=0)return optionWait('Sanal portföy nakdi veya muhasebesi doğrulanamadı.')
    const early=riskBook(now,undefined,true)
    if(early.reasons.length)return optionWait('Opsiyon risk kapısı: '+early.reasons.join(', '))
    const { choice, reason } = optionDirection(row, scan, now)
    if (!choice || !row || !scan) return optionWait(reason ?? 'Uygun teknik sinyal bulunamadı.')
    const day = optionDay(now)
    if(config.minDays<=parseOptionExit(config.exit).exitBeforeExpiryDays)return optionWait('Giriş vadesi, vade öncesi çıkış sınırından büyük olmalı.')
    const from = optionDay(now, config.minDays)
    const through = optionDay(now, config.maxDays)
    if (expiration !== undefined && (typeof expiration !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(expiration) ||
      !Number.isFinite(Date.parse(expiration)) || new Date(Date.parse(expiration)).toISOString().slice(0, 10) !== expiration ||
      expiration < from || expiration > through)) return optionWait('Seçilen vade öneri profilindeki aralığın dışında.')
    const days = await sessions(provider, asset.exchange, day)
    const session = days.find(value => value.date === day)
    if (!session || now < Date.parse(session.core_start) || now >= Date.parse(session.core_end)) {
      return optionWait('Yeni öneri için açık normal seans gerekli.')
    }
    // Apply the same direction and strike bounds even to a manually chosen expiry.
    const low=choice.price*0.83,high=choice.price*1.17
    const start=typeof expiration==='string'?expiration:from,end=typeof expiration==='string'?expiration:through
    const chain=await provider.optionWindow(asset.symbol,choice.side,config.feed,low,high,start,end)
    if (!stillAllowed()) return optionWait('Otomatik tarama artık geçerli değil.')
    const auditAt=(now:number)=>auditOptionChain({underlying:asset.symbol,side:choice.side,feed:config.feed,from:start,through:end,low,high,
      contracts:chain.contracts,fetchEvidence:chain.fetchEvidence,truncated:chain.truncated,settings:config,signalAt:row.barEnd!,now,underlyingPrice:choice.price})
    const initial=auditAt(Date.now())
    if(!initial.audit.fetch.complete)return {...optionWait('Opsiyon zinciri eksik veya veri bütünlüğü doğrulanamadı.'),chainAudit:initial.audit}
    const sample=atm30Sample({symbol:asset.symbol,side:choice.side,feed:config.feed,stockFeed:scan.settings.feed,spot:choice.price,now:Date.now(),signalAt:row.barEnd!,contracts:chain.contracts})
    if(sample)storeOptionIv(database(),sample)
    const ivHistory=sample?optionIvHistory(database(),sample):[]
    initial.audit.volatilityContext=volatilityContext(sample,ivHistory,null,Date.now())
    if(!initial.contracts.length)return {...optionWait('Vade, yön, kullanım fiyatı, Greeks, kotasyon ve spread kapılarından geçen sözleşme yok.'),chainAudit:initial.audit}
    const shortlist=liquidityShortlist(initial.contracts,choice.price,Date.now())
    const liquidity={shortlisted:shortlist.length,passed:0,rejected:{} as Record<string,number>,volumeDay:null as string|null,sourceError:null as string|null}
    const previousDay=await sessions(provider,asset.exchange,day,optionDay(now,-10)).then(rows=>rows.filter(s=>s.date<day&&Date.parse(s.core_end)<now).sort((a,b)=>b.date.localeCompare(a.date))[0]?.date).catch(()=>undefined)
    if(!previousDay){liquidity.sourceError='Önceki tamamlanmış seans doğrulanamadı.';initial.audit.liquidity=liquidity;return {...optionWait(liquidity.sourceError),chainAudit:initial.audit}}
    liquidity.volumeDay=previousDay
    const [annual,metadata,volumes]=await Promise.all([
      provider.history(asset.symbol,asset.exchange,scan.settings.feed,Date.now()).catch(()=>null),
      provider.optionMetadata(asset.symbol,choice.side,start,end,low,high).catch(()=>null),
      provider.optionPreviousVolume(shortlist.map(c=>c.symbol),previousDay).catch(()=>null),
    ])
    const created=Date.now()
    const final=auditAt(created)
    const currentSample=atm30Sample({symbol:asset.symbol,side:choice.side,feed:config.feed,stockFeed:scan.settings.feed,spot:choice.price,now:created,signalAt:row.barEnd!,contracts:chain.contracts})
    const volatility=volatilityContext(currentSample,ivHistory,annual?.symbol===asset.symbol&&annual.feed===scan.settings.feed?annual:null,created)
    final.audit.volatilityContext=volatility
    final.audit.liquidity=liquidity
    if(!metadata||!volumes){liquidity.sourceError='Open Interest, teslimat veya geçmiş hacim kaynağı doğrulanamadı.';return {...optionWait(liquidity.sourceError),chainAudit:final.audit}}
    const shortlisted=new Set(shortlist.map(c=>c.symbol))
    const liquidityProfiles=new Map(final.contracts.filter(c=>shortlisted.has(c.symbol)).flatMap(contract=>{
      const result=evaluateOptionLiquidity({contract,metadata:metadata.get(contract.symbol),volume:volumes.get(contract.symbol),previousDay,underlying:asset.symbol,spot:choice.price,feed:config.feed,settings:config,now:created})
      if(!result.evidence){liquidity.rejected[result.reason]=(liquidity.rejected[result.reason]??0)+1;return []}
      return [[contract.symbol,result.evidence] as const]
    }))
    liquidity.passed=liquidityProfiles.size
    if(!liquidity.passed)return {...optionWait('Standart sözleşme, Open Interest, hacim ve kotasyon miktarı kapılarından geçen aday yok.'),chainAudit:final.audit}
    const volatilityProfiles=new Map(final.contracts.flatMap(contract=>{const profile=evaluateOptionVolatility(contract,volatility);return profile?[[contract.symbol,profile] as const]:[]}))
    if(created>=Date.parse(session.core_end)||!optionDirection(row,scan,created).choice||!stillAllowed())
      return {...optionWait('Öneri hazırlanırken seans, dayanak veya olay riski geçerliliği değişti.'),chainAudit:final.audit}
    const scoreProfiles=new Map(final.contracts.filter(c=>liquidityProfiles.has(c.symbol)).map(contract=>[contract.symbol,evaluateOptionScore({
      symbol:asset.symbol,contract,direction:choice.evidence,event:eventGate,market:scan.optionMarket,greeks:final.greekProfiles.get(contract.symbol),
      volatility:volatilityProfiles.get(contract.symbol),liquidity:liquidityProfiles.get(contract.symbol),chainComplete:final.audit.fetch.complete,settings:config,now:created
    })] as const))
    final.audit.scoreSummary=summarizeOptionScores(scoreProfiles)
    if(!final.audit.scoreSummary.qualified)return {...optionWait('Nihai 70/100 karar eşiğini ve güvenlik kapılarını geçen sözleşme yok.'),chainAudit:final.audit}
    // Admission and reservation are synchronous in one write transaction. Concurrent
    // manual/automatic requests cannot size against the same unreserved exposure.
    const db=database()
    db.exec('BEGIN IMMEDIATE')
    try {
      const admittedAt=Date.now()
      const finish=(decision:UsOptionDecision)=>{db.exec('COMMIT');return decision}
      if(!stillAllowed()||admittedAt>=Date.parse(session.core_end)||!optionDirection(row,scan,admittedAt).choice||
        JSON.stringify(settings())!==JSON.stringify(currentSettings))return finish({...optionWait('Risk kabulü sırasında ayar, seans veya tarama değişti.'),chainAudit:final.audit})
      const account=portfolio(admittedAt)
      if(account.state==='INTEGRITY_ERROR'||account.cashUsd===null||account.cashUsd<=0)return finish({...optionWait('Sanal portföy nakdi veya muhasebesi doğrulanamadı.'),chainAudit:final.audit})
      const rows=riskRecords(admittedAt),book=riskBook(admittedAt,rows,true)
      const returns=riskReturns(annual?.symbol===asset.symbol&&annual.feed===scan.settings.feed?annual:null,admittedAt)
      const riskProfiles=new Map<string,UsOptionRiskEvidence>()
      const riskSummary={evaluated:0,passed:0,rejected:{} as Record<string,number>,bestQuantity:null as number|null}
      for(const contract of final.contracts){
        if(scoreProfiles.get(contract.symbol)?.status!=='QUALIFIED')continue
        const l=liquidityProfiles.get(contract.symbol)
        if(!l||contract.ask===null)continue
        riskSummary.evaluated++
        const stop=Number((contract.ask*(1-config.stopPercent/100)).toFixed(4))
        const result=evaluateOptionRisk({symbol:asset.symbol,contract,liquidity:l,stop,stockFeed:scan.settings.feed,returns,records:rows,book,now:admittedAt,availableCashUsd:account.cashUsd})
        if(result.evidence)riskProfiles.set(contract.symbol,result.evidence)
        else riskSummary.rejected[result.reason]=(riskSummary.rejected[result.reason]??0)+1
      }
      riskSummary.passed=riskProfiles.size
      final.audit.riskSummary=riskSummary
      // V6-RSK-006 guard entegrasyonu: artik gozlem modunda degil, zorlar (sahip karari 26.12.2026,
      // "2 sonra 1 yapalim" onayi; V6-XPH-0041). Yetkili kapi hala yukaridaki evaluateOptionRisk'tir
      // (sozlesme/limit reddi orada olur); guard bunun ustune ikinci, bagimsiz bir YENI POZISYON
      // kapisidir. Mevcut acik pozisyonlari/cikislari etkilemez, yalniz yeni oneriyi durdurur.
      // Fail-closed: guard yapilandirilmamissa davranis degismez; yapilandirilmis ama hukum
      // alinamiyorsa (outcome null/skipped) veya degerlendirme patlarsa sonuc da bloktur.
      let blockedByGuard=false
      if(guard){
        try{
          const open=rows.filter(r=>r.status==='OPEN'&&r.portfolioEntry)
            .map(r=>({symbol:r.contract.symbol,quantity:r.portfolioEntry!.quantity}))
          const snapshot=await provider.optionPositions().catch(()=>null)
          const observation=observeUsOptions(guard,{
            now:admittedAt,tradingDay:riskDay(admittedAt),view:account,positions:open,
            openOrderIds:open.map(o=>o.symbol),broker:snapshot,
            sessionOpenMs:Date.parse(session.core_start),openWindowMs:15*60_000,
          })
          lastGuardObservation=summarizeGuard(observation)
          blockedByGuard=guardBlocksNewRisk(observation.outcome?.modes.US_OPTIONS??null)
        }catch{
          lastGuardObservation={at:new Date().toISOString(),enforced:true,mode:null,skipped:'OBSERVATION_ERROR',reasons:[],reconciliation:null,lossFraction:null}
          blockedByGuard=true
        }
      }
      if(blockedByGuard){
        const guardDetail=lastGuardObservation?.skipped??((lastGuardObservation?.reasons??[]).join(', ')||'neden yok')
        return finish({...optionWait('Risk guard yeni pozisyonu durdurdu: '+(lastGuardObservation?.mode??'bilinmiyor')+' ('+guardDetail+').'),chainAudit:final.audit})
      }
      let recommendation=selectOption(final.contracts.filter(c=>riskProfiles.has(c.symbol)),row,choice,scan,config,training(),admittedAt,final.greekProfiles,volatilityProfiles,liquidityProfiles,scoreProfiles)
      if(!recommendation)return finish({...optionWait('Risk bütçesinden geçen sözleşme yok: '+Object.keys(riskSummary.rejected).join(', ')),chainAudit:final.audit})
      const riskEvidence=riskProfiles.get(recommendation.contract.symbol)!
      riskSummary.bestQuantity=riskEvidence.quantity
      recommendation={...recommendation,riskEvidence,chainAudit:final.audit,high52:annual?.high52??null,low52:annual?.low52??null,
        directionEvidence:recommendation.directionEvidence&&eventGate?{...recommendation.directionEvidence,eventGate}:recommendation.directionEvidence}
      if(!stillAllowed())return finish({...optionWait('Otomatik tarama artık geçerli değil.'),chainAudit:final.audit})
      recommendation={...recommendation,portfolioEntry:makePortfolioEntry(recommendation)}
      recommendation={...recommendation,learningEvidence:optionLearningEvidence(db,recommendation,admittedAt)}
      const inserted=db.prepare(
        "INSERT OR IGNORE INTO us_option_records(id, watch_key, at, status, value) SELECT ?, ?, ?, 'OPEN', ? "+
        "WHERE (SELECT count(*) FROM us_option_records WHERE status = 'OPEN') < ?",
      ).run(recommendation.id,key,recommendation.at,JSON.stringify(recommendation),Math.min(maxOpen,book.limits.maxPositions))
      if(!inserted.changes){
        const found=current(key)??decode(db.prepare('SELECT value FROM us_option_records WHERE id = ?').get(recommendation.id))
        return finish(found?{action:found.contract.side,reason:'Aynı dayanak sinyali daha önce kaydedildi.',recommendation:found}:optionWait('Sanal takip kapasitesi dolu.'))
      }
      reservePortfolioEntry(db,recommendation,account.initialCapitalUsd,admittedAt,account.cashUsd)
      archiveOptionEntry(db,recommendation)
      return finish({action:recommendation.contract.side,reason:recommendation.reason,recommendation,chainAudit:final.audit})
    }catch(error){db.exec('ROLLBACK');throw error}
  }

  async function follow(provider: Provider | undefined, notify: (record: Recommendation, previous?:Recommendation) => void, now = Date.now()) {
    const open = database().prepare("SELECT value FROM us_option_records WHERE status = 'OPEN' ORDER BY at LIMIT ?").all(maxOpen)
      .map(row => JSON.parse(String(row.value)) as Recommendation)
    const day = optionDay(now)
    const valid = open.filter(record => record.contract.expiration >= day)
    const days = await Promise.allSettled([...new Set(valid.map(record => record.exchange))].map(async exchange =>
      [exchange, provider ? await sessions(provider, exchange, day) : []] as const))
    const active = new Map(days.flatMap(result => {
      if (result.status !== 'fulfilled') return []
      const [exchange, rows] = result.value
      const session = rows.find(value => value.date === day && Date.parse(value.core_start) <= now && now <= Date.parse(value.core_end))
      return session ? [[exchange, session] as const] : []
    }))
    const groups = new Map<UsOptionFeed, Recommendation[]>()
    const underlyings = new Map<UsStockFeed, Set<string>>()
    for (const record of valid) {
      if (!active.has(record.exchange)) continue
      groups.set(record.optionFeed, [...(groups.get(record.optionFeed) ?? []), record])
      const names = underlyings.get(record.stockFeed) ?? new Set<string>()
      names.add(record.symbol)
      underlyings.set(record.stockFeed, names)
    }
    const [sources, stockSources] = provider ? await Promise.all([
      Promise.allSettled([...groups].map(async ([feed, rows]) =>
        [feed, await fetchMonitorSource(provider,[...new Set(rows.map(row => row.contract.symbol))],feed)] as const)),
      Promise.allSettled([...underlyings].map(async ([feed, symbols]) => [feed, await provider.quotes([...symbols], feed)] as const)),
    ]) : [[], []]
    const monitored = new Map<UsOptionFeed,MonitorSource>(sources.flatMap(result => result.status === 'fulfilled' ? [result.value] : []))
    const stocks = new Map<UsStockFeed, ReadonlyMap<string, Quote>>(stockSources.flatMap(result => result.status === 'fulfilled' ? [result.value] : []))
    const update = database().prepare("UPDATE us_option_records SET value = ?, status = ? WHERE id = ? AND status = 'OPEN' AND value = ?")
    for (const previous of open) {
      const source=monitored.get(previous.optionFeed),session=active.get(previous.exchange),checkedAt=Date.now()
      const snapshot=source?.snapshots.get(previous.contract.symbol),fallback=source?.fallback.get(previous.contract.symbol)
      const sq=sessionQuote(snapshotQuote(snapshot),session,checkedAt,optionQuoteAge(previous.optionFeed))
      const fq=sessionQuote(fallback,session,checkedAt,optionQuoteAge(previous.optionFeed))
      const quote=sq&&(!fq||Date.parse(sq.at)>=Date.parse(fq.at))?sq:fq
      const stock= sessionQuote(stocks.get(previous.stockFeed)?.get(previous.symbol),session,checkedAt,120000,false)
      const observed=observeOption(previous,quote,checkedAt,stock)
      if(observed===previous&&!session&&previous.monitoring?.state==='SESSION_CLOSED')continue
      const monitoring=monitorOption(observed,{session,snapshot,fallback,stock,now:checkedAt,closed:observed.status!=='OPEN'})
      const latest={...observed,monitoring}
      const db=database()
      db.exec('BEGIN IMMEDIATE')
      let changed=false
      try{
        changed=!!update.run(JSON.stringify(latest),latest.status,previous.id,JSON.stringify(previous)).changes
        if(changed){
          archiveOptionObservation(db,previous.id,{now:checkedAt,quote:quote??null,stock:stock??null})
          if(latest.status!=='OPEN'){
            settlePortfolioExit(db,latest)
            recordLearningOutcome(db,latest,checkedAt)
          }
        }
        db.exec('COMMIT')
      }catch(error){db.exec('ROLLBACK');throw error}
      if(changed)notify(latest,previous)
    }
    riskBook(Date.now(),undefined,true)
    const failure = [...days, ...sources, ...stockSources].find(result => result.status === 'rejected')
    if (failure?.status === 'rejected') throw failure.reason
    if([...monitored.values()].some(source=>source.degraded))throw Error('Opsiyon snapshot kapsamı eksik; mümkün olan fiyat takibi yedek akışla sürdürüldü.')
  }
  function backtest(input:unknown){
    let config:ReturnType<typeof parseOptionBacktest>
    try{config=parseOptionBacktest(input)}catch(error){throw new UsOptionInputError(error instanceof Error?error.message:'Backtest ayarı geçersiz.')}
    return runOptionBacktest(database(),config,Date.now())
  }
  return { settings, saveSettings, view, recommend, follow, hasOpen, backtest,
    /** Kontrol Merkezi icin ucuz yerel okuma; ag cagrisi yapmaz. */
    portfolioSnapshot: () => { try { return portfolio(Date.now()) } catch { return null } } }
}
