import { Bookmark, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { bist100PilotSymbols } from '../../shared/bist100'
import { borsapyPath } from '../../shared/borsapy'
import type { BorsapyCatalog } from '../../shared/borsapy'
import { EmptyState, Field, NameDialog, PageHeader, PanelHeading, PeriodToggle, Select } from '../components/ui'
import type { Period } from '../data/types'
import { isWatchSymbol } from '../data/watchlists'
import { useWorkspace } from '../workspace'

export function Watchlist() {
  const { watchlists, activeWatchlist, setWatchlistId, addWatchlist, setWatchMembership, watchlistsSaved } = useWorkspace()
  const [period, setPeriod] = useState<Period>('daily')
  const [creating, setCreating] = useState(false)
  const [selection, setSelection] = useState('')
  const [universe, setUniverse] = useState<string[]>(bist100PilotSymbols)

  useEffect(() => {
    const controller = new AbortController()
    fetch(borsapyPath + '?view=catalog', { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(45_000)]) })
      .then(response => response.ok ? response.json() as Promise<BorsapyCatalog> : undefined)
      .then(catalog => {
        if (controller.signal.aborted || !Array.isArray(catalog?.members) || !Array.isArray(catalog?.all)) return
        const symbols = [...new Set([...catalog.members, ...catalog.all])].filter(isWatchSymbol)
        if (symbols.length) setUniverse(symbols)
      }).catch(() => {})
    return () => controller.abort()
  }, [])

  const members = new Set(activeWatchlist.symbols)
  const adding = universe.filter(symbol => !members.has(symbol)).sort()
  const entry = selection.trim().toUpperCase()
  const canAdd = adding.includes(entry)
  const frame = period === 'daily' ? '1d' : '1w'
  const remove = (symbol: string) => setWatchMembership(symbol, false)

  return (
    <div className="page-stack">
      <PageHeader title="İzleme Listem" description="Takip ettiğin hisselerin günlük ve haftalık mumlarını incele."
        actions={<><PeriodToggle value={period} onChange={setPeriod} />
          <button type="button" className="button primary" onClick={() => setCreating(true)}><Plus size={17} /> Yeni liste</button></>} />
      {!watchlistsSaved && <p className="notice tone-orange" role="status">Tarayıcı listeyi kaydedemedi. Değişiklikler bu oturumda kullanılabilir.</p>}
      <section className="panel watch-controls">
        <div className="watch-list-chooser">
          <Field label="İzleme listesi"><Select value={activeWatchlist.id} options={watchlists.map(list => ({ value: list.id, label: `${list.name} (${list.symbols.length})` }))}
            onChange={id => { setWatchlistId(id); setSelection('') }} /></Field>
        </div>
        <form className="watch-add" onSubmit={event => {
          event.preventDefault()
          if (canAdd) { setWatchMembership(entry, true); setSelection('') }
        }}>
          <Field label="Listeye hisse ekle">
            <input list="watchlist-symbols" aria-label="Listeye hisse ekle" value={selection} placeholder="Hisse kodu" maxLength={16}
              autoComplete="off" onChange={event => setSelection(event.target.value)} />
            <datalist id="watchlist-symbols">{adding.map(symbol => <option key={symbol} value={symbol} />)}</datalist>
          </Field>
          <button type="submit" className="button secondary" disabled={!canAdd}><Plus size={16} /> Ekle</button>
        </form>
      </section>
      <section className="panel" aria-label="Kişisel izleme listesi">
        <PanelHeading title={activeWatchlist.name} description={activeWatchlist.symbols.length + ' izlenen hisse'}
          actions={<Link className="text-link" to="/">Otomatik taramayı aç</Link>} />
        {activeWatchlist.symbols.length ? (
          <ul className="watch-offline-list">
            {activeWatchlist.symbols.map(symbol => {
              const path = '/fiyatlar?' + new URLSearchParams({ symbol, frame }).toString()
              return <li key={symbol}>
                <Link className="ticker-link" to={path} aria-label={symbol + ' ' + (period === 'daily' ? 'günlük' : 'haftalık') + ' fiyatları'}>
                  <span className="ticker-mark tone-teal" aria-hidden="true">{symbol.slice(0, 2)}</span>
                  <span><strong>{symbol}</strong><small>{period === 'daily' ? 'Günlük fiyatları aç' : 'Haftalık fiyatları aç'}</small></span>
                </Link>
                <button type="button" className="icon-button danger-button" aria-label={symbol + ' listeden çıkar'} onClick={() => remove(symbol)}>
                  <Trash2 size={17} /></button>
              </li>
            })}
          </ul>
        ) : <EmptyState icon={Bookmark} title="Bu izleme listesi boş"
          description="Takip etmek istediğin bir hisseyi ekleyebilirsin." tone="blue" />}
      </section>
      {creating && <NameDialog title="Yeni izleme listesi" label="Liste adı" placeholder="Örn. Haftalık takip"
        submitLabel="Liste oluştur" onSave={addWatchlist} onClose={() => setCreating(false)} />}
    </div>
  )
}
