import { connectionGroups, defaultMatriksPort, newsTokenNames } from '../../shared/connections.ts'
import type { ConnectionField, ConnectionId, ConnectionSummary } from '../../shared/connections.ts'
import { validBurkutKey } from '../bist/burkut-eod.ts'
import { validDataCedarKey } from '../bist/datacedar.ts'
import { validEodToken } from '../bist/eod-prices.ts'
import { bulletinMailbox } from '../bulletins/config.ts'
import { parseSources } from '../news/provider.ts'
import { matriksPort } from './matriks.ts'
import type { ConnectionEnvironment, ConnectionValues } from './store.ts'

const newsProperties = new Set([
  'id', 'name', 'kind', 'url', 'usageReference', 'linkHosts', 'contractReference', 'tokenEnv',
  'requestsPerDay', 'intervalMs', 'spacingMs', 'historyDays', 'delaySeconds',
])
const newsLinks = new Set(['url', 'usageReference', 'contractReference'])
const email = /^[a-z0-9.!#$%&'*+/=?^_{}|~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i
const serverName = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/i

export class ConnectionInputError extends Error {}

export function httpsConnection(value?: string) {
  try {
    const url = new URL(value ?? '')
    return url.protocol === 'https:' && url.hostname && !url.username && !url.password && !url.search && !url.hash ? url : undefined
  } catch { return undefined }
}

export function postgresConnection(value?: string) {
  try {
    const url = new URL(value ?? '')
    return ['postgresql:', 'postgres:'].includes(url.protocol) && url.hostname && url.pathname.length > 1 && !url.hash
  } catch { return false }
}

export const telegramToken = (value?: string) => Boolean(value && /^\d{5,20}:[A-Za-z0-9_-]{20,150}$/.test(value))
export const telegramChat = (value?: string) => Boolean(value && /^(?:-?[1-9]\d{0,19}|@[A-Za-z0-9_]{4,32})$/.test(value))

function readNews(text: string | undefined, strict = false) {
  if (!text) return undefined
  try {
    const input: unknown = JSON.parse(text)
    if (!Array.isArray(input) || input.length < 1 || input.length > 10) throw new Error()
    return input.map((row) => {
      if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error()
      const output: Record<string, unknown> = {}
      for (const [key, value] of Object.entries(row)) {
        if (!newsProperties.has(key) || (newsLinks.has(key) && (typeof value !== 'string' || !httpsConnection(value))) ||
          (key === 'linkHosts' && (!Array.isArray(value) || value.length > 30 ||
            !value.every((host) => typeof host === 'string' && /^[a-z0-9.-]+(?::\d{1,5})?$/.test(host)))) ||
          (key !== 'linkHosts' && typeof value !== 'string' && typeof value !== 'number')) {
          if (strict) throw new Error()
        } else output[key] = value
      }
      return output
    })
  } catch {
    if (strict) throw new ConnectionInputError('Haber/KAP kaynakları belgelenen JSON dizi biçiminde olmalı.')
    return undefined
  }
}

export function effectiveConnections(base: ConnectionEnvironment, values: ConnectionValues): ConnectionEnvironment {
  const env = { ...base }
  for (const [key, value] of Object.entries(values)) env[key] = value ?? undefined
  if (!env.MATRIKS_IQ_PORT?.trim()) env.MATRIKS_IQ_PORT = String(defaultMatriksPort)
  if (!env.BIST_BULLETIN_IMAP_HOST &&
    (env.BIST_BULLETIN_IMAP_USER || env.BIST_BULLETIN_IMAP_PASSWORD || env.BIST_BULLETIN_OSMANLI_FROM)) {
    env.BIST_BULLETIN_IMAP_HOST = 'imap.gmail.com'
  }
  return env
}

function validateField(field: ConnectionField, input: unknown): string | null {
  if (input === null) return null
  if (typeof input !== 'string' || input.length > (field.kind === 'multiline' ? 40_000 : 2048) ||
    (field.kind !== 'multiline' && /[\r\n\u0000]/.test(input))) throw new ConnectionInputError(field.label + ' biçimi geçersiz.')
  const value = input.trim()
  if (!value) return null
  const key = field.key
  if (field.kind === 'url' && !httpsConnection(value)) {
    throw new ConnectionInputError(field.label + ' için kimlik bilgisi ve sorgu parametresi içermeyen bir HTTPS adresi gir.')
  }
  if (field.kind === 'number') {
    const max = key === 'BIST_REQUESTS_PER_DAY' ? 1_000_000 : 65_535
    if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > max) {
      throw new ConnectionInputError(field.label + ' 1 ile ' + max + ' arasında olmalı.')
    }
  }
  if (key === 'TELEGRAM_BOT_TOKEN' && !telegramToken(value)) throw new ConnectionInputError('Telegram bot tokenı biçimi geçersiz.')
  if (key === 'TELEGRAM_CHAT_ID' && !telegramChat(value)) throw new ConnectionInputError('Sohbet kimliği sayı veya @kanaladi biçiminde olmalı.')
  if (key === 'DATABASE_URL' && !postgresConnection(value)) throw new ConnectionInputError('PostgreSQL bağlantı adresi geçersiz.')
  if (key === 'BIST_EODHD_API_KEY' && !validEodToken(value)) throw new ConnectionInputError('EODHD API anahtarının biçimi geçersiz.')
  if (key === 'BIST_BURKUT_API_KEY' && !validBurkutKey(value)) throw new ConnectionInputError('Bürküt API anahtarının biçimi geçersiz.')
  if (key === 'BIST_DATACEDAR_API_KEY' && !validDataCedarKey(value)) throw new ConnectionInputError('DataCedar API anahtarının biçimi geçersiz.')
  if ((key.endsWith('_FROM') || key === 'BIST_BULLETIN_IMAP_USER') && !email.test(value)) {
    throw new ConnectionInputError(field.label + ' için tam e-posta adresini gir.')
  }
  if ((key.endsWith('_HOST') && !serverName.test(value)) || (key.endsWith('_SUBJECT') && value.length > 120)) {
    throw new ConnectionInputError(field.label + ' biçimi geçersiz.')
  }
  if (key.endsWith('_PDF_HOST') && !/\.[a-z][a-z0-9-]*$/i.test(value)) throw new ConnectionInputError('PDF alan adı geçersiz.')
  if (key === 'BIST_SOURCE_ID' && !/^[a-zA-Z0-9][a-zA-Z0-9 ._-]{0,63}$/.test(value)) {
    throw new ConnectionInputError('Sağlayıcı adı en fazla 64 karakter olmalı.')
  }
  return key === 'BIST_NEWS_SOURCES' ? JSON.stringify(readNews(value, true)) : value
}

function ensureCredentialBinding(
  id: ConnectionId, before: ConnectionEnvironment, after: ConnectionEnvironment, changes: ConnectionValues,
) {
  const binding: Partial<Record<ConnectionId, [string, string[]]>> = {
    gmail: ['BIST_BULLETIN_IMAP_PASSWORD', ['BIST_BULLETIN_IMAP_HOST', 'BIST_BULLETIN_IMAP_PORT', 'BIST_BULLETIN_IMAP_USER']],
    bist: ['BIST_API_TOKEN', ['BIST_SOURCE_URL']],
    fundamental: ['BIST_FUNDAMENTAL_TOKEN', ['BIST_FUNDAMENTAL_SOURCE_URL']],
  }
  const rule = binding[id]
  if (rule && after[rule[0]] && !Object.hasOwn(changes, rule[0]) && rule[1].some((key) => before[key] !== after[key])) {
    throw new ConnectionInputError('Bağlantı adresi veya hesap değiştiğinde anahtarı ya da parolayı yeniden gir.')
  }
  if (id === 'news') {
    const previous = readNews(before.BIST_NEWS_SOURCES) ?? []
    for (const source of readNews(after.BIST_NEWS_SOURCES) ?? []) {
      if (typeof source.tokenEnv !== 'string' || !after[source.tokenEnv] || Object.hasOwn(changes, source.tokenEnv)) continue
      if (!previous.some(({ tokenEnv, url }) => tokenEnv === source.tokenEnv && url === source.url)) {
        throw new ConnectionInputError('Adres değişen haber/KAP kaynağının tokenını yeniden gir.')
      }
    }
  }
}

export function connectionChange(id: ConnectionId, input: unknown, base: ConnectionEnvironment, current: ConnectionValues) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ConnectionInputError('Bağlantı ayarları geçersiz.')
  const fields: readonly ConnectionField[] = connectionGroups[id].fields
  const entries = Object.entries(input)
  const changes: ConnectionValues = {}
  for (const field of fields) {
    if (Object.hasOwn(input, field.key)) changes[field.key] = validateField(field, (input as Record<string, unknown>)[field.key])
  }
  const before = effectiveConnections(base, current)
  const candidate: ConnectionValues = { ...current, ...changes }
  const after = effectiveConnections(base, candidate)
  const tokenFields = id === 'news' ? newsTokenNames(after.BIST_NEWS_SOURCES) : []
  const oldTokens = id === 'news' ? newsTokenNames(before.BIST_NEWS_SOURCES) : []
  for (const [key, value] of entries) {
    if (Object.hasOwn(changes, key)) continue
    if (!tokenFields.includes(key)) throw new ConnectionInputError('Tanımsız ayar alanı.')
    changes[key] = validateField({ key, label: 'Haber/KAP tokenı', kind: 'secret' }, value)
  }
  for (const token of oldTokens) {
    if (!tokenFields.includes(token) && Object.hasOwn(candidate, token)) changes[token] = null
  }
  Object.assign(candidate, changes)
  const env = effectiveConnections(base, candidate)
  ensureCredentialBinding(id, before, env, changes)
  return { values: candidate, env }
}

export function connectionConfigured(id: ConnectionId, env: ConnectionEnvironment) {
  switch (id) {
    case 'burkut': return validBurkutKey(env.BIST_BURKUT_API_KEY)
    case 'datacedar': return validDataCedarKey(env.BIST_DATACEDAR_API_KEY)
    case 'telegram': return telegramToken(env.TELEGRAM_BOT_TOKEN) && telegramChat(env.TELEGRAM_CHAT_ID)
    case 'gmail': return typeof bulletinMailbox(env) !== 'string'
    case 'eodhd': return validEodToken(env.BIST_EODHD_API_KEY)
    case 'postgres': return Boolean(postgresConnection(env.DATABASE_URL))
    case 'bist': return Boolean(env.BIST_SOURCE_ID && httpsConnection(env.BIST_SOURCE_URL) &&
      httpsConnection(env.BIST_USAGE_REFERENCE) && httpsConnection(env.BIST_CALENDAR_REFERENCE) && Number(env.BIST_REQUESTS_PER_DAY) > 0)
    case 'news': return parseSources(env).every(({ source }) => Boolean(source))
    case 'fundamental': return Boolean(env.BIST_FUNDAMENTAL_SNAPSHOT_DIR ||
      (httpsConnection(env.BIST_FUNDAMENTAL_SOURCE_URL) && httpsConnection(env.BIST_FUNDAMENTAL_USAGE_REFERENCE)))
    case 'history': return Boolean(env.BIST_BACKTEST_HISTORY_FILE)
    case 'matriks': return matriksPort(env.MATRIKS_IQ_PORT) !== undefined
  }
}

export function publicConnection(id: ConnectionId, env: ConnectionEnvironment): ConnectionSummary {
  const values: Record<string, string> = {}
  const secrets: string[] = []
  for (const field of connectionGroups[id].fields as ConnectionField[]) {
    const value = env[field.key]
    if (!value) continue
    if (field.kind === 'secret') secrets.push(field.key)
    else if (field.key === 'BIST_NEWS_SOURCES') {
      const sources = readNews(value)
      if (sources) values[field.key] = JSON.stringify(sources, null, 2)
    } else if (field.kind !== 'url' || httpsConnection(value)) values[field.key] = value
  }
  if (id === 'news') for (const name of newsTokenNames(values.BIST_NEWS_SOURCES)) if (env[name]) secrets.push(name)
  return { values, secrets, configured: connectionConfigured(id, env) }
}
