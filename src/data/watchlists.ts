import { useEffect, useRef, useState } from 'react'

export interface Watchlist {
  id: string
  name: string
  symbols: string[]
}

const initialWatchlist: Watchlist = { id: 'main', name: 'Takip listem', symbols: [] }
const prefix = 'memobot.hisse.watchlists.v1/'
export const isWatchSymbol = (value: unknown): value is string => typeof value === 'string' && /^[A-Z0-9]{1,16}$/.test(value)
const nameKey = (name: string) => name.trim().normalize('NFC').toLocaleLowerCase('tr-TR')
const listId = (name: string) => 'list-' + new URLSearchParams({ n: nameKey(name) }).toString().slice(2)

function readRecords() {
  try {
    const records = new Map<string, string>()
    const storage = window.localStorage
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i)
      if (!key?.startsWith(prefix)) continue
      const value = storage.getItem(key)
      if (value !== null) records.set(key.slice(prefix.length), value)
    }
    return records
  } catch {
    return undefined
  }
}

function unpack(records: Map<string, string>) {
  const main = { ...initialWatchlist, symbols: [...initialWatchlist.symbols] }
  const byId = new Map<string, Watchlist>([[main.id, main]])
  for (const [key, name] of records) {
    if (!key.startsWith('list/') || !name.trim() || name.length > 42) continue
    const id = key.slice(5)
    if (id === listId(name) && nameKey(name) !== nameKey(main.name)) byId.set(id, { id, name, symbols: [] })
  }
  for (const [key, value] of records) {
    const [type, id, symbol, extra] = key.split('/')
    if (type !== 'member' || extra !== undefined || !isWatchSymbol(symbol)) continue
    const list = byId.get(id)
    if (!list) continue
    if (value === '1' && !list.symbols.includes(symbol)) list.symbols.push(symbol)
    if (value === '0') list.symbols = list.symbols.filter(item => item !== symbol)
  }
  const custom = [...byId.values()].filter(list => list.id !== main.id).sort((a, b) => a.name.localeCompare(b.name, 'tr'))
  return { watchlists: [main, ...custom], activeWatchlist: byId.get(records.get('selected') ?? '') ?? main }
}

export function useWatchlists() {
  const [store] = useState(() => ({ records: readRecords() ?? new Map<string, string>(), unsaved: new Map<string, string>() }))
  const [state, setState] = useState(() => unpack(store.records))
  const current = useRef(state)

  function refresh() {
    store.records = readRecords() ?? store.records
    for (const [key, value] of store.unsaved) store.records.set(key, value)
    current.current = unpack(store.records)
    setState(current.current)
  }

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith(prefix)) refresh()
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [store])

  function save(fields: [string, string][]) {
    // Each membership has its own key so two tabs editing different symbols cannot overwrite each other.
    for (const [key, value] of fields) {
      store.records.set(key, value)
      store.unsaved.set(key, value)
    }
    try {
      for (const [key, value] of store.unsaved) {
        window.localStorage.setItem(prefix + key, value)
        store.unsaved.delete(key)
      }
    } catch {
      // Keep edits available in this session and retry them with the next change.
    }
    refresh()
  }

  function setWatchlistId(id: string) {
    if (current.current.watchlists.some(list => list.id === id)) save([['selected', id]])
  }

  function addWatchlist(value: string) {
    const name = value.trim()
    if (!name || name.length > 42) return 'Liste adı 1–42 karakter olmalı.'
    if (current.current.watchlists.some(list => nameKey(list.name) === nameKey(name))) return 'Bu adla bir izleme listeniz var.'
    const id = listId(name)
    save([['list/' + id, name], ['selected', id]])
    return ''
  }

  function setMembership(symbol: string, included: boolean) {
    if (!isWatchSymbol(symbol)) return
    save([['member/' + current.current.activeWatchlist.id + '/' + symbol, included ? '1' : '0']])
  }

  function toggleMembership(symbol: string) {
    const included = !current.current.activeWatchlist.symbols.includes(symbol)
    setMembership(symbol, included)
    return included
  }

  return { ...state, setWatchlistId, addWatchlist, setMembership, toggleMembership, saved: store.unsaved.size === 0 }
}
