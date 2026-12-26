import { ArrowUpRight, BarChart3, Send } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { bulletinMarketLabels } from '../../shared/bulletins'
import { dailyAnalysisPath } from '../../shared/daily-analysis'
import type { AnalysisCandidateChart, DailyAnalysisView, ShadowRank } from '../../shared/daily-analysis'
import type { MonitorCandidate, MonitorOutcome, MonitorReport } from '../../shared/monitor'
import { ClosingReportFiles } from '../components/ClosingReportFiles'
import { CandidateChart, MarketBreadth, SectorHeatmap } from '../components/DailyAnalysisCharts'
import { EmptyState, LoadingState, PageHeader, PanelHeading, Select } from '../components/ui'
import { change, dateText, decimal, number, shortTime, timeText } from '../data/format'
import './DailyAnalysis.css'

const updates = (report: MonitorReport) => report.entries.length || report.exits.length ||
  report.financialUpdates?.length || report.bulletinUpdates?.length || report.issuerUpdates?.length || report.disclosureUpdates?.length
const outcomeNames: Record<MonitorOutcome['status'], string> = {
  PENDING: 'Takipte', NO_TRIGGER: 'Tetik görülmedi', DATA_MISSING: 'Kapanış verisi eksik',
  TARGET_SEEN: 'Hedef görüldü', STOP_SEEN: 'Stop görüldü', AT_CLOSE: 'Kapanış ölçüldü', CANCELLED: 'İptal',
}
const tone = (value: number) => value > 0 ? 'analysis-up' : value < 0 ? 'analysis-down' : 'analysis-flat'

function useDailyData(day: string) {
  const [response, setResponse] = useState<{ day: string; view: DailyAnalysisView }>()
  const [errorKey, setErrorKey] = useState<string | null>(null)
  useEffect(() => {
    const abort = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function read() {
      try {
        const params = day ? '?' + new URLSearchParams({ date: day }).toString() : ''
        const result = await fetch(dailyAnalysisPath + params, { cache: 'no-store',
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(7000)]) })
        if (!result.ok) throw new Error()
        const data: DailyAnalysisView = await result.json()
        if (!abort.signal.aborted) { setResponse({ day, view: data }); setErrorKey(null) }
      } catch {
        if (!abort.signal.aborted) setErrorKey(day)
      } finally {
        if (!abort.signal.aborted) timer = setTimeout(read, 20_000)
      }
    }
    void read()
    return () => { abort.abort(); clearTimeout(timer) }
  }, [day])
  return { view: response?.day === day ? response.view : undefined, error: errorKey === day }
}

function collectCandidates(reports: MonitorReport[]) {
  const all = new Map<string, MonitorCandidate>()
  for (const report of reports) {
    for (const row of [...report.entries, ...report.candidates]) if (!all.has(row.symbol)) all.set(row.symbol, row)
  }
  return [...all.values()]
}

function marketAnswer(view: DailyAnalysisView) {
  const { market } = view
  if (!market) return 'Bu seans için henüz doğrulanmış kapanış tablosu yok. Seans akışındaki bülten görüşünü ve aday kayıtlarını inceleyebilirsin.'
  const covered = market.rising + market.falling + market.flat
  const move = market.indexDay === null ? 'BIST 100 değişimi hesaplanamadı.' : 'BIST 100 ' + change(market.indexDay) + ' kapandı.'
  const breadth = ' Kapanışı karşılaştırılabilen ' + covered + '/' + market.total + ' payın ' + market.rising +
    ' tanesi yükseldi, ' + market.falling + ' tanesi düştü, ' + market.flat + ' tanesi sabit kaldı.'
  const diverged = covered > market.total / 2 && market.indexDay !== null &&
    Math.sign(market.indexDay) * (market.rising - market.falling) < 0
  return move + breadth + (diverged ? ' Endeks yönü ile payların çoğunluğunun yönü ayrıştı.' : '')
}

function closeAnswer(report: MonitorReport | undefined) {
  if (!report) return 'Kapanış sonuçları henüz kaydedilmedi.'
  const out = report.outcomes
  const count = (status: MonitorOutcome['status']) => out.filter(row => row.status === status).length
  return out.length + ' önerinin ' + out.filter(row => row.modelEntry !== null).length + ' tanesinde tetik gözlendi. ' +
    count('TARGET_SEEN') + ' hedef, ' + count('STOP_SEEN') + ' stop, ' + count('NO_TRIGGER') +
    ' tetiklenmeyen öneri ve ' + count('DATA_MISSING') + ' eksik kapanış verisi kaydedildi.'
}

function CandidateEvidence({ day, candidate }: { day: string; candidate: MonitorCandidate }) {
  const [state, setState] = useState<{ data?: AnalysisCandidateChart; error?: boolean }>()
  useEffect(() => {
    const abort = new AbortController()
    const params = new URLSearchParams({ date: day, symbol: candidate.symbol })
    void fetch(dailyAnalysisPath + '?' + params, { signal: AbortSignal.any([abort.signal, AbortSignal.timeout(30000)]) })
      .then(result => {
        if (!result.ok) throw new Error()
        return result.json() as Promise<AnalysisCandidateChart>
      }).then(data => { if (!abort.signal.aborted) setState({ data }) })
      .catch(() => { if (!abort.signal.aborted) setState({ error: true }) })
    return () => abort.abort()
  }, [day, candidate.symbol])
  return state?.data ? <CandidateChart candidate={candidate} data={state.data} /> :
    state?.error ? <p className="muted-text">Grafik kaynağına ulaşılamadı.</p> : <LoadingState text="Fiyat geçmişi ve KAP kayıtları alınıyor…" />
}

function ReportMessage({ report }: { report: MonitorReport }) {
  const market = report.marketContext?.market
  const title = report.kind === 'PREOPEN' ? 'Açılış öncesi' : report.kind === 'CLOSE' ? 'Kapanış' :
    report.kind === 'OPEN_SESSION' ? 'İlk seans taraması' : 'Tarama güncellemesi'
  return <article className="analysis-message">
    <header><h3>{title}</h3><time dateTime={report.publishedAt}>{timeText(report.publishedAt)}</time></header>
    {report.kind === 'CLOSE' ? <p>{closeAnswer(report)}</p> : <>
      <p>{report.activeCount} aktif aday · {report.coverage.evaluated}/{report.coverage.total} pay değerlendirildi.</p>
      {report.kind === 'PREOPEN' && <p>{market ? 'Osmanlı bülteni: ' + bulletinMarketLabels[market.direction] + '. ' +
        market.reasons.join(' ') : 'Açılış önü için doğrulanmış Osmanlı piyasa yorumu yok.'}</p>}
      {report.entries.length > 0 && <p><strong>Yeni aday</strong> {report.entries.map(row => row.symbol).join(', ')}</p>}
      {report.exits.map(row => <p key={row.symbol}><strong>{row.symbol} çıktı</strong> · {row.reason}</p>)}
      {report.financialUpdates?.map(row => <p key={row.symbol}><strong>{row.symbol} mali tablo</strong> · {row.previousScore} → {row.score} · {row.reason}</p>)}
      {report.bulletinUpdates?.map(row => <p key={row.symbol}><strong>{row.symbol} Osmanlı</strong> · {row.opinion} · {row.points > 0 ? '+' : ''}{row.points} puan</p>)}
      {report.disclosureUpdates?.map(row => <p key={row.id + row.symbol}><strong>{row.symbol} · {row.impact}</strong> · {row.reason}</p>)}
      {report.issuerUpdates?.map(row => <p key={row.symbol}><strong>{row.symbol} pay işlemi</strong> · Temel puan etkisi {row.points > 0 ? '+' : ''}{row.points}</p>)}
    </>}
  </article>
}

type Question = { text: string; answer: string }
const prompts = ['Piyasa nasıl kapandı?', 'Hangi sektör öne çıktı?', 'Adaylara ne oldu?', 'Yarın neyi izleyelim?']

function questionAnswer(question: string, view: DailyAnalysisView, candidates: MonitorCandidate[], closing?: MonitorReport) {
  const normalized = question.toLocaleLowerCase('tr-TR')
  const words = new Set(question.toUpperCase().match(/[A-Z0-9]+/g) ?? [])
  const candidate = candidates.find(row => words.has(row.symbol))
  if (candidate) {
    const result = closing?.outcomes.find(row => row.symbol === candidate.symbol)
    return candidate.symbol + ' · Birleşik puan ' + decimal(candidate.combinedScore) + '. ' + candidate.reasons.slice(0, 3).join(' ') +
      ' İzlenecek seviyeler: tetik ' + number(candidate.entry) + ', stop ' + number(candidate.stop) + ', hedef ' + number(candidate.target) +
      ' TL.' + (result ? ' Seans sonucu: ' + outcomeNames[result.status] + '.' : '')
  }
  const { market } = view
  if (/sektör|banka|sanayi/.test(normalized)) {
    const leaders = market?.sectors.filter(row => row.day !== null && row.covered / row.total >= 0.7).slice(0, 3)
    return leaders?.length ? 'Günlük medyan kapanış değişimine göre en üst sıralar: ' +
      leaders.map(row => row.sector + ' ' + change(row.day!) + ' (' + row.covered + '/' + row.total + ' pay)').join(', ') + '.' :
      'Sektörleri karşılaştırmak için yeterli kapanış kapsaması bekleniyor.'
  }
  if (/yarın|izleyelim|risk|senaryo/.test(normalized)) {
    return 'Sonraki seansta önce yükselişin hisselere yayılıp yayılmadığını ve öne çıkan sektörlerin gücünü koruyup korumadığını izle. ' +
      (candidates.length ? 'Adaylarda fiyatın kayıtlı tetiği ve stopu karşısındaki konumunu yeni KAP ve bülten bilgisiyle birlikte değerlendir.' :
        'Yeni aday oluşursa tetik, stop ve hedef seviyelerini birlikte incele.')
  }
  if (/gölge|s19|momentum|sıralama/.test(normalized)) {
    const first = market?.ranking.rows[0]
    return first ? 'Gölge sıralamasında ' + market!.ranking.eligible + ' pay ölçüldü. İlk sırada ' + first.symbol + ' var. ' +
      'Sıralama oynaklığı ve sektör gücünü hesaba katan 5, 20 ve 60 seanslık getirilerden hesaplanıyor.' :
      'Gölge sıralaması için kapanmış fiyat geçmişi toplanıyor.'
  }
  if (/aday|tetik|hedef|stop/.test(normalized)) return closeAnswer(closing)
  if (/piyasa|endeks|bist|genişlik|kapan/.test(normalized)) return marketAnswer(view)
  return 'Bu oturumda piyasa görünümü, sektörler, S19, aday sonuçları veya kayıtlı bir hisse kodu hakkında soru sorabilirsin.'
}

function ShadowTable({ rows }: { rows: ShadowRank[] }) {
  const candidates = rows.filter(row => row.baselineRank !== null)
  const list = [...rows.slice(0, 10), ...candidates.filter(row => row.rank > 10)]
  return <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Gölge mod sıralaması">
    <table className="fundamental-table analysis-ranks">
      <thead><tr><th scope="col">Pay</th><th scope="col">BIST sırası</th><th scope="col">Sektör sırası</th>
        <th scope="col">5 seans farkı</th><th scope="col">Aday sırası</th><th scope="col">Hacim puanı (Z)</th></tr></thead>
      <tbody>{list.map(row => <tr key={row.symbol}>
        <th scope="row"><Link className="text-link" to={'/hisse/' + row.symbol}>{row.symbol}</Link><span>{row.sector}</span></th>
        <td className="mono">{row.rank}</td><td className="mono">{row.sectorRank}/{row.sectorSize}</td>
        <td className={'mono ' + tone(row.excessWeek)}>{row.excessWeek > 0 ? '+' : ''}{decimal(row.excessWeek)} yp</td>
        <td className="mono">{row.baselineRank === null ? '—' : row.baselineRank + ' → ' + row.shadowCandidateRank}</td>
        <td className="mono">{row.volumeZ === null ? '—' : decimal(row.volumeZ)}</td>
      </tr>)}</tbody>
    </table>
  </div>
}

function SessionAnalysis({ view }: { view: DailyAnalysisView }) {
  const [selection, setSelection] = useState('')
  const [question, setQuestion] = useState('')
  const [messages, setMessages] = useState<Question[]>([])
  const candidates = collectCandidates(view.reports)
  const selected = candidates.find(item => item.symbol === selection) ?? candidates[0]
  const closing = view.reports.find(row => row.kind === 'CLOSE')
  const outcome = closing?.outcomes.find(row => row.symbol === selected?.symbol)
  const posts = view.reports.filter(report => report.kind !== 'SCAN' || updates(report))
  const market = view.market
  function ask(text: string) {
    if (!text.trim()) return
    setMessages(prev => [...prev, { text, answer: questionAnswer(text, view, candidates, closing) }])
    setQuestion('')
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    ask(question)
  }
  return <>
    <section className="panel analysis-conversation">
      <PanelHeading title="Seans sohbeti" description="Kayıtlı tarama ve kapanış verilerini sor." />
      <div className="analysis-body">
        <article className="analysis-message analysis-summary">
          <header><h3>Piyasa özeti</h3>{market && <time dateTime={market.observedAt}>{shortTime(market.observedAt)}</time>}</header>
          <p>{marketAnswer(view)}</p>
          {view.status === 'COLLECTING' && <small role="status">Kapanış fiyatları toplanıyor. {market ? market.checked + '/' + market.total + ' pay sorgulandı.' : ''}</small>}
          {view.status === 'UNAVAILABLE' && <small>Kapanış kaynağına ulaşılamadı. Sonraki kontrolde yeniden denenecek.</small>}
        </article>
        {posts.length > 0 && <details className="analysis-timeline" open={posts.length <= 5}>
          <summary>Seans akışı ({posts.length})</summary>
          <div>{posts.map(report => <ReportMessage key={report.id} report={report} />)}</div>
        </details>}
        <div className="analysis-answers" role="log" aria-label="Sorular ve cevaplar" aria-live="polite">
          {messages.map((message, i) => <div key={i}>
            <p className="analysis-question">{message.text}</p>
            <p className="analysis-message">{message.answer}</p>
          </div>)}
        </div>
        <div className="analysis-prompts">{prompts.map(prompt => <button className="button secondary small" type="button" key={prompt} onClick={() => ask(prompt)}>{prompt}</button>)}</div>
        <form className="analysis-composer" onSubmit={submit}>
          <input aria-label="Günlük analize sor" value={question} onChange={event => setQuestion(event.target.value)}
            maxLength={160} placeholder="Bir hisse kodu ya da seans hakkında soru yaz" />
          <button aria-label="Soruyu gönder" className="button primary" type="submit" disabled={!question.trim()}><Send size={15} /></button>
        </form>
      </div>
    </section>

    <section className="panel">
      <PanelHeading title="BIST 100 ve piyasa genişliği" description="borsapy · Aynı seansın doğrulanmış günlük mumları" />
      <div className="analysis-body">{market ? <>
        <MarketBreadth market={market} />
        {market.usdEquivalent && <p className="muted-text">USD eşdeğeri · XU100 / USDTRY ·
          {' '}1 seans {market.usdEquivalent.day === null ? '—' : change(market.usdEquivalent.day)} ·
          {' '}5 seans {market.usdEquivalent.week === null ? '—' : change(market.usdEquivalent.week)}.</p>}
      </> : <p className="muted-text">Bu seansın kapanış grafiği bekleniyor.</p>}</div>
    </section>

    {market && <section className="panel">
      <PanelHeading title="Sektör ısı haritası" description="Sektör paylarının medyan kapanış değişimi ve son 5 seansın BIST 100 farkı" />
      <div className="analysis-body"><SectorHeatmap market={market} /></div>
    </section>}

    {view.date && <ClosingReportFiles key={view.date} day={view.date} />}
    {view.brokerMail && <section className="panel">
      <PanelHeading title="BorsaDirekt KAP değerlendirmesi" description={view.brokerMail.checkedAt ?
        'Gmail kontrolü ' + shortTime(view.brokerMail.checkedAt) : undefined} />
      <div className="analysis-body">
        {view.disclosures?.length ? <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="BorsaDirekt KAP değerlendirmesi"><table className="fundamental-table">
          <thead><tr><th scope="col">Pay</th><th scope="col">Alınma</th><th scope="col">Yön</th><th scope="col">Gerekçe</th></tr></thead>
          <tbody>{view.disclosures.map(row => <tr key={row.id + row.symbol}>
            <th scope="row">{row.symbol}</th><td>{timeText(row.receivedAt)}</td><td>{row.impact}</td>
            <td>{row.reason} <a className="text-link" href={row.url} target="_blank" rel="noreferrer">KAP kaydı</a></td>
          </tr>)}</tbody>
        </table></div> : <p className="muted-text">{view.brokerMail.state === 'READY' ?
          'Seans için eşleşen KAP e-postası bulunamadı.' : 'Gmail kaynağındaki KAP iletileri kontrol ediliyor.'}</p>}
      </div>
    </section>}

    <section className="panel">
      <PanelHeading title="Aday grafiği" description={selected ? selected.name + (selected.sector ? ' · ' + selected.sector : '') : undefined}
        actions={selected && <Select label="Aday seç" value={selected.symbol} onChange={setSelection}
          options={candidates.map(row => ({ value: row.symbol, label: row.symbol }))} />} />
      <div className="analysis-body">
        {view.date && selected ? <>
          <div className="analysis-candidate-header">
            <span>{outcome ? outcomeNames[outcome.status] : 'Tetik, stop ve hedef seviyeleri'} · Birleşik {decimal(selected.combinedScore)}</span>
            <Link className="text-link" to={'/hisse/' + selected.symbol}>Hisse detayı <ArrowUpRight size={13} /></Link>
          </div>
          <CandidateEvidence key={selected.symbol} day={view.date} candidate={selected} />
          {selected.reasons.length > 0 && <details><summary>Aday gerekçesi</summary><ul>{selected.reasons.map((reason, i) => <li key={i}>{reason}</li>)}</ul></details>}
        </> : <p className="muted-text">Bu seansın kayıtlarında aday bulunmuyor.</p>}
      </div>
    </section>

    <section className="panel">
      <PanelHeading title="S19 gölge sıralaması" description={market ?
        market.ranking.eligible + '/' + market.total + ' pay · ' + market.ranking.version + ' · Kapanış verisi' : undefined} />
      <div className="analysis-body">
        {view.preopenComparison && view.preopenComparison.rows.length > 0 && <details>
          <summary>Açılış öncesi karşılaştırma · {dateText(view.preopenComparison.dataDate)} kapanışı</summary>
          <ShadowTable rows={view.preopenComparison.rows} />
        </details>}
        {market?.ranking.rows.length ? <>
          <p className="muted-text">5, 20 ve 60 seansın BIST 100 üzeri getirisi oynaklık ve sektör medyanıyla düzeltilir. Sıralamada 20 seanslık medyan günlük işlem tutarı en az 5 milyon TL olan paylar yer alır. Aday sütunu, fiyat geçmişi yeterli adayların puan sırası ile kapanıştaki gölge sırasını karşılaştırır.</p>
          <ShadowTable rows={market.ranking.rows} />
        </> : <p className="muted-text">Ortak, kapanmış fiyat geçmişi bekleniyor.</p>}
      </div>
    </section>
  </>
}

export function DailyAnalysis() {
  const [day, setDay] = useState('')
  const { view, error } = useDailyData(day)
  return <div className="page-stack daily-analysis-page">
    <PageHeader title="Günlük Analiz" description="Piyasa, sektörler ve adayların seans boyunca nasıl değiştiğini incele."
      actions={view && view.dates.length > 0 && <Select label="Seans seç" value={view.date ?? ''} onChange={setDay}
        options={view.dates.map(value => ({ value, label: dateText(value) }))} />} />
    {error && <p className="notice tone-orange" role="status">Günlük analiz kaynağına ulaşılamıyor. Bağlantı yeniden deneniyor.</p>}
    {view?.date ? <SessionAnalysis key={view.date} view={view} /> :
      view ? <section className="panel"><EmptyState title="Henüz seans kaydı yok" icon={BarChart3} /></section> :
        !error && <section className="panel"><LoadingState text="Seans kayıtları yükleniyor…" /></section>}
  </div>
}
