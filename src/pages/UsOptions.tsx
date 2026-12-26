import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { usOptionStrategyIds, usOptionStrategyLabels, defaultUsOptionRiskSettings, defaultUsOptionExitSettings } from '../../shared/us-market'
import type { UsOptionBacktestReport, UsOptionBacktestSettings, UsOptionChain, UsOptionDecision, UsOptionFeed, UsOptionRecommendation, UsOptionSettings, UsOptionView } from '../../shared/us-market'
import { CandleChart } from '../components/Charts'
import { Badge, Field, PageHeader, PanelHeading } from '../components/ui'
import { usMarketRequest } from '../data/us-market'
import { optionDashboardTabs,emptyOptionFilter,filterOptionRecords,optionDashboardControl,optionDashboardSummary,type OptionDashboardTab,type OptionRecordFilter } from '../../shared/option-dashboard'
import './UsOptions.css'

const time = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', dateStyle: 'short', timeStyle: 'medium' })
const currency = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'USD' })
const decimal = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 3 })
const greekDecimal=new Intl.NumberFormat('tr-TR',{maximumFractionDigits:6})
const money = (value: number | null) => value === null ? '—' : currency.format(value)
const short = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const optionsLabels: Record<UsOptionRecommendation['status'], string> = {
  OPEN: 'Sanal açık', TARGET: 'Kâr al', STOP: 'Zarar kes', INVALIDATED: 'Dayanak bozuldu', TIME_EXIT:'Süre çıkışı', EXPIRY_EXIT:'Vade öncesi çıkış', EXPIRED_UNMEASURED: 'Vade doldu · ölçüm yok',
}
const numericSettings = [
  ['minDays', 'Asgari vade (gün)', 3, 60], ['maxDays', 'Azami vade (gün)', 3, 90],
  ['maxSpreadPercent', 'Azami spread (%)', 1, 30], ['stopPercent', 'Prim zarar kes (%)', 5, 80], ['targetPercent', 'Prim kâr al (%)', 10, 200],
] as const
const riskFields=[
 ['referenceCapitalUsd','Referans sermaye (USD)',1000,10000000],
 ['maxPositionPremiumPercent','Tek pozisyon azami prim (%)',1,10],
 ['maxTotalPremiumPercent','Toplam azami prim (%)',1,50],
 ['maxDailyLossPercent','Günlük risk kaybı sınırı (%)',1,20],
 ['maxCorrelatedPremiumPercent','Korelasyonlu prim sınırı (%)',1,25],
 ['maxDirectionalPremiumPercent','Tek yön prim sınırı (%)',1,30],
 ['maxPositions','Azami açık pozisyon',1,24],
 ['maxContracts','Pozisyon başına azami sözleşme',1,100],
] as const
const exitFields=[
 ['breakEvenTriggerPercent','Break-even tetik (%)',5,150],
 ['trailingTriggerPercent','Trailing tetik (%)',5,200],
 ['trailingDistancePercent','Zirveden takip mesafesi (%)',5,50],
 ['maxHoldDays','Azami tutma süresi (takvim günü)',1,60],
 ['exitBeforeExpiryDays','Vade öncesi çıkış (takvim günü)',1,14],
] as const
const pageSize = 40

export function UsOptions() {
  const [params] = useSearchParams()
  const [symbol, setSymbol] = useState(params.get('sembol') ?? '')
  const [expiration, setExpiration] = useState('')
  const [feed, setFeed] = useState<UsOptionFeed>('indicative')
  const [side, setSide] = useState<'ALL' | 'CALL' | 'PUT'>('ALL')
  const [page, setPage] = useState(0)
  const [chain, setChain] = useState<UsOptionChain>()
  const [view, setView] = useState<UsOptionView>()
  const [settings, setSettings] = useState<UsOptionSettings>()
  const [decision, setDecision] = useState<UsOptionDecision>()
  const [selected, setSelected] = useState<string>()
  const [backtest,setBacktest]=useState<UsOptionBacktestReport>()
  const [backtestSettings,setBacktestSettings]=useState<UsOptionBacktestSettings>({lookbackDays:90,feed:'opra',feePerContractUsd:0.65,slippageBps:10})
  const [tab,setTab]=useState<OptionDashboardTab>('overview')
  const [filters,setFilters]=useState<OptionRecordFilter>(emptyOptionFilter)
  const [connected,setConnected]=useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const rows = chain?.contracts.filter(contract => side === 'ALL' || contract.side === side) ?? []
  const tracking = Boolean(view?.records.some(item => item.status === 'OPEN'))
  const selectedRecord = view?.records.find(item => item.id === selected)
  const archivedDecision = decision?.recommendation?.id ? view?.records.find(item => item.id === decision.recommendation?.id) : undefined
  const recommendation = selectedRecord ?? archivedDecision ?? decision?.recommendation
  const directional = view?.records.filter(item => item.directionCorrect !== null) ?? []
  const canControl=optionDashboardControl(view,connected)
  const summary=optionDashboardSummary(view)
  const archive=filterOptionRecords(view?.records??[],filters)
  const openCard=(id:string)=>{setSelected(id);setTab('positions')}

  useEffect(() => {
    let active = true
    void usMarketRequest<UsOptionView>(undefined, undefined, 'options').then(item => {
      if (active) { setView(item); setSettings(item.settings); setFeed(item.settings.feed);setConnected(true) }
    }).catch((error: Error) => { if (active) setMessage(error.message) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      if(document.hidden){if(active)timer=setTimeout(()=>void poll(),30_000);return}
      try {
        const result = await usMarketRequest<UsOptionView>(undefined, undefined, 'options')
        if (active) {setView(result);setConnected(true);setSettings(old=>old??result.settings)}
      } catch { if(active)setConnected(false) }
      if (active) timer = setTimeout(() => void poll(), 30_000)
    }
    timer = setTimeout(() => void poll(), 30_000)
    return () => { active = false; clearTimeout(timer) }
  }, [])

  async function replay(){
    if(!canControl)return
    setBusy(true);setMessage('');setBacktest(undefined)
    try{setBacktest(await usMarketRequest<UsOptionBacktestReport>('optionBacktest',{settings:backtestSettings}))}
    catch(error){setMessage(error instanceof Error?error.message:'Backtest tamamlanamadı.')}
    finally{setBusy(false)}
  }
  async function load() {
    if(!canControl)return
    setBusy(true)
    setChain(undefined)
    setMessage('')
    setPage(0)
    try {
      setChain(await usMarketRequest<UsOptionChain>('optionChain', { symbol: symbol.trim().toUpperCase(), expiration, feed }))
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Opsiyon zinciri alınamadı.')
    } finally { setBusy(false) }
  }
  async function suggest() {
    if(!canControl)return
    setBusy(true)
    setMessage('')
    setSelected(undefined)
    setDecision(undefined)
    try {
      const result=await usMarketRequest<UsOptionDecision>('optionRecommend', { symbol: symbol.trim().toUpperCase(), expiration: expiration || undefined, feed })
      setDecision(result);if(result.recommendation)setTab('positions')
      setView(await usMarketRequest<UsOptionView>(undefined, undefined, 'options'))
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Opsiyon önerisi hazırlanamadı.') }
    finally { setBusy(false) }
  }
  async function update(action: 'optionSettings' | 'optionFollow') {
    if(!canControl)return
    setBusy(true)
    setMessage('')
    try {
      const result = await usMarketRequest<UsOptionView>(action, action === 'optionSettings' ? { settings } : undefined, 'options')
      setView(result)
      if (action === 'optionSettings') {
        setSettings(result.settings)
        setMessage('Opsiyon tercihleri kaydedildi.')
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Opsiyon ayarları güncellenemedi.') }
    finally { setBusy(false) }
  }

  return <div className="page-stack">
    <PageHeader title="ABD Opsiyonları" actions={<>
      <Link className="button secondary" to="/abd-piyasasi">ABD Piyasası</Link>
      <Link className="button secondary" to="/abd-bildirimler">Telegram</Link>
    </>} />
    <section className="panel option-dashboard-top">
      <PanelHeading title="Opsiyon kontrol merkezi" description="Sanal CALL / PUT · Gerçek emir, açık satış ve çok bacaklı stratejiler kapalı" />
      <div className="settings-body">
        <p role="status">{!connected?'Bağlantı bekleniyor / kesildi · son arşiv görünümü':canControl?'Yerel kontrol etkin':'Uzaktan salt okunur'} · Sunucu görünümü: {view?.generatedAt?time.format(new Date(view.generatedAt)):'—'}</p>
        <div className="option-kpis">
          {[
            ['Portföy değeri',money(view?.portfolio?.equityUsd??null)],['Kullanılabilir nakit',money(view?.portfolio?.cashUsd??null)],
            ['Toplam PnL',money(view?.portfolio?.totalPnlUsd??null)],['Açık CALL / PUT',summary?summary.calls+' / '+summary.puts:'—'],
            ['Riskli kayıt',summary?String(summary.alerts):'—'],['Tarama',summary?.total!=null?summary.completed+' / '+summary.total:'—'],
            ['Günlük risk',view?.risk?money(view.risk.dailyLossUsd)+' / '+money(view.risk.dailyLossLimitUsd):'—'],
            ['Otonom öneri',view?(view.settings.automatic?'Açık':'Kapalı'):'—'],
          ].map(([label,value])=><div key={label}><span>{label}</span><strong>{value}</strong></div>)}
        </div>
        {view?.error&&<p role="status">{view.error}</p>}
        {!canControl&&<p>Ayarlar, manuel zincir, öneri, yenileme ve backtest çalıştırma yalnızca yerel kontrol ile kullanılabilir. Mevcut veriler okunabilir.</p>}
        <p role="status">{message}</p>
      </div>
    </section>
    <nav className="option-dashboard-nav" aria-label="Opsiyon kontrol merkezi bölümleri">
      {optionDashboardTabs.map(key=><button type="button" key={key} className={'button '+(tab===key?'primary':'secondary')} aria-current={tab===key?'page':undefined} onClick={()=>setTab(key)}>{{overview:'Genel bakış',positions:'Pozisyonlar',decisions:'Karar ve veri',research:'Backtest / öğrenme',settings:'Ayarlar ve zincir'}[key]}</button>)}
    </nav>
    {tab==='overview'&&<><section className="panel">
      <PanelHeading title="Otonom opsiyon taraması" description="V5-020 · ABD Top 100 + ETF havuzu · Her tamamlanmış 15 dakikalık otomatik tarama" />
      <div className="settings-body">
        <p><strong>V5 ilk sürüm: yalnızca CALL ve PUT satın alma (sanal takip).</strong></p>
        <p>Açık opsiyon satışı: Kapalı · Çok bacaklı stratejiler: Kapalı · Gerçek emir: Kapalı.</p>
        <p>Otomatik öneri: {view ? view.settings.automatic ? 'Açık' : 'Kapalı' : '—'}. Açık kayıtların takibi tarama listesinden bağımsızdır.</p>
        <p>Uzaktan erişimde otomatik tarama ve sanal takip okunabilir; ayarlar ve manuel sorgular yerel uygulamadan yönetilir.</p>
        {view?.scan ? <>
          <p>Son dayanak kapanışı: {view.scan.barEnd ? time.format(new Date(view.scan.barEnd)) : '—'}</p>
          <p>Durum: {{RUNNING:'İşleniyor',COMPLETE:'Tamamlandı',EXPIRED:'Süresi doldu',SUPERSEDED:'Yeni tarama geldi',CANCELLED:'Durduruldu'}[view.scan.state]}</p>
          <progress max={Math.max(1,view.scan.total)} value={view.scan.outcomes.length} aria-label="Opsiyon tarama ilerlemesi"/>
          <p>{view.scan.outcomes.length}/{view.scan.total} sonuçlandı · {view.scan.pending.length} bekliyor · {view.scan.outcomes.filter(row=>row.status==='TRACKING').length} takipte · {view.scan.outcomes.filter(row=>row.status==='WAIT').length} bekle · {view.scan.outcomes.filter(row=>row.status==='SKIPPED').length} atlandı · {view.scan.outcomes.filter(row=>row.status==='ERROR').length} hata</p>
          <details><summary>Tarama sonuçları ve gerekçeler</summary>
            <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Dayanak sonuçları ve gerekçeleri"><table className="fundamental-table"><thead><tr><th scope="col">Dayanak</th><th scope="col">Sonuç</th><th scope="col">Gerekçe</th></tr></thead><tbody>
              {view.scan.outcomes.map(row=><tr key={row.symbol}><td>{row.symbol}{view.scan?.directions?.[row.symbol]?.primaryStrategy&&<span> · {usOptionStrategyLabels[view.scan.directions[row.symbol].primaryStrategy!]}</span>}</td><td>{{WAIT:'BEKLE',TRACKING:'Takipte',SKIPPED:'Atlandı',ERROR:'Hata'}[row.status]}</td><td>{row.reason}</td></tr>)}
              {view.scan.pending.map(symbol=><tr key={symbol}><td>{symbol}{view.scan?.directions?.[symbol]?.primaryStrategy&&<span> · {usOptionStrategyLabels[view.scan.directions[symbol].primaryStrategy!]}</span>}</td><td>Kuyrukta</td><td>Değerlendirme bekleniyor</td></tr>)}
            </tbody></table></div>
          </details>
        </> : <p>İlk otomatik opsiyon taraması bekleniyor.</p>}
      </div>
    </section></>}
    {tab==='decisions'&&<><section className="panel">
      <PanelHeading title="Opsiyon piyasa ve volatilite bağlamı" description="Son taramaya sabitlenmiş piyasa verisi · VIX günlük kapanışı" />
      <div className="settings-body">
        {view?.scan?.marketContext ? (() => {
          const m=view.scan.marketContext
          const percent=(value:number|null)=>value===null?'—':decimal.format(value)+'%'
          return <>
            <p><strong>{({RISK_ON:'Risk-on',RISK_OFF:'Risk-off',MIXED:'Karma / nötr',INSUFFICIENT:'Yetersiz veri'})[m.state]}</strong> · Yön puanı: {m.score??'—'} / ±100 · {m.asOf?time.format(new Date(m.asOf)):'—'}</p>
            <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Piyasa nabzı göstergeleri"><table className="fundamental-table"><thead><tr><th>SPY</th><th>QQQ</th><th>IWM</th><th>Sektör katılımı</th><th>VIX kapanışı</th></tr></thead><tbody><tr><td>{percent(m.spy)}</td><td>{percent(m.qqq)}</td><td>{percent(m.iwm)}</td><td>{percent(m.sectorBreadth)} · kapsam {decimal.format(m.sectorCoverage*100)}%</td><td>{m.vix?decimal.format(m.vix.close)+' · '+m.vix.day:'—'}</td></tr></tbody></table></div>
            <p>Volatilite: {({LOW:'Düşük',NORMAL:'Normal',HIGH:'Yüksek',EXTREME:'Aşırı',UNKNOWN:'Bilinmiyor'})[m.volatility]} · {m.vix?'Günlük kapanış, anlık VIX değildir.':'Güncel günlük kapanış bekleniyor.'}</p>
            {m.reasons.map(reason=><p key={reason}>{reason}</p>)}
          </>
        })():<p>İlk piyasa bağlamı bekleniyor. Yeni opsiyon önerileri doğrulanmış bağlam gerektirir.</p>}
        <p>VIX 30 ve üzeri: yalnızca güçlü yön uyumlu devam stratejileri. 40 ve üzeri: yeni CALL/PUT önerileri kapalı. Sektör ETF katılımı tüm hisse piyasasının genişliği değildir.</p>
      </div>
    </section></>}
    {tab==='decisions'&&<><section className="panel">
      <PanelHeading title="Haber ve olay riski" description="SEC · Alpaca haberleri · Bilanço ve ABD ekonomik takvimi" />
      <div className="settings-body">
        <p>Takvim: {view?.eventCalendar?.status==='CURRENT'?'Güncel':view?.eventCalendar?.configured?'Doğrulanamadı':'Kaynak yapılandırılmadı'} · {view?.eventCalendar?.observedAt?time.format(new Date(view.eventCalendar.observedAt)):'—'}</p>
        {view?.eventCalendar?.error&&<p role="status">{view.eventCalendar.error}</p>}
        <p>Eksik kaynaklar yeni önerileri engeller; mevcut sanal pozisyon takibi devam eder. Bilanço: önceki gün ile sonraki iki gün. Makro: 60 dk önce ve 30 dk sonra. Haber yön tahmini değil risk filtresidir.</p>
        {view?.scan?.eventGates&&<div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Olay kapıları"><table className="fundamental-table"><thead><tr><th>Dayanak</th><th>SEC</th><th>Haber</th><th>Takvim</th><th>Sonuç</th></tr></thead><tbody>
          {Object.values(view.scan.eventGates).map(gate=><tr key={gate.symbol}><td>{gate.symbol}</td><td>{gate.sec}</td><td>{gate.news}</td><td>{gate.calendar}</td><td>{gate.status==='PASS'?'Geçti':gate.reasons.join(' ')}{gate.events.map((event,i)=><span key={i}> · {event.source}: {event.title} ({event.at})</span>)}</td></tr>)}
        </tbody></table></div>}
      </div>
    </section></>}
    {tab==='decisions'&&<><section className="panel">
      <PanelHeading title="Opsiyon zinciri kalite kontrolü" description="Vade, kullanım fiyatı, yön, kimlik, kotasyon ve spread denetimi" />
      <div className="settings-body">
        {view?.scan?.chainAudits&&Object.keys(view.scan.chainAudits).length>0?
          <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Zincir denetimi özeti"><table className="fundamental-table"><thead><tr><th>Dayanak</th><th>Yön / akış</th><th>Sayfa</th><th>Zincir</th><th>Uygun / alınan</th><th>Greeks geçen / incelenen</th><th>Eleme</th></tr></thead><tbody>
            {Object.values(view.scan.chainAudits).map(a=><tr key={a.underlying}><td>{a.underlying}</td><td>{a.side} / {a.feed}</td><td>{a.fetch.pages}</td><td>{a.fetch.complete?'Tam':'Eksik / engelli'}</td><td>{a.eligible} / {a.received}</td><td>{a.greekCoverage?a.greekCoverage.passed+' / '+a.greekCoverage.evaluated:'—'}</td><td>{Object.entries(a.rejected).map(([key,count])=>key+': '+count).join(' · ')||'—'}{a.fetch.conflicts>0?' · Çelişki: '+a.fetch.conflicts:''}</td></tr>)}
          </tbody></table></div>:<p>İlk zincir kontrolü bekleniyor.</p>}
        <p>Eksik veya çelişkili zincirlerden yeni öneri üretilmez. Dayanak kökü eşleşmeyen seriler dışarıda bırakılır. Sözleşme büyüklüğü ve teslimat türü ayrıca doğrulanmalıdır.</p>
      </div>
    </section></>}
    {tab==='decisions'&&<><section className="panel">
      <PanelHeading title="IV geçmişi ve volatilite kontrolü" description="30 günlük ATM IV · gözlemlenen günlük örnekler" />
      <div className="settings-body">
        <p>Geçmiş yalnızca tamamlanmış zincirlerden oluşur; 52 haftalık Rank/Percentile için en az 200 geçmiş gün ve 330 takvim günü kapsamı gerekir. Yeni veri yoksa eski değer kullanılmaz.</p>
        {view?.scan?.chainAudits&&<div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Volatilite bağlamı"><table className="fundamental-table"><thead><tr><th>Dayanak / yön</th><th>ATM 30G</th><th>Örnek</th><th>IV Rank</th><th>IV Percentile</th><th>HV20 / HV60</th></tr></thead><tbody>{Object.values(view.scan.chainAudits).map(a=>{const v=a.volatilityContext;const f=(n:number|null|undefined)=>n==null?'—':decimal.format(n*100)+'%';return <tr key={a.underlying}><td>{a.underlying} / {a.side}</td><td>{f(v?.atm30)}</td><td>{v?.historyDays??'—'}</td><td>{v?.ivRank==null?'—':decimal.format(v.ivRank)}</td><td>{v?.ivPercentile==null?'—':decimal.format(v.ivPercentile)+'%'}</td><td>{f(v?.hv20)} / {f(v?.hv60)}</td></tr>})}</tbody></table></div>}
      </div>
    </section></>}
    {tab==='settings'&&<><section className="panel">
      <PanelHeading title="Opsiyon Telegram bildirimleri" description="Sanal giriş · stop yükseltme · risk · kapanış" actions={<Link className="button secondary" to="/abd-bildirimler">Bildirim ayarları ve teslim kayıtları</Link>} />
      <div className="settings-body">
        <p>ABD Bildirimleri ekranındaki mevcut opsiyon tercihi etkinse bildirimler kalıcı kuyruğa alınır. Her yeni stop yükseltmesi ayrı, aynı risk türü pozisyon başına bir kez bildirilir. Teslimi belirsiz mesaj otomatik tekrarlanmaz.</p>
        <p>Dayanak ve opsiyon primi ayrı grafik ölçeklerindedir. Giriş, ilk/aktif stop, hedef ve ölçülen çıkış prim seviyeleri gösterilir. Vade sonucu bilinmiyorsa kâr veya zarar uydurulmaz. Grafik üretilemezse metin gönderilir.</p>
      </div>
    </section></>}
    {tab==='research'&&<><section className="panel">
      <PanelHeading title="Opsiyon öğrenme ve optimizasyon" description="Gölge mod · Maliyet sonrası sonuç · Zaman sıralı doğrulama" />
      <div className="settings-body">
        <p>Yalnızca eksiksiz iz kaydıyla doğrulanan kapanışlar öğrenme örneğidir. Model önerileri puanları, risk limitlerini veya emir kararını değiştirmez. V5-016 tam tarihsel giriş backtesti henüz yok.</p>
        {view?.learning&&<>
          <p>Doğrulanmış örnek: {view.learning.verified} · Reddedilen: {view.learning.rejected} · Eski / etiketsiz: {view.learning.legacyUnverified} · Akış başına son {view.learning.sampleLimit} örnek, 365 gün · Maliyet: {view.learning.feePerContractUsd} USD + {view.learning.slippageBps} bps / yön</p>
          <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Strateji grup başarı istatistikleri"><table className="fundamental-table"><thead><tr><th>Strateji / yön / akış</th><th>Grup</th><th>Örnek</th><th>Net başarı</th><th>Ort. net getiri</th><th>Wilson alt sınır</th><th>Test örneği</th><th>Brier temel / model</th><th>Durum</th></tr></thead><tbody>
          {view.learning.cohorts.map(c=><tr key={c.features.cohortKey}><td>{c.features.strategy} / {c.features.side} / {c.features.feed} / {c.features.stockFeed}</td><td>{c.features.dteBand} · {c.features.deltaBand} · {c.features.volatility} · {c.features.regime}</td><td>{c.samples}</td><td>{decimal.format(c.netWinRate)}%</td><td>{decimal.format(c.meanNetReturnPercent)}%</td><td>{decimal.format(c.wilsonLowerPercent)}%</td><td>{c.holdout}</td><td>{c.baselineBrier===null?'—':greekDecimal.format(c.baselineBrier)} / {c.modelBrier===null?'—':greekDecimal.format(c.modelBrier)}</td><td>{{COLLECTING:'Veri birikiyor',NO_ADVANTAGE:'Üstünlük yok',REVIEW_POSITIVE:'Olumlu inceleme',REVIEW_NEGATIVE:'Olumsuz inceleme'}[c.status]}</td></tr>)}
          </tbody></table></div>
          {!view.learning.cohorts.length&&<p>Henüz doğrulanmış öğrenme grubu yok.</p>}
        </>}
        <p>En az 35 grup örneği, 15 zaman sıralı test, olumlu ortalama net getiri, %50 üzerinde Wilson alt sınırı ve Brier iyileşmesi gerekir. Bunlar bağımsız gelecekteki başarı garantisi değildir; otomatik optimizasyon kapalıdır.</p>
      </div>
    </section></>}
    {tab==='research'&&<><section className="panel">
      <PanelHeading title="Opsiyon backtest · gözlem yeniden oynatımı" description="Arşivlenen kabul edilmiş işlemler · gerçek gözlem yolu · maliyet stresi" />
      <div className="settings-body">
        <p>V5-016 öncesi kayıtlar tam iz kaydı içermez. Giriş stratejileri ve tüm geçmiş evren yeniden taranmaz. Bu panel gerçek gözlem arşivini mevcut çıkış motoruyla yeniden oynatır; OPRA ve gösterge sonuçları ayrıdır.</p>
        <div className="settings-fields">
          <Field label="Geçmiş gün"><input type="number" min={1} max={180} value={backtestSettings.lookbackDays} onChange={e=>setBacktestSettings({...backtestSettings,lookbackDays:Number(e.target.value)})} disabled={busy||!canControl}/></Field>
          <Field label="Akış"><select value={backtestSettings.feed} disabled={busy||!canControl} onChange={e=>setBacktestSettings({...backtestSettings,feed:e.target.value as UsOptionFeed})}><option value="opra">OPRA</option><option value="indicative">Gösterge</option></select></Field>
          <Field label="Sözleşme/tek yön komisyon USD"><input type="number" min={0} max={10} step={0.01} value={backtestSettings.feePerContractUsd} onChange={e=>setBacktestSettings({...backtestSettings,feePerContractUsd:Number(e.target.value)})} disabled={busy||!canControl}/></Field>
          <Field label="Tek yön kayma (bps)"><input type="number" min={0} max={500} step={1} value={backtestSettings.slippageBps} onChange={e=>setBacktestSettings({...backtestSettings,slippageBps:Number(e.target.value)})} disabled={busy||!canControl}/></Field>
        </div>
        <button type="button" className="button secondary" onClick={()=>void replay()} disabled={busy||!canControl}>Arşiv backtestini çalıştır</button>
        {backtest&&<>
          <p>Durum: {backtest.state} · {backtest.settings.feed} · {backtest.from.slice(0,10)} – {backtest.through.slice(0,10)} · {backtest.settings.feePerContractUsd} USD / sözleşme / yön · {backtest.settings.slippageBps} bps / yön</p>
          <p>Toplam kabul: {backtest.coverage.admissions} · Yeniden oynatılan: {backtest.coverage.replayed} · Eski: {backtest.coverage.legacy} · Açık: {backtest.coverage.open} · Ölçülemeyen: {backtest.coverage.unmeasured} · İz sınırı: {backtest.coverage.overflow} · Uyuşmazlık: {backtest.coverage.mismatch} · Hesap sınırı: {backtest.coverage.budgetExcluded}</p>
          <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Backtest strateji özeti"><table className="fundamental-table"><thead><tr><th>Strateji</th><th>İşlem</th><th>Başarı</th><th>Brüt PnL</th><th>Maliyet</th><th>Net PnL</th><th>Ort. getiri</th><th>Profit factor</th><th>Kapanış bazlı düşüş</th></tr></thead><tbody>
          {[{strategy:'TOPLAM',metrics:backtest.metrics},...backtest.strategies].map(({strategy,metrics:m})=><tr key={strategy}><td>{strategy}</td><td>{m.trades}</td><td>{m.winRate===null?'—':decimal.format(m.winRate)+'%'}</td><td>{m.trades?money(m.grossPnlUsd):'—'}</td><td>{m.trades?money(m.costsUsd):'—'}</td><td>{m.trades?money(m.netPnlUsd):'—'}</td><td>{m.averageReturnPercent===null?'—':decimal.format(m.averageReturnPercent)+'%'}</td><td>{m.profitFactor===null?'—':decimal.format(m.profitFactor)}</td><td>{money(m.realizedDrawdownUsd)}</td></tr>)}
          </tbody></table></div>
          <details><summary>Ölçülen işlemler ({backtest.trades.length})</summary><div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Ölçülen işlemler"><table className="fundamental-table"><thead><tr><th>Dayanak / yön</th><th>Strateji</th><th>Kapanış</th><th>Adet</th><th>Giriş / çıkış</th><th>Net PnL</th><th>Gözlem</th></tr></thead><tbody>{backtest.trades.map(t=><tr key={t.id}><td>{t.symbol} / {t.side}</td><td>{t.strategy}</td><td>{t.exitReason} · {time.format(new Date(t.closedAt))}</td><td>{t.quantity}</td><td>{money(t.entry)} / {money(t.exit)}</td><td>{money(t.netPnlUsd)}</td><td>{t.observations}</td></tr>)}</tbody></table></div></details>
          {backtest.warnings.map(w=><p key={w}>{w}</p>)}
        </>}
      </div>
    </section></>}
    {tab==='positions'&&<><section className="panel">
      <PanelHeading title="Dinamik çıkış ve vade yönetimi" description="Break-even · Trailing Stop · Süre sınırı · Vade öncesi çıkış" />
      <div className="settings-body">
        <p>Plan her yeni pozisyon için sabitlenir. Açık pozisyonlarda ayar değişikliği geriye dönük uygulanmaz. Aktif stop yalnızca yükselir; çıkış gözlenen yeni bid fiyatıyla ölçülür, stop fiyatı garanti değildir.</p>
        <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Dinamik çıkış planları"><table className="fundamental-table"><thead><tr><th>Dayanak</th><th>Mod</th><th>İlk / aktif stop</th><th>Gözlenen zirve bid</th><th>Süre sonu</th><th>Vade öncesi gün</th></tr></thead><tbody>
          {(view?.records??[]).filter(r=>r.status==='OPEN').map(r=><tr key={r.id}><td>{r.symbol}</td><td>{r.exitPlan?.mode??'Eski sabit stop'}</td><td>{money(r.stop)} / {money(r.exitPlan?.activeStop??r.stop)}</td><td>{money(r.exitPlan?.peakBid??null)}</td><td>{r.exitPlan?time.format(new Date(r.exitPlan.timeDeadline)):'—'}</td><td>{r.exitPlan?.policy.exitBeforeExpiryDays??'—'}</td></tr>)}
        </tbody></table></div>
        <p>Vade veya süre sınırına ulaşıldığında yeni ve geçerli normal seans kotasyonu beklenir. Vade sonrasında ölçülemeyen kapanışlar PnL üretmez; otomatik egzersiz veya gerçek emir yok.</p>
      </div>
    </section></>}
    {tab==='positions'&&<><section className="panel">
      <PanelHeading title="Açık pozisyonların otonom takibi" description="Yaklaşık 60 saniyelik yenileme hedefi · normal seans · aynı fiyat akışı" />
      <div className="settings-body">
        <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Açık pozisyonlar"><table className="fundamental-table"><thead><tr><th>Sözleşme</th><th>Son gözlem / durum</th><th>Prim (bid)</th><th>Dayanak</th><th>IV / değişim</th><th>Delta</th><th>Brüt PnL</th><th>Risk uyarıları</th></tr></thead><tbody>
        {(view?.records??[]).filter(r=>r.status==='OPEN').map(r=>{const m=r.monitoring;return <tr key={r.id}><td><button type="button" className="button secondary small" onClick={()=>openCard(r.id)}>{r.contract.symbol}</button></td><td>{m?time.format(new Date(m.observedAt))+' · '+m.state:'İlk takip bekleniyor'}</td><td>{money(m?.bid??null)}</td><td>{money(m?.underlying??null)}</td><td>{m?.iv==null?'—':decimal.format(m.iv*100)+'%'} / {m?.ivChangePoints==null?'—':decimal.format(m.ivChangePoints)+' puan'}</td><td>{m?.greeks?.delta==null?'—':greekDecimal.format(m.greeks.delta)}</td><td>{money(m?.unrealizedPnlUsd??null)}</td><td>{m?.alerts.join(' · ')||'—'}</td></tr>})}
        </tbody></table></div>
        <p>Son gözlemdeki değerler anlık gerçekleşme garantisi değildir; model hesaplanma zamanı bilinmiyor. Veri eksikliğinde güncel değer boş bırakılır. Risk uyarıları bilgi amaçlı; ayrı dinamik çıkış motoru aktif stopu ve süre/vade kurallarını uygular.</p>
      </div>
    </section></>}
    {tab==='overview'&&<><section className="panel">
      <PanelHeading title="Bağımsız USD sanal opsiyon portföyü" description="Hisse portföyü ve Alpaca hesabından ayrı · yalnızca sanal prim muhasebesi" />
      <div className="settings-body">
        {view?.portfolio?(()=>{
          const p=view.portfolio
          return <>
            <p>Durum: {({NOT_STARTED:'İlk işlem bekleniyor',READY:'Güncel',INCOMPLETE_VALUATION:'Değerleme eksik',INTEGRITY_ERROR:'Muhasebe hatası — yeni işlem kapalı'})[p.state]} · {time.format(new Date(p.observedAt))}</p>
            <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Portföy özeti"><table className="fundamental-table"><thead><tr><th>Başlangıç sermayesi</th><th>Kullanılabilir nakit</th><th>Açık maliyet</th><th>Açık değer</th><th>Portföy değeri</th></tr></thead><tbody><tr><td>{money(p.initialCapitalUsd)}</td><td>{money(p.cashUsd)}</td><td>{money(p.openCostUsd)}</td><td>{money(p.openValueUsd)}</td><td>{money(p.equityUsd)}</td></tr></tbody></table></div>
            <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="PnL özeti"><table className="fundamental-table"><thead><tr><th>Gerçekleşmiş PnL</th><th>Gerçekleşmemiş PnL</th><th>Toplam PnL</th><th>Getiri</th><th>İhtiyatlı değer alt sınırı</th></tr></thead><tbody><tr><td>{money(p.realizedPnlUsd)}</td><td>{money(p.unrealizedPnlUsd)}</td><td>{money(p.totalPnlUsd)}</td><td>{p.returnPercent===null?'—':decimal.format(p.returnPercent)+'%'}</td><td>{money(p.conservativeEquityUsd)}</td></tr></tbody></table></div>
            <p>Açık {p.openCount} · Ölçülen kapanış {p.closedMeasuredCount} · Eski portföy dışı kayıt {p.legacyRecords} · Eski kotasyon {p.staleMarks} · Ölçülemeyen vade {p.unresolvedExpiries} ({money(p.unresolvedCostUsd)} ayrılmış maliyet)</p>
            <p>Komisyon/slippage modeli henüz yok; ask giriş, bid çıkış ve değerleme. Güncel olmayan değerler toplam PnL olarak gösterilmez. {p.reasons.join(' · ')}</p>
            <details><summary>Son 60 nakit hareketi</summary><div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Son 60 nakit hareketi"><table className="fundamental-table"><thead><tr><th>Zaman</th><th>Kayıt</th><th>Hareket</th><th>Nakit değişimi</th><th>Gerçekleşen PnL</th></tr></thead><tbody>{p.movements.map(m=><tr key={m.recordId+'/'+m.kind}><td>{time.format(new Date(m.at))}</td><td>{m.recordId}</td><td>{({BUY:'Prim ödemesi',SELL:'Ölçülen çıkış',UNMEASURED:'Vade ölçülemedi'})[m.kind]}</td><td>{money(m.cashChangeUsd)}</td><td>{money(m.realizedPnlUsd)}</td></tr>)}</tbody></table></div></details>
          </>
        })():<p>Portföy verisi bekleniyor.</p>}
        <p>İlk işlemde sermaye sabitlenir. Sonraki risk ayarı değişiklikleri nakit eklemez. Eski öneriler geriye dönük fonlanmaz.</p>
      </div>
    </section></>}
    {tab==='overview'&&<><section className="panel">
      <PanelHeading title="Opsiyon Risk Yöneticisi" description="Referans sermaye · tam prim kaybı · ortak CALL/PUT limitleri" />
      <div className="settings-body">
        {view?.risk&&<>
          <p>Referans sermaye: {money(view.risk.limits.referenceCapitalUsd)} · Açık pozisyon: {view.risk.openCount}/{view.risk.limits.maxPositions} · Açık prim riski: {money(view.risk.openPremiumUsd)} / {money(view.risk.limits.referenceCapitalUsd*view.risk.limits.maxTotalPremiumPercent/100)}</p>
          <p>CALL: {money(view.risk.callPremiumUsd)} · PUT: {money(view.risk.putPremiumUsd)} · Günlük risk kaybı: {money(view.risk.dailyLossUsd)} / {money(view.risk.dailyLossLimitUsd)} · Gün: {view.risk.day} (New York)</p>
          <p>Kapanan brüt zarar / ölçülemeyen vade rezervi: {money(view.risk.realizedGrossLossUsd)} · Açık pozisyon giriş bazlı zarar: {money(view.risk.openEntryLossUsd)} · Güncel olmayan kotasyon rezervi: {money(view.risk.unknownMarkPremiumUsd)}</p>
          <p>{view.risk.dailyLocked?'Günlük zarar kilidi aktif.':view.risk.reasons.length?'Yeni öneri engelli.':'Genel risk kapısı açık.'} {view.risk.reasons.join(' · ')}</p>
        </>}
        <p>Bu günlük net PnL değildir. Risk referansı başlangıç portföy sermayesini aşamaz; yeni pozisyon ayrıca kullanılabilir nakitle sınırlıdır. Eski miktarsız kayıtlar ve eksik korelasyon ihtiyatlı ele alınır.</p>
        {view?.scan?.chainAudits&&<div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Risk denetimi özeti"><table className="fundamental-table"><thead><tr><th>Dayanak</th><th>Risk incelenen</th><th>Geçen</th><th>Seçilen adet</th><th>Engeller</th></tr></thead><tbody>{Object.values(view.scan.chainAudits).filter(a=>a.riskSummary).map(a=><tr key={a.underlying}><td>{a.underlying}</td><td>{a.riskSummary!.evaluated}</td><td>{a.riskSummary!.passed}</td><td>{a.riskSummary!.bestQuantity??'—'}</td><td>{Object.entries(a.riskSummary!.rejected).map(([k,v])=>k+': '+v).join(' · ')||'—'}</td></tr>)}</tbody></table></div>}
      </div>
    </section></>}
    {tab==='decisions'&&<><section className="panel">
      <PanelHeading title="Nihai opsiyon karar motoru" description="100 puan · 70 puan öneri eşiği · Bağımsız veto kapıları" />
      <div className="settings-body">
        <p>Teknik 25 · Greeks 20 · Volatilite 20 · Likidite 15 · Piyasa 10 · Kâr/risk 10. Puan, kazanma olasılığı değildir. Eksik IV geçmişi ek puan almaz. Veto puandan önce gelir.</p>
        {view?.scan?.chainAudits&&<div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Puanlama denetimi özeti"><table className="fundamental-table"><thead><tr><th>Dayanak</th><th>Puanlanan</th><th>Eşiği geçen</th><th>Veto</th><th>En iyi adaylar</th></tr></thead><tbody>{Object.values(view.scan.chainAudits).filter(a=>a.scoreSummary).map(a=><tr key={a.underlying}><td>{a.underlying}</td><td>{a.scoreSummary!.evaluated}</td><td>{a.scoreSummary!.qualified}</td><td>{a.scoreSummary!.vetoed}</td><td>{a.scoreSummary!.best.map(item=>item.symbol+' '+(item.score.total===null?'VETO':decimal.format(item.score.total))+' · '+item.score.status).join(' / ')}</td></tr>)}</tbody></table></div>}
        <p>İlk kural sürümü; eşik ve ağırlıkların tarihsel performans doğrulaması bekleniyor.</p>
      </div>
    </section></>}
    {tab==='decisions'&&<><section className="panel">
      <PanelHeading title="Sözleşme seçimi ve likidite" description="Standart teslimat · Open Interest · Önceki seans hacmi · Kotasyon miktarı" />
      <div className="settings-body">
        <p>Başlangıç kapıları: OI ≥100, önceki seans hacmi ≥20, iki taraflı miktar ≥1, makas en çok %15 veya daha sıkı profil sınırı. Standart 100 hisse teslimatı ve 100 çarpan doğrulanır.</p>
        {view?.scan?.chainAudits&&<div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Likidite denetimi özeti"><table className="fundamental-table"><thead><tr><th>Dayanak</th><th>Ön eleme</th><th>Likidite geçen</th><th>Hacim tarihi</th><th>Engel</th></tr></thead><tbody>{Object.values(view.scan.chainAudits).filter(a=>a.liquidity).map(a=><tr key={a.underlying}><td>{a.underlying}</td><td>{a.liquidity!.shortlisted}</td><td>{a.liquidity!.passed}</td><td>{a.liquidity!.volumeDay??'—'}</td><td>{a.liquidity!.sourceError??(Object.entries(a.liquidity!.rejected).map(([key,n])=>key+': '+n).join(' · ')||'—')}</td></tr>)}</tbody></table></div>}
        <p>En fazla 100 ön adayın geçmiş hacmi toplu sorgulanır. Eksik veriler sıfır kabul edilmez. İlk kural eşikleri backtest bekliyor.</p>
      </div>
    </section></>}
    {tab==='decisions'&&<><section className="panel">
      <PanelHeading title="Bağımsız opsiyon stratejileri" description="15 dakikalık kapanmış dayanak mumları · CALL ve PUT · İlk kural sürümü" />
      <div className="settings-body">
        <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Strateji tetikleri"><table className="fundamental-table"><thead><tr><th>Strateji</th><th>CALL tetikleri</th><th>PUT tetikleri</th><th>Birincil seçim</th></tr></thead><tbody>
          {usOptionStrategyIds.map(id=>{
            const evidence=Object.values(view?.scan?.directions??{}).filter(item=>item.version==='option-setups-v1')
            const ready=!!view?.scan?.marketContext&&view.scan.marketContext.state!=='INSUFFICIENT'
            return <tr key={id}><td>{usOptionStrategyLabels[id]}</td><td>{ready?evidence.filter(item=>item.side==='CALL'&&item.strategies.includes(id)).length:'—'}</td><td>{ready?evidence.filter(item=>item.side==='PUT'&&item.strategies.includes(id)).length:'—'}</td><td>{ready?evidence.filter(item=>item.primaryStrategy===id).length:'—'}</td></tr>
          })}
        </tbody></table></div>
        <p>Son taramadaki doğrulanmış dayanak tetikleri; gerçekleşmiş opsiyon getirisi veya başarı oranı değildir. Aynı dayanak birden fazla stratejiyle eşleşebilir.</p>
        <p>Öncelik: volatilite sıkışması → kanal kırılımı → momentum → trend → ortalamaya dönüş. Eşikler ilk kural sürümüdür; tarihsel performans doğrulaması bekleniyor.</p>
      </div>
    </section></>}
    {tab==='decisions'&&<><section className="panel">
      <PanelHeading title="Opsiyon dayanak evreni" description="Top 100 hisseleri + bağımsız SPY, QQQ ve IWM ETF havuzu" />
      <div className="settings-body">
        {view?.universe ? <>
          <p>Katalog: {({READY:'Güncel',STALE:'Eski · yeni öneri engelli',UNAVAILABLE:'Veri bekleniyor'})[view.universe.state]} · {view.universe.observedAt?time.format(new Date(view.universe.observedAt)):'—'}</p>
          <p>Opsiyona uygunluğu doğrulanan Top 100 hisseleri: {view.universe.state==='READY'?view.universe.stocks.filter(row=>row.eligibility==='OPTIONABLE').length:'—'} · Katalogda eşleşen: {view.universe.stocks.length}</p>
          {view.universe.error&&<p role="status">{view.universe.error}</p>}
          <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="ETF opsiyon uygunluğu"><table className="fundamental-table"><thead><tr><th>ETF</th><th>Kotasyon borsası</th><th>Opsiyon uygunluğu</th></tr></thead><tbody>
            {view.universe.etfs.map(row=><tr key={row.symbol}><td>{row.symbol}</td><td>{row.asset?.listingExchange??'—'}</td><td>{view.universe?.state!=='READY'?'Doğrulanmadı':row.asset?.eligibility==='OPTIONABLE'?'Uygun':row.asset?.eligibility==='NOT_OPTIONABLE'?'Uygun değil':'Bilinmiyor'}</td></tr>)}
          </tbody></table></div>
          <details><summary>Top 100 hisse uygunluğu</summary><div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Top 100 hisse uygunluğu"><table className="fundamental-table"><thead><tr><th>Hisse</th><th>Borsa</th><th>Durum</th></tr></thead><tbody>
            {view.universe.stocks.map(row=><tr key={row.symbol}><td>{row.symbol}</td><td>{row.listingExchange}</td><td>{view.universe?.state!=='READY'?'Doğrulanmadı':row.eligibility==='OPTIONABLE'?'Uygun':row.eligibility==='NOT_OPTIONABLE'?'Uygun değil':'Bilinmiyor'}</td></tr>)}
          </tbody></table></div></details>
        </>:<p>Opsiyon varlık kataloğu bekleniyor.</p>}
        <p>ETF'ler hisse portföyüne veya hisse emirlerine dahil edilmez. Normal ABD seansı kullanılır; uygunluk, güncel sözleşme ve likidite garantisi değildir.</p>
      </div>
    </section></>}
    {tab==='settings'&&<><section className="panel">
      <PanelHeading title="Manuel opsiyon zinciri" />
      <div className="settings-body">
        <form onSubmit={event => { event.preventDefault(); if (!busy&&canControl) void load() }}>
          <div className="settings-fields">
            <Field label="Dayanak sembol"><input required value={symbol} maxLength={20} disabled={busy||!canControl} onChange={event => setSymbol(event.target.value.toUpperCase())} /></Field>
            <Field label="Vade" hint="Boş bırakırsan öneri profildeki vade aralığını kullanır.">
              <input type="date" value={expiration} disabled={busy||!canControl} onChange={event => setExpiration(event.target.value)} />
            </Field>
            <Field label="Fiyat akışı"><select value={feed} disabled={busy||!canControl} onChange={event => setFeed(event.target.value === 'opra' ? 'opra' : 'indicative')}>
              <option value="indicative">Gösterge verisi</option>
              <option value="opra">OPRA</option>
            </select></Field>
          </div>
          <div className="settings-connection-actions">
            <button className="button secondary small" type="submit" disabled={!canControl || busy || !symbol.trim() || !expiration}>Zinciri getir</button>
            <button className="button primary small" type="button" disabled={!canControl || busy || !symbol.trim()} onClick={() => void suggest()}>Öneri oluştur</button>
          </div>
        </form>
        <p role="status">{busy ? 'Zincir yükleniyor…' : message}</p>
      </div>
    </section></>}
    {tab==='settings' && decision && !recommendation && <section className="panel">
      <PanelHeading title="BEKLE" description={decision.reason} />
    </section>}
    {tab==='positions'&&recommendation&&<><button type="button" className="button secondary small" onClick={()=>{setSelected(undefined);setDecision(undefined)}}>Detayı kapat</button><OptionCard record={recommendation}/></>}
    {tab==='settings'&&<><section className="panel">
      <PanelHeading title="Öneri ve sanal takip ayarları" />
      <form className="settings-body" onSubmit={event => { event.preventDefault(); void update('optionSettings') }}>
        {settings && <>
          <div className="settings-fields">
            <Field label="Otomatik öneri fiyat akışı"><select value={settings.feed} disabled={busy||!canControl}
              onChange={event => setSettings({ ...settings, feed: event.target.value === 'opra' ? 'opra' : 'indicative' })}>
              <option value="indicative">Gösterge</option><option value="opra">OPRA</option>
            </select></Field>
            {numericSettings.map(([key, label, min, max]) => <Field key={key} label={label}>
              <input type="number" min={min} max={max} required value={settings[key] || ''} disabled={busy||!canControl}
                onChange={event => setSettings({ ...settings, [key]: Number(event.target.value) })} />
            </Field>)}
          </div>
          <h4>Dinamik çıkış ayarları (yeni pozisyonlar)</h4>
          {(['breakEvenEnabled','trailingEnabled'] as const).map(key=><p key={key}><label><input type="checkbox" checked={(settings.exit??defaultUsOptionExitSettings)[key]} disabled={busy||!canControl}
            onChange={event=>setSettings({...settings,exit:{...(settings.exit??defaultUsOptionExitSettings),[key]:event.target.checked}})}/> {key==='breakEvenEnabled'?'Break-even aktif':'Trailing stop aktif'}</label></p>)}
          <div className="settings-fields">{exitFields.map(([key,label,min,max])=><Field key={key} label={label}><input type="number" min={min} max={max} step={1} required value={(settings.exit??defaultUsOptionExitSettings)[key]||''} disabled={busy||!canControl}
            onChange={event=>setSettings({...settings,exit:{...(settings.exit??defaultUsOptionExitSettings),[key]:Number(event.target.value)}})}/></Field>)}</div>
          <h4>Opsiyon risk limitleri</h4>
          <div className="settings-fields">{riskFields.map(([key,label,min,max])=><Field key={key} label={label}>
            <input type="number" min={min} max={max} step={1} required value={(settings.risk??defaultUsOptionRiskSettings)[key]||''} disabled={busy||!canControl}
              onChange={event=>setSettings({...settings,risk:{...(settings.risk??defaultUsOptionRiskSettings),[key]:Number(event.target.value)}})} />
          </Field>)}</div>
          <p><label><input type="checkbox" checked={settings.automatic} disabled={busy||!canControl}
            onChange={event => setSettings({ ...settings, automatic: event.target.checked })} /> Otomatik Top 100 taramasında sanal opsiyon önerisi oluştur</label></p>
          <button className="button secondary small" type="submit" disabled={busy||!canControl}>Ayarları kaydet</button>
        </>}
      </form>
    </section></>}
    {tab==='positions'&&<><section className="panel">
      <PanelHeading title="Sanal takip arşivi" actions={<button type="button" className="button secondary small" disabled={!canControl || busy || !tracking}
        onClick={() => void update('optionFollow')}>Kotasyonları yenile</button>} />
      <div className="settings-body">
        {view && <p>Model {view.model.version} · {view.model.completed} ölçülmüş sözleşme · {view.model.holdout} ileri değerlendirme ·
          {' '}{view.model.active ? 'Öğrenilmiş katkı etkin' : 'Başlangıç kuralları'}</p>}
        {view && view.model.baselineBrier !== null && view.model.modelBrier !== null &&
          <p>Olasılık hatası (Brier) · Temel {decimal.format(view.model.baselineBrier)} · Öğrenilmiş {decimal.format(view.model.modelBrier)}</p>}
        <p>Açık kayıtlar ve son 60 kapanışta dayanak yönü ölçülebilen {directional.length} örnek · Doğru yön {directional.filter(item => item.directionCorrect).length}</p>
        {view?.error && <p role="status">{view.error}</p>}
        <div className="settings-fields">
          <Field label="Sembol / sözleşme"><input value={filters.query} onChange={e=>setFilters({...filters,query:e.target.value})}/></Field>
          <Field label="Yön"><select value={filters.side} onChange={e=>setFilters({...filters,side:e.target.value as OptionRecordFilter['side']})}><option value="ALL">Tümü</option><option>CALL</option><option>PUT</option></select></Field>
          <Field label="Durum"><select value={filters.status} onChange={e=>setFilters({...filters,status:e.target.value as OptionRecordFilter['status']})}><option value="ALL">Tümü</option><option value="OPEN">Açık</option><option value="CLOSED">Kapalı</option></select></Field>
          <Field label="Akış"><select value={filters.feed} onChange={e=>setFilters({...filters,feed:e.target.value as OptionRecordFilter['feed']})}><option value="ALL">Tümü</option><option value="opra">OPRA</option><option value="indicative">Gösterge</option></select></Field>
          <Field label="Strateji"><select value={filters.strategy} onChange={e=>setFilters({...filters,strategy:e.target.value})}><option value="ALL">Tümü</option>{[...new Set((view?.records??[]).map(r=>r.strategy))].map(v=><option key={v}>{v}</option>)}</select></Field>
        </div>
        <button type="button" className="button secondary small" onClick={()=>setFilters(emptyOptionFilter)}>Filtreleri temizle</button>
        <p>{archive.length} / {view?.records.length??0} kayıt · tüm açık ve son 60 kapalı</p>
        {archive.length ? <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Sanal takip arşivi"><table className="fundamental-table">
          <thead><tr><th scope="col">Dayanak ve sözleşme</th><th scope="col">Vade</th><th scope="col">Sanal sonuç</th>
            <th scope="col">Dayanak yönü</th><th scope="col">Detay</th></tr></thead>
          <tbody>{archive.map(record => <tr key={record.id}>
            <td>{record.symbol} · {record.contract.side}<span>{record.contract.symbol}</span></td><td>{record.contract.expiration}</td>
            <td>{optionsLabels[record.status]}{record.returnPercent !== null && <span>{decimal.format(record.returnPercent)}%</span>}</td>
            <td>{record.directionCorrect === null ? '—' : record.directionCorrect ? 'Doğru' : 'Yanlış'}</td>
            <td><button className="button secondary small" type="button" onClick={() => openCard(record.id)}>Kartı aç</button></td>
          </tr>)}</tbody>
        </table></div> : <p>Bu filtrelerde sanal takip kaydı yok.</p>}
      </div>
    </section></>}
    {tab==='settings' && chain && <section className="panel">
      <PanelHeading title={chain.underlying + ' · ' + chain.expiration}
        description={(chain.feed === 'opra' ? 'OPRA' : 'Gösterge kotasyonu') + ' · ' + time.format(new Date(chain.observedAt))} />
      <div className="settings-body">
        <label>Sözleşme yönü <select value={side} onChange={event => {
          const value = event.target.value
          setSide(value === 'CALL' || value === 'PUT' ? value : 'ALL')
          setPage(0)
        }}><option value="ALL">Tümü</option><option>CALL</option><option>PUT</option></select></label>
        {chain.truncated && <p>Zincir eksik veya veri bütünlüğü geçersiz; öneride kullanılamaz.</p>}
        {chain.fetchEvidence&&<p>Sayfa: {chain.fetchEvidence.pages} · Alınan: {chain.fetchEvidence.uniqueCount} · Kök dışı: {chain.fetchEvidence.excludedRoot} · Çelişki: {chain.fetchEvidence.conflicts}</p>}
        {rows.length ? <>
          <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Opsiyon zinciri satırları"><table className="fundamental-table">
            <thead><tr><th scope="col">Sözleşme</th><th scope="col">Yön</th><th scope="col">Kullanım fiyatı</th>
              <th scope="col">Alış / miktar</th><th scope="col">Satış / miktar</th><th scope="col">IV</th><th scope="col">Delta</th><th scope="col">Gamma</th><th scope="col">Theta</th><th scope="col">Vega</th><th scope="col">Rho</th><th scope="col">Kotasyon zamanı</th></tr></thead>
            <tbody>{rows.slice(page * pageSize, (page + 1) * pageSize).map(row => <tr key={row.symbol}>
              <td>{row.symbol}</td><td>{row.side}</td><td>{money(row.strike)}</td><td>{money(row.bid)} / {row.bidSize??'—'}</td><td>{money(row.ask)} / {row.askSize??'—'}</td>
              <td>{row.impliedVolatility==null?'—':decimal.format(row.impliedVolatility*100)+'%'}</td><td>{row.delta === null ? '—' : decimal.format(row.delta)}</td>{(['gamma','theta','vega','rho'] as const).map(key=><td key={key}>{row.greeks?.[key]==null?'—':greekDecimal.format(row.greeks[key]!)}</td>)}<td>{row.quoteAt ? time.format(new Date(row.quoteAt)) : '—'}</td>
            </tr>)}</tbody>
          </table></div>
          <div className="settings-connection-actions">
            <button type="button" className="button secondary small" disabled={page === 0} onClick={() => setPage(page - 1)}>Önceki</button>
            <span>{page * pageSize + 1}–{Math.min(rows.length, (page + 1) * pageSize)} / {rows.length}</span>
            <button type="button" className="button secondary small" disabled={(page + 1) * pageSize >= rows.length}
              onClick={() => setPage(page + 1)}>Sonraki</button>
          </div>
        </> : <p>Bu vade ve filtre için sözleşme bulunamadı.</p>}
      </div>
    </section>}
  </div>
}

function OptionCard({ record }: { record: UsOptionRecommendation }) {
  const labels = [
    { label: '52H Tepe', value: record.high52 }, { label: '52H Dip', value: record.low52 },
    { label: 'Destek', value: record.support }, { label: 'Direnç', value: record.resistance },
    { label: 'Bozulma', value: record.invalidation },
  ].flatMap(item => item.value === null ? [] : [{ label: item.label, value: item.value }])
  return <section className="panel">
    <PanelHeading title={record.symbol + ' · ' + record.contract.side + ' · ' + record.contract.expiration}
      description={record.contract.symbol + ' · ' + (record.optionFeed === 'opra' ? 'OPRA' : 'Gösterge') + ' · ' + time.format(new Date(record.at))}
      actions={<Badge tone="teal">{optionsLabels[record.status]}</Badge>} />
    <div className="settings-body">
      <p>{record.strategy} · {record.strategyVersion} · {record.reason}</p>
      {record.learningEvidence&&<p>Giriş anındaki gölge model: {record.learningEvidence.cohort?record.learningEvidence.cohort.status+' · n='+record.learningEvidence.cohort.samples+' · düzeltilmiş net başarı tahmini %'+decimal.format(record.learningEvidence.cohort.estimatedWinPercent):'Karşılaştırılabilir doğrulanmış veri yok'} · Karara etkisi yok.</p>}
      {record.exitPlan&&<div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Dinamik çıkış planı">
        <h4>Dinamik çıkış planı · {record.exitPlan.mode}</h4>
        <p>İlk stop: {money(record.exitPlan.initialStop)} · Aktif stop: {money(record.exitPlan.activeStop)} · Zirve bid: {money(record.exitPlan.peakBid)} · Kapanış gerekçesi: {record.exitPlan.reason??'—'}</p>
        <p>Break-even {record.exitPlan.policy.breakEvenEnabled?'%'+record.exitPlan.policy.breakEvenTriggerPercent:'Kapalı'} · Trailing {record.exitPlan.policy.trailingEnabled?'%'+record.exitPlan.policy.trailingTriggerPercent+' / mesafe %'+record.exitPlan.policy.trailingDistancePercent:'Kapalı'} · Süre sonu: {time.format(new Date(record.exitPlan.timeDeadline))} · Vade öncesi {record.exitPlan.policy.exitBeforeExpiryDays} gün</p>
        <details><summary>Stop değişiklikleri ({record.exitPlan.changes.length})</summary><table className="fundamental-table"><thead><tr><th>Zaman</th><th>Önceki stop</th><th>Yeni stop</th><th>Mod</th></tr></thead><tbody>{record.exitPlan.changes.slice().reverse().map(change=><tr key={change.quoteAt}><td>{time.format(new Date(change.at))}</td><td>{money(change.from)}</td><td>{money(change.to)}</td><td>{change.mode}</td></tr>)}</tbody></table></details>
        <p>Brüt başa baş, komisyon dahil değildir. Gap ve kayma nedeniyle aktif stopun altında çıkış olabilir.</p>
      </div>}
      {record.monitoring&&<div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Son pozisyon gözlemi">
        <h4>Son pozisyon gözlemi: {record.monitoring.state} · {time.format(new Date(record.monitoring.observedAt))}</h4>
        <p>Kaynak: {record.monitoring.source} · Kotasyon: {record.monitoring.quoteAt?time.format(new Date(record.monitoring.quoteAt)):'—'} · Bid/ask: {money(record.monitoring.bid)} / {money(record.monitoring.ask)} · Dayanak: {money(record.monitoring.underlying)}</p>
        <p>IV: {record.monitoring.iv===null?'—':decimal.format(record.monitoring.iv*100)+'%'} · IV değişimi: {record.monitoring.ivChangePoints===null?'—':decimal.format(record.monitoring.ivChangePoints)+' puan'} · Vade: {record.monitoring.daysToExpiry} gün · Kalan prim değeri riski: {money(record.monitoring.remainingPremiumRiskUsd)}</p>
        <table className="fundamental-table"><thead><tr><th>Delta</th><th>Gamma</th><th>Theta</th><th>Vega</th><th>Rho</th></tr></thead><tbody><tr>{(['delta','gamma','theta','vega','rho'] as const).map(k=><td key={k}>{record.monitoring?.greeks?.[k]==null?'—':greekDecimal.format(record.monitoring.greeks[k]!)}</td>)}</tr></tbody></table>
        <p>Gözlenen en yüksek / düşük prim getirisi: {record.monitoring.maxObservedReturnPercent===null?'—':decimal.format(record.monitoring.maxObservedReturnPercent)+'%'} / {record.monitoring.minObservedReturnPercent===null?'—':decimal.format(record.monitoring.minObservedReturnPercent)+'%'} · Stop mesafesi: {record.monitoring.stopDistancePercent===null?'—':decimal.format(record.monitoring.stopDistancePercent)+'%'} · Hedef mesafesi: {record.monitoring.targetDistancePercent===null?'—':decimal.format(record.monitoring.targetDistancePercent)+'%'}</p>
        <p>{record.monitoring.alerts.join(' · ')||'Son gözlemde uyarı yok.'} · {record.monitoring.points.length} saklanan gözlem · Greeks hesaplama zamanı bilinmiyor.</p>
        <details><summary>Son 20 fiyat ve model gözlemi</summary><table className="fundamental-table"><thead><tr><th>Kotasyon</th><th>Bid</th><th>Dayanak</th><th>IV</th><th>Delta</th></tr></thead><tbody>{record.monitoring.points.slice(-20).reverse().map(p=><tr key={p.quoteAt}><td>{time.format(new Date(p.quoteAt))}</td><td>{money(p.bid)}</td><td>{money(p.underlying)}</td><td>{p.iv===null?'—':decimal.format(p.iv*100)+'%'}</td><td>{p.delta===null?'—':greekDecimal.format(p.delta)}</td></tr>)}</tbody></table></details>
      </div>}
      {record.portfolioEntry?<p>Sanal portföy: {record.portfolioEntry.quantity} sözleşme · Giriş maliyeti {money(record.portfolioEntry.costUsd)} · {record.status==='OPEN'?'Açık':record.exitBid===null?'Çıkış ölçülemedi':'Ölçülen brüt PnL '+money(Math.round((record.exitBid*record.portfolioEntry.multiplier*record.portfolioEntry.quantity-record.portfolioEntry.costUsd)*100)/100)}</p>:<p>Eski takip kaydı · Sanal USD portföyüne dahil değil.</p>}
      {record.riskEvidence&&<div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Risk ve pozisyon büyüklüğü">
        <h4>Risk ve pozisyon büyüklüğü</h4><p>Sözleşme adedi: {record.riskEvidence.quantity} · Toplam prim: {money(record.riskEvidence.premiumUsd)} · Azami prim kaybı: {money(record.riskEvidence.maximumLossUsd)} · Planlanan stop kaybı: {money(record.riskEvidence.plannedStopLossUsd)}</p>
        <p>Korelasyonlu mevcut prim: {money(record.riskEvidence.correlatedPremiumUsd)} · Bilinmeyen korelasyon: {record.riskEvidence.unknownCorrelationCount} · En yüksek yönlü korelasyon: {record.riskEvidence.maxSignedCorrelation===null?'—':decimal.format(record.riskEvidence.maxSignedCorrelation)}. Komisyon hariç; stop garanti değildir.</p>
      </div>}
      {record.scoreEvidence&&<div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Nihai karar ve puanlama">
        <h4>Nihai karar: {record.scoreEvidence.total===null?'VETO':decimal.format(record.scoreEvidence.total)+'/100'}</h4>
        {record.scoreEvidence.components&&<table className="fundamental-table"><thead><tr><th>Teknik /25</th><th>Greeks /20</th><th>IV /20</th><th>Likidite /15</th><th>Piyasa /10</th><th>Kâr/risk /10</th></tr></thead><tbody><tr>{Object.values(record.scoreEvidence.components).map((value,i)=><td key={i}>{decimal.format(value)}</td>)}</tr></tbody></table>}
        <p>Dayanak K/R: {record.scoreEvidence.underlyingRewardRisk===null?'—':decimal.format(record.scoreEvidence.underlyingRewardRisk)} · Makas stresli prim K/R: {record.scoreEvidence.premiumRewardRisk===null?'—':decimal.format(record.scoreEvidence.premiumRewardRisk)} · Eşik {record.scoreEvidence.threshold}</p>
        {record.scoreEvidence.missing.length>0&&<p>Eksik alt göstergeler: {record.scoreEvidence.missing.join(', ')}</p>}
        {record.scoreEvidence.reasons.map(reason=><p key={reason}>{reason}</p>)}
      </div>}
      {record.liquidityEvidence&&<div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Sözleşme likiditesi">
        <h4>Sözleşme likiditesi</h4><p>OI: {record.liquidityEvidence.openInterest} ({record.liquidityEvidence.openInterestDate}) · Önceki seans hacmi: {record.liquidityEvidence.previousSessionVolume} ({record.liquidityEvidence.volumeDay}) · Alış/satış miktarı: {record.liquidityEvidence.bidSize}/{record.liquidityEvidence.askSize} · Likidite puanı: {decimal.format(record.liquidityEvidence.liquidityScore)}/100</p>
        <p>Çarpan: {record.liquidityEvidence.multiplier} · Teslimat: {record.liquidityEvidence.deliverableShares} hisse · Bir sözleşme prim maliyeti: {money(record.liquidityEvidence.premiumCostUsd)} · Makas maliyeti: {money(record.liquidityEvidence.spreadCostUsd)} · Vade: {record.liquidityEvidence.dte} gün</p>
        <p>{record.liquidityEvidence.indicative?'Gösterge fiyatı/miktarı; gerçek emir defteri veya gerçekleşme garantisi değildir.':'OPRA kotasyonu; gerçekleşme garantisi değildir.'} Komisyon hariç.</p>
      </div>}
      {record.volatilityEvidence&&<VolatilityPanel evidence={record.volatilityEvidence}/>}
      {record.greeksEvidence&&<GreeksPanel evidence={record.greeksEvidence}/>}
      {record.chainAudit&&<p>Zincir: {record.chainAudit.eligible}/{record.chainAudit.received} uygun · {record.chainAudit.fetch.pages} sayfa · {record.chainAudit.from} – {record.chainAudit.through} · Kullanım {money(record.chainAudit.strikeLow)} – {money(record.chainAudit.strikeHigh)}</p>}
      {record.directionEvidence?.eventGate && <p>Olay riski: {record.directionEvidence.eventGate.status==='PASS'?'Geçti':'Engelli'} · SEC {record.directionEvidence.eventGate.sec} · Haber {record.directionEvidence.eventGate.news} · Takvim {record.directionEvidence.eventGate.calendar}</p>}
      {record.directionEvidence?.marketGate && <p>Piyasa kapısı: {record.directionEvidence.marketGate.status==='PASS'?'Geçti':'Engelli'} · Sektör {record.directionEvidence.marketGate.sectorProxy??'Eşleme yok'} · Göreli hareket {record.directionEvidence.marketGate.relativePoints===null?'—':decimal.format(record.directionEvidence.marketGate.relativePoints)+' puan'}</p>}
      {record.directionEvidence && <p>Bağımsız yön: {record.directionEvidence.side} · {record.directionEvidence.primaryStrategy ? usOptionStrategyLabels[record.directionEvidence.primaryStrategy] : record.directionEvidence.confirmation === 'TREND' ? 'Trend' : 'Kırılım'} · Hacim {decimal.format(record.directionEvidence.volumeRatio)}x · Momentum {decimal.format(record.directionEvidence.momentum3Percent)}% · Dayanak hedef {money(record.directionEvidence.underlyingTarget)} {record.directionEvidence.targetSource==='RISK_PROJECTION'?'(2R projeksiyon)':record.directionEvidence.targetSource==='MEAN'?'(ortalama)':record.directionEvidence.targetSource==='OBSERVED_LEVEL'?'(gözlenen seviye)':''} · Kâr/risk {decimal.format(record.directionEvidence.underlyingRewardRisk)} · {record.directionEvidence.version}</p>}
      <dl>
        <dt>Kullanım fiyatı ve delta</dt><dd>{money(record.contract.strike)} / {record.contract.delta === null ? '—' : decimal.format(record.contract.delta)}</dd>
        <dt>Alış / satış ve spread</dt><dd>{money(record.contract.bid)} / {money(record.contract.ask)} · {decimal.format(record.spreadPercent)}%</dd>
        <dt>Prim giriş / zarar kes / kâr al</dt><dd>{money(record.entry)} / {money(record.exitPlan?.activeStop??record.stop)} / {money(record.target)}</dd>
        <dt>Dayanak tepe / dip · 52 hafta</dt><dd>{money(record.high52)} / {money(record.low52)}</dd>
        <dt>Dayanak destek / direnç / bozulma</dt><dd>{money(record.support)} / {money(record.resistance)} / {money(record.invalidation)}</dd>
        <dt>Sözleşme istatistiği</dt><dd>{record.cohortSample < 8 || record.observedWinPercent === null || record.observedMeanReturn === null
          ? 'Örnek yetersiz · n=' + record.cohortSample : 'n=' + record.cohortSample + ' · başarı ' +
          decimal.format(record.observedWinPercent) + '% · ort. ' + decimal.format(record.observedMeanReturn) + '%'}</dd>
      </dl>
      {!!record.chart.length && <CandleChart candles={record.chart} indicators={[]} price={record.underlyingPrice} levels={labels}
        label={record.symbol + ' · dayanak hisse'} formatTime={at => short.format(new Date(at))} />}
      <PremiumChart record={record}/>
    </div>
  </section>
}

function VolatilityPanel({evidence:v}:{evidence:NonNullable<UsOptionRecommendation['volatilityEvidence']>}){
 const c=v.context,iv=(n:number|null)=>n===null?'—':decimal.format(n*100)+'%'
 return <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="IV ve gerçekleşmiş volatilite">
  <h4>IV ve gerçekleşmiş volatilite</h4>
  <table className="fundamental-table"><thead><tr><th>Sözleşme IV</th><th>ATM 30G IV</th><th>IV Rank</th><th>IV Percentile</th><th>HV20 / HV60</th><th>IV/HV20</th></tr></thead><tbody><tr><td>{iv(v.contractIv)}</td><td>{iv(c.atm30)}</td><td>{c.ivRank===null?'—':decimal.format(c.ivRank)}</td><td>{c.ivPercentile===null?'—':decimal.format(c.ivPercentile)+'%'}</td><td>{iv(c.hv20)} / {iv(c.hv60)}</td><td>{v.ivHv20===null?'—':decimal.format(v.ivHv20)+'x'}</td></tr></tbody></table>
  <p>Geçmiş: {c.historyDays} günlük gözlem / {c.historySpanDays} takvim günü · {c.historyStatus==='READY'?'Yeterli':c.historyStatus==='FLAT'?'Sabit seri':'Yetersiz veya mevcut ATM örneği yok'}. CALL/PUT ve veri akışları ayrı.</p>
  <p>IV Crush riski: {v.crushRisk==='ELEVATED'?'Yüksek':v.crushRisk==='NOT_ELEVATED'?'Yüksek değil':'Belirsiz'} · {v.stress.map(x=>'%'+x.relativeDropPercent+' göreli düşüş → '+iv(x.shockedIv)+' (−'+decimal.format(x.dropVolPoints)+' vol. puanı)').join(' · ')}</p>
  <p>Varsayımsal IV düşüşü, gerçek prim kaybı tahmini değildir; Vega API ölçeği ve tam yeniden fiyatlama henüz doğrulanmadı.</p>
 </div>
}

function GreeksPanel({evidence:g}:{evidence:NonNullable<UsOptionRecommendation['greeksEvidence']>}){
  return <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Greeks duyarlılık analizi">
    <h4>Greeks duyarlılık analizi</h4>
    <table className="fundamental-table"><thead><tr><th>Delta</th><th>Gamma</th><th>Theta</th><th>Vega</th><th>Rho</th></tr></thead><tbody><tr>{(['delta','gamma','theta','vega','rho'] as const).map(key=><td key={key}>{greekDecimal.format(g[key])}</td>)}</tr></tbody></table>
    <p>Dayanak ±%{g.shockPercent} senaryosu · Yön lehine {money(g.favorablePremiumChange)} · Yön aleyhine {money(g.adversePremiumChange)} · Delta değişimi {greekDecimal.format(g.deltaChange)} · Gamma hassasiyeti {g.gammaRisk==='HIGH'?'Yüksek':'Normal'}</p>
    <p>Delta/Gamma yerel yaklaşık hesap; zaman, volatilite ve faiz sabit varsayılır. Sözleşme başına toplam kâr/zarar değildir. Theta, Vega, Rho sağlayıcı değerleri; ölçek doğrulanana kadar parasal senaryo hesaplanmaz.</p>
    <p>Alpaca verisi alındı: {time.format(new Date(g.receivedAt))} · Greeks hesaplanma zamanı sağlayıcıdan gelmiyor.</p>
  </div>
}

function PremiumChart({record}:{record:UsOptionRecommendation}){
 const c=record.contract,byTime=new Map(record.history.map(q=>[q.at,q]))
 if(c.quoteAt&&c.bid!==null&&c.ask!==null&&!byTime.has(c.quoteAt))byTime.set(c.quoteAt,{at:c.quoteAt,bid:c.bid,ask:c.ask})
 const history=[...byTime.values()].filter(q=>Number.isFinite(Date.parse(q.at))&&Number.isFinite(q.bid)&&Number.isFinite(q.ask)&&q.bid>=0&&q.ask>=q.bid).sort((a,b)=>a.at.localeCompare(b.at))
 if(!history.length)return <p>Prim grafiği için ölçülmüş kotasyon yok.</p>
 const levels=[{name:'Giriş',value:record.entry,color:'#71baff'},{name:'İlk stop',value:record.stop,color:'#ff7584'},{name:'Aktif stop',value:record.exitPlan?.activeStop??record.stop,color:'#f0c166'},{name:'Hedef',value:record.target,color:'#43dbb2'},{name:'Çıkış',value:record.exitBid,color:'#c899ff'}].filter(l=>l.value!==null&&Number.isFinite(l.value))
 const low=Math.min(...history.map(q=>q.bid),...levels.map(l=>l.value!)),high=Math.max(...history.map(q=>q.ask),...levels.map(l=>l.value!))
 const y=(v:number)=>172-(v-low)/Math.max(high-low,.01)*140
 const first=Date.parse(history[0].at),last=Date.parse(history.at(-1)!.at)
 const x=(i:number)=>45+(Date.parse(history[i].at)-first)/Math.max(last-first,1)*725
 return <figure className="option-premium-chart">
  <figcaption>Opsiyon primi (USD) · Ölçülen bid/ask · Güncel plan seviyeleri, tarihsel stop yolu değildir.</figcaption>
  <svg width="100%" viewBox="0 0 840 205" role="img" aria-label="Opsiyon primi ve işlem planı">
   {[low,(low+high)/2,high].map((v,i)=><g key={i}><line className="chart-grid" x1="40" x2="775" y1={y(v)} y2={y(v)}/><text className="axis-label" x="782" y={y(v)}>{decimal.format(v)}</text></g>)}
   {levels.map(l=><line key={l.name} x1="40" x2="775" y1={y(l.value!)} y2={y(l.value!)} stroke={l.color} strokeDasharray="5 4"/>)}
   {(['bid','ask'] as const).map((key,i)=><g key={key}><polyline fill="none" stroke={i?'#71baff':'#43dbb2'} strokeWidth="2" points={history.map((q,j)=>x(j)+','+y(q[key])).join(' ')}/>{history.length===1&&<circle cx={x(0)} cy={y(history[0][key])} r="4" fill={i?'#71baff':'#43dbb2'}/>}</g>)}
   <text className="axis-label" x="40" y="194">{short.format(new Date(first))}</text><text className="axis-label" x="775" y="194" textAnchor="end">{short.format(new Date(last))}</text>
  </svg>
  <div className="option-chart-legend">{levels.map(l=><span key={l.name}><i style={{background:l.color}}/>{l.name} {money(l.value)}</span>)}<span>Bid / Ask: yeşil / mavi</span></div>
 </figure>
}
