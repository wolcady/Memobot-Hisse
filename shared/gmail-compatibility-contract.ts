/**
 * V6-REP-005 — Gmail uyumluluğu (Master Plan s.40)
 *
 * Plan kapsamı birebir: "Mevcut Gmail analiz otomasyonu ile uyumluluk testleri; örnek rapor
 * fixture, arşiv ve aynı gün tekrar gönderim idempotency."
 *
 * Bu modül V5'in zaten çalışan Gmail otomasyonunu (server/report/smtp.ts ve
 * server/report/runtime.ts) HİÇ DEĞİŞTİRMEZ. Yalnız o otomasyonun kendi kurallarını yapısal
 * değişmezler haline getirir ve bir fixture üzerinde doğrular:
 *
 * - `assertGmailMailboxEligible` — runtime.ts'in kendi kapısı: host tam olarak imap.gmail.com,
 *   kullanıcı gmail.com adresi. Başka bir sağlayıcıya gönderim yolu yok.
 * - `assertGmailMessageCompatible` — smtp.ts'in kendi deterministik mesaj sözleşmesi: gün
 *   başına sabit messageId, sabit konu, tam iki ek (json + markdown) ve sabit dosya adı /
 *   contentType. Gmail analiz otomasyonu bu alanlara göre ayrıştırdığı için hiçbiri serbest
 *   değildir.
 * - `assertDeliveryHistoryIdempotent` — "aynı gün tekrar gönderim idempotency": runtime.ts'in
 *   claim'i (`UPDATE ... SET state='SENDING' WHERE day=? AND state IN ('PENDING','RETRY')`)
 *   SENT bir günü hiçbir zaman yeniden talep edemez. SENT terminaldir.
 * - `assertArchiveRetainsOneRowPerDay` — "arşiv": runtime.ts'in `INSERT OR IGNORE` disiplini;
 *   bir gün için ikinci bir arşiv satırı olamaz.
 * - `assertV5CombinedReportUnmodified` — birleşik raporun kendi kimliği
 *   (memobot_bist_us_daily_v1, schema_version 3) değişmeden geçer; REP-001'in schema 2 BIST
 *   gövdesi için yaptığının birleşik rapor karşılığı.
 *
 * V6-XPH-0004 çözümü: bulgunun kendi retest_plan'i ("REP-001 ve REP-005: US-only holiday,
 * >50 orders, frozen historical fixture, Gmail idempotency") dört senaryo adlandırır ve
 * dördü de fixture tabanlıdır — REP-005'in kendi kapsamı da zaten "örnek rapor fixture" der.
 * REP-001 bunlardan yalnız gross/net ve holiday/partial coverage'ı yapısal hale getirmişti;
 * kalan üçü (US-only holiday beyanı, >50 emir kapsamı, dondurulmuş tarihsel fixture) ve Gmail
 * idempotency burada tamamlanır:
 * - `assertUsOnlyHolidayConsistent` — BIST seansı açıkken ABD tatilse, birleşik rapor ABD
 *   bölümünü HOLIDAY olarak beyan etmek zorundadır; eksik kayıt sıfır/başarı sayılamaz
 *   (bulgunun kendi temporary_mitigation'ı).
 * - `assertOrderScopeDisclosed` — server/us/closing-report.ts'in belgelenmiş
 *   "latest 50 local orders; gross USD, not net account PnL" kapsamı: yerel emir sayısı 50'yi
 *   aştığında kesme açıkça beyan edilmek zorundadır, sessizce tam kabul edilemez.
 * - `assertFrozenFixtureUnchanged` — dondurulmuş tarihsel fixture'ın digest'i ile üretilen
 *   V5 gövdesinin digest'i birebir eşleşmelidir.
 *
 * Hiçbir runtime/order/risk-gate/aktivasyon değişikliği yok; hiçbir SMTP/IMAP bağlantısı
 * kurulmaz, hiçbir e-posta gönderilmez; yeni bağımlılık yok (node:crypto stdlib, V6-LRN-001'in
 * learning-event-contract.ts'i de kullanıyor).
 */

import { createHash } from 'node:crypto'
import type { SessionCoverage, ReturnScope } from './daily-report-contract.ts'

export type { SessionCoverage, ReturnScope }

// --- V5 birleşik rapor kimliği (server/report/runtime.ts) ------------------------------------

export const v5CombinedReportType = 'memobot_bist_us_daily_v1' as const
export const v5CombinedSchemaVersion = 3 as const

export interface V5CombinedReportBody {
  report_type: string
  schema_version: number
  [key: string]: unknown
}

/**
 * REP-001'in `assertV5ReportUnmodified`'ının (schema 2 BIST gövdesi) birleşik rapor karşılığı:
 * yalnız kimlik alanlarını doğrular, gövdeyi aynen geçirir, hiçbir alanı yeniden hesaplamaz.
 */
export function assertV5CombinedReportUnmodified(report: V5CombinedReportBody): void {
  if (report.report_type !== v5CombinedReportType) {
    throw new Error(
      `v5 combined report_type changed: expected ${v5CombinedReportType}, got ${report.report_type}`,
    )
  }
  if (report.schema_version !== v5CombinedSchemaVersion) {
    throw new Error(
      `v5 combined schema_version changed: expected ${v5CombinedSchemaVersion}, got ${report.schema_version}`,
    )
  }
}

// --- Gmail posta kutusu ve mesaj uyumluluğu (smtp.ts / runtime.ts) ---------------------------

/** runtime.ts'in kendi kapısı: yalnız bu host kabul edilir. */
export const gmailImapHost = 'imap.gmail.com' as const

/** runtime.ts'in kendi kullanıcı kalıbı, birebir. */
const GMAIL_USER_PATTERN = /^[A-Z0-9.!#$%&'*+/=?^_{}|~-]+@gmail\.com$/i

export interface GmailMailboxConfig {
  host: string
  user: string
}

export function assertGmailMailboxEligible(config: GmailMailboxConfig): void {
  if (config.host.toLowerCase() !== gmailImapHost) {
    throw new Error(`gmail automation requires ${gmailImapHost}, got ${config.host}`)
  }
  if (!GMAIL_USER_PATTERN.test(config.user)) {
    throw new Error('gmail automation requires a gmail.com mailbox user')
  }
}

/** smtp.ts `reportNames(day)` birebir. */
export function reportAttachmentNames(day: string): { json: string; markdown: string } {
  const base = 'memobot_hisse_gunluk_' + day
  return { json: base + '.json', markdown: base + '.md' }
}

/** smtp.ts `reportMessage` birebir: gün başına deterministik, tahmin edilebilir messageId. */
export function expectedMessageId(day: string): string {
  return '<memobot-hisse-' + day + '@memobot.local>'
}

/** smtp.ts `reportMessage` birebir. */
export function expectedSubject(day: string): string {
  return 'MemoBot Hisse Günlük Strateji Raporu | ' + day
}

export const jsonAttachmentContentType = 'application/json' as const
export const markdownAttachmentContentType = 'text/markdown; charset=utf-8' as const

export interface ReportAttachment {
  filename: string
  contentType: string
}

export interface GmailReportMessage {
  subject: string
  messageId: string
  attachments: ReportAttachment[]
}

/**
 * Gmail analiz otomasyonu mesajı konu, messageId ve iki ekin adı/tipine göre ayrıştırır;
 * bu alanların hiçbiri serbest değildir. Aynı gün için üretilen her mesaj aynı messageId'yi
 * taşır — idempotency'nin Gmail tarafındaki ayağı budur.
 */
export function assertGmailMessageCompatible(message: GmailReportMessage, day: string): void {
  if (message.messageId !== expectedMessageId(day)) {
    throw new Error(`gmail messageId must be deterministic for ${day}`)
  }
  if (message.subject !== expectedSubject(day)) {
    throw new Error(`gmail subject changed for ${day}`)
  }
  if (message.attachments.length !== 2) {
    throw new Error(`gmail report requires exactly 2 attachments, got ${message.attachments.length}`)
  }
  const names = reportAttachmentNames(day)
  const json = message.attachments.find((a) => a.filename === names.json)
  const markdown = message.attachments.find((a) => a.filename === names.markdown)
  if (!json) throw new Error(`gmail report is missing attachment ${names.json}`)
  if (!markdown) throw new Error(`gmail report is missing attachment ${names.markdown}`)
  if (json.contentType !== jsonAttachmentContentType) {
    throw new Error(`gmail json attachment contentType changed for ${day}`)
  }
  if (markdown.contentType !== markdownAttachmentContentType) {
    throw new Error(`gmail markdown attachment contentType changed for ${day}`)
  }
}

// --- Aynı gün tekrar gönderim idempotency (runtime.ts durum makinesi) ------------------------

/** runtime.ts'in `reports.state` sütununun kendi değerleri, birebir. */
export type DeliveryState = 'PENDING' | 'WAITING' | 'SENDING' | 'SENT' | 'RETRY'

/** runtime.ts'in claim koşulu: yalnız bu durumlardan SENDING'e geçilebilir. */
const CLAIMABLE_STATES: readonly DeliveryState[] = ['PENDING', 'RETRY']

export interface DeliveryAttempt {
  attempt: number
  observedAt: string
  state: DeliveryState
}

export interface DailyDeliveryHistory {
  day: string
  attempts: DeliveryAttempt[]
}

/**
 * "aynı gün tekrar gönderim idempotency": SENT terminaldir — runtime.ts'in claim'i
 * (`state IN ('PENDING','RETRY')`) SENT bir günü hiçbir zaman eşleştiremez, dolayısıyla ikinci
 * bir gönderim olamaz. SENDING yalnız PENDING/RETRY sonrası gelebilir; WAITING yalnız ABD
 * kapanışını bekleyen ara durumdur ve doğrudan SENDING'e geçemez.
 */
export function assertDeliveryHistoryIdempotent(history: DailyDeliveryHistory): void {
  if (!history.day.trim()) throw new Error('delivery history requires a day')
  if (history.attempts.length === 0) {
    throw new Error(`delivery history for ${history.day} requires at least one attempt`)
  }
  let previous: DeliveryAttempt | null = null
  for (const attempt of history.attempts) {
    if (!Number.isInteger(attempt.attempt) || attempt.attempt < 1) {
      throw new Error(`delivery attempt numbers must be positive integers for ${history.day}`)
    }
    if (!Number.isFinite(Date.parse(attempt.observedAt))) {
      throw new Error(`delivery attempt ${attempt.attempt} has an invalid observedAt`)
    }
    if (previous) {
      if (attempt.attempt !== previous.attempt + 1) {
        throw new Error(`delivery attempt numbers must be strictly increasing for ${history.day}`)
      }
      if (previous.state === 'SENT') {
        throw new Error(`same-day resend blocked: no attempt may follow SENT for ${history.day}`)
      }
      if (attempt.state === 'SENDING' && !CLAIMABLE_STATES.includes(previous.state)) {
        throw new Error(
          `SENDING may only be claimed from PENDING or RETRY, not ${previous.state}, for ${history.day}`,
        )
      }
    } else if (attempt.state === 'SENDING' || attempt.state === 'SENT') {
      throw new Error(`delivery history for ${history.day} cannot begin in ${attempt.state}`)
    }
    previous = attempt
  }
}

// --- Arşiv (runtime.ts INSERT OR IGNORE) -----------------------------------------------------

export interface ArchiveRow {
  day: string
  reportDigest: string
}

/** "arşiv": gün başına tek satır; ikinci bir satır sessizce eklenemez. */
export function assertArchiveRetainsOneRowPerDay(rows: readonly ArchiveRow[]): void {
  const seen = new Set<string>()
  for (const row of rows) {
    if (!row.day.trim()) throw new Error('archive row requires a day')
    if (!row.reportDigest.trim()) throw new Error(`archive row ${row.day} requires a reportDigest`)
    if (seen.has(row.day)) throw new Error(`archive already holds a row for ${row.day}`)
    seen.add(row.day)
  }
}

// --- V6-XPH-0004: US-only holiday, >50 orders, frozen fixture --------------------------------

export interface UsHolidayDeclaration {
  bistCoverage: SessionCoverage
  usCoverage: SessionCoverage
  /** Birleşik raporun US/OPTIONS bölümünün beyan ettiği durum. */
  usSectionState: string
  /** ABD tarafında kayıtlı işlem sayısı; tatil seansında sıfırdan farklı olamaz. */
  usTradeRecordCount: number
}

/**
 * "US-only holiday": BIST seansı açıkken ABD tatilse, birleşik rapor ABD bölümünü açıkça
 * HOLIDAY beyan etmek zorundadır — UNAVAILABLE'a düşürülemez, sıfır işlem "başarılı seans"
 * gibi gösterilemez (V6-XPH-0004 temporary_mitigation: "eksik kayıtlar sıfır/başarı kabul
 * edilmez").
 */
export function assertUsOnlyHolidayConsistent(declaration: UsHolidayDeclaration): void {
  const { bistCoverage, usCoverage, usSectionState, usTradeRecordCount } = declaration
  if (!Number.isInteger(usTradeRecordCount) || usTradeRecordCount < 0) {
    throw new Error('usTradeRecordCount must be a non-negative integer')
  }
  if (usCoverage.status !== 'HOLIDAY') return
  if (usSectionState !== 'HOLIDAY') {
    throw new Error(
      `US holiday must be declared as HOLIDAY in the combined report, not ${usSectionState}`,
    )
  }
  if (usTradeRecordCount !== 0) {
    throw new Error('a US holiday session can never carry trade records')
  }
  if (!usCoverage.reason?.trim()) {
    throw new Error('a US holiday declaration requires its reason')
  }
  if (bistCoverage.status === 'HOLIDAY') return
  if (bistCoverage.status !== 'FULL' && bistCoverage.status !== 'PARTIAL') {
    throw new Error(
      `a US-only holiday requires a declared BIST session, not ${bistCoverage.status}`,
    )
  }
}

/** server/us/closing-report.ts'in belgelenmiş kendi penceresi. */
export const localOrderWindow = 50 as const

export interface OrderScopeDisclosure {
  /** Yerel defterdeki toplam emir sayısı. */
  localOrderCount: number
  /** Rapora giren emir sayısı; pencereyi aşamaz. */
  includedOrderCount: number
  /** Kesme olduğunda zorunlu açık beyan. */
  scopeNote: string | null
  returnScope: ReturnScope
}

/**
 * ">50 orders": yerel emir sayısı 50'lik pencereyi aştığında rapor kesmeyi açıkça beyan etmek
 * zorundadır; sessizce "tam kapsam" gibi gösterilemez. returnScope bu PAPER kapsamında asla
 * NET olamaz — server/us/closing-report.ts'in kendi "gross USD, not net account PnL" beyanı.
 */
export function assertOrderScopeDisclosed(disclosure: OrderScopeDisclosure): void {
  const { localOrderCount, includedOrderCount, scopeNote, returnScope } = disclosure
  if (!Number.isInteger(localOrderCount) || localOrderCount < 0) {
    throw new Error('localOrderCount must be a non-negative integer')
  }
  if (!Number.isInteger(includedOrderCount) || includedOrderCount < 0) {
    throw new Error('includedOrderCount must be a non-negative integer')
  }
  if (includedOrderCount > localOrderCount) {
    throw new Error('includedOrderCount can never exceed localOrderCount')
  }
  if (includedOrderCount > localOrderWindow) {
    throw new Error(`includedOrderCount can never exceed the ${localOrderWindow}-order window`)
  }
  if (returnScope === 'NET') {
    throw new Error('the local PAPER order scope is gross USD, never net account PnL')
  }
  if (localOrderCount > localOrderWindow) {
    if (!scopeNote?.trim()) {
      throw new Error(
        `a truncated order scope (${localOrderCount} > ${localOrderWindow}) must declare its scopeNote`,
      )
    }
    if (includedOrderCount !== localOrderWindow) {
      throw new Error(
        `a truncated order scope must include exactly ${localOrderWindow} orders, got ${includedOrderCount}`,
      )
    }
  }
}

/** Dondurulmuş tarihsel fixture karşılaştırması için deterministik digest. */
export function reportDigest(serialized: string): string {
  return createHash('sha256').update(serialized, 'utf8').digest('hex')
}

/**
 * "frozen historical fixture": dondurulmuş tarihsel fixture'ın digest'i ile bugün üretilen V5
 * gövdesinin digest'i birebir eşleşmelidir. Eşleşmezse V5 formatı bozulmuştur.
 */
export function assertFrozenFixtureUnchanged(frozenSerialized: string, producedSerialized: string): void {
  const frozen = reportDigest(frozenSerialized)
  const produced = reportDigest(producedSerialized)
  if (frozen !== produced) {
    throw new Error(`frozen historical fixture digest mismatch: ${frozen} != ${produced}`)
  }
}

// --- Snapshot ---------------------------------------------------------------------------------

export interface GmailCompatibilitySnapshot {
  day: string
  /** Bu modül hiçbir e-posta göndermez; her zaman false döner, çağıran geçersiz kılamaz. */
  actualMailSent: false
  mailbox: GmailMailboxConfig
  message: GmailReportMessage
  combinedReport: V5CombinedReportBody
  delivery: DailyDeliveryHistory
  archive: ArchiveRow[]
  usHoliday: UsHolidayDeclaration
  orderScope: OrderScopeDisclosure
}

export type GmailCompatibilitySnapshotInput = Omit<GmailCompatibilitySnapshot, 'actualMailSent'>

export function buildGmailCompatibilitySnapshot(
  input: GmailCompatibilitySnapshotInput,
): GmailCompatibilitySnapshot {
  if (!input.day.trim()) throw new Error('snapshot requires a day')
  if (input.delivery.day !== input.day) {
    throw new Error('delivery history day must match the snapshot day')
  }
  assertGmailMailboxEligible(input.mailbox)
  assertGmailMessageCompatible(input.message, input.day)
  assertV5CombinedReportUnmodified(input.combinedReport)
  assertDeliveryHistoryIdempotent(input.delivery)
  assertArchiveRetainsOneRowPerDay(input.archive)
  assertUsOnlyHolidayConsistent(input.usHoliday)
  assertOrderScopeDisclosed(input.orderScope)
  return {
    day: input.day,
    actualMailSent: false,
    mailbox: { ...input.mailbox },
    message: {
      subject: input.message.subject,
      messageId: input.message.messageId,
      attachments: input.message.attachments.map((a) => ({ ...a })),
    },
    combinedReport: { ...input.combinedReport },
    delivery: { day: input.delivery.day, attempts: input.delivery.attempts.map((a) => ({ ...a })) },
    archive: input.archive.map((r) => ({ ...r })),
    usHoliday: {
      bistCoverage: { ...input.usHoliday.bistCoverage },
      usCoverage: { ...input.usHoliday.usCoverage },
      usSectionState: input.usHoliday.usSectionState,
      usTradeRecordCount: input.usHoliday.usTradeRecordCount,
    },
    orderScope: { ...input.orderScope },
  }
}
