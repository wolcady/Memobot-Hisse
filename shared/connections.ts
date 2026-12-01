export const connectionsPath = '/api/settings/connections'
export const defaultMatriksPort = 18890
export interface ConnectionField {
  key: string
  label: string
  kind?: 'secret' | 'url' | 'number' | 'multiline'
  placeholder?: string
}

export interface ConnectionGroup {
  title: string
  description: string
  fields: ConnectionField[]
}

export const connectionGroups = {
  burkut: {
    title: 'Bürküt · Günlük ve haftalık', description: 'Günlük BIST kapanışları ve BIST 100 haftalık mumları.',
    fields: [{ key: 'BIST_BURKUT_API_KEY', label: 'Bürküt API anahtarı', kind: 'secret' }],
  },
  datacedar: {
    title: 'DataCedar · BIST 100 gün içi', description: 'BIST 100 için 15 dakika, 30 dakika, 1 saat ve 4 saatlik mumlar.',
    fields: [{ key: 'BIST_DATACEDAR_API_KEY', label: 'DataCedar API anahtarı', kind: 'secret' }],
  },
  telegram: {
    title: 'Telegram', description: 'BotFather anahtarını ve bildirimin hedef sohbetini tanımla.',
    fields: [
      { key: 'TELEGRAM_BOT_TOKEN', label: 'Bot tokenı', kind: 'secret' },
      { key: 'TELEGRAM_CHAT_ID', label: 'Sohbet kimliği', placeholder: '123456789 veya @kanaladi' },
    ],
  },
  gmail: {
    title: 'Gmail bültenleri', description: 'Osmanlı Yatırım bültenlerinin geldiği posta kutusunu bağla.',
    fields: [
      { key: 'BIST_BULLETIN_IMAP_USER', label: 'Gmail adresi', placeholder: 'ornek@gmail.com' },
      { key: 'BIST_BULLETIN_IMAP_PASSWORD', label: 'Gmail uygulama parolası', kind: 'secret' },
      { key: 'BIST_BULLETIN_OSMANLI_FROM', label: 'Osmanlı gönderen adresi' },
      { key: 'BIST_BULLETIN_IMAP_FOLDER', label: 'Posta klasörü veya Gmail etiketi', placeholder: 'INBOX' },
      { key: 'BIST_BULLETIN_IMAP_HOST', label: 'IMAP sunucusu', placeholder: 'imap.gmail.com' },
      { key: 'BIST_BULLETIN_IMAP_PORT', label: 'IMAP TLS bağlantı noktası', kind: 'number', placeholder: '993' },
      { key: 'BIST_BULLETIN_OSMANLI_SUBJECT', label: 'Osmanlı konu filtresi', placeholder: 'İsteğe bağlı' },
      { key: 'BIST_BULLETIN_OSMANLI_PDF_HOST', label: 'Osmanlı PDF alan adı', placeholder: 'Bağlantılı PDF için isteğe bağlı' },
    ],
  },
  eodhd: {
    title: 'Günlük fiyatlar', description: 'Piyasa Fiyatları ekranındaki EODHD günlük veri erişimini ayarla.',
    fields: [{ key: 'BIST_EODHD_API_KEY', label: 'EODHD API anahtarı', kind: 'secret' }],
  },
  postgres: {
    title: 'PostgreSQL', description: 'Ajan kayıtlarını ve karar arşivini saklayacak veritabanını bağla.',
    fields: [{ key: 'DATABASE_URL', label: 'PostgreSQL bağlantı adresi', kind: 'secret', placeholder: 'postgresql://kullanici:parola@sunucu/veritabani' }],
  },
  bist: {
    title: 'BIST Veri Ajanı', description: 'Mum geçmişi için Memobot sözleşmesini uygulayan yetkili adaptörü bağla.',
    fields: [
      { key: 'BIST_SOURCE_ID', label: 'Sağlayıcı adı' },
      { key: 'BIST_SOURCE_URL', label: 'Adaptör API adresi', kind: 'url' },
      { key: 'BIST_API_TOKEN', label: 'BIST API tokenı', kind: 'secret' },
      { key: 'BIST_USAGE_REFERENCE', label: 'Veri kullanım izni bağlantısı', kind: 'url' },
      { key: 'BIST_CALENDAR_REFERENCE', label: 'BIST takvim referansı', kind: 'url' },
      { key: 'BIST_REQUESTS_PER_DAY', label: 'Günlük istek kotası', kind: 'number' },
    ],
  },
  news: {
    title: 'Haber ve KAP', description: 'Yetkili akışların adres, izin ve kota tanımlarını ekle.',
    fields: [{ key: 'BIST_NEWS_SOURCES', label: 'Kaynak tanımları (JSON)', kind: 'multiline' }],
  },
  fundamental: {
    title: 'Temel analiz', description: 'Finansal tabloların yetkili API adresini veya yerel rapor klasörünü seç.',
    fields: [
      { key: 'BIST_FUNDAMENTAL_SOURCE_URL', label: 'Finansal rapor API adresi', kind: 'url' },
      { key: 'BIST_FUNDAMENTAL_TOKEN', label: 'Finansal rapor API tokenı', kind: 'secret' },
      { key: 'BIST_FUNDAMENTAL_USAGE_REFERENCE', label: 'Rapor kullanım izni bağlantısı', kind: 'url' },
      { key: 'BIST_FUNDAMENTAL_SNAPSHOT_DIR', label: 'Yerel rapor klasörü', placeholder: 'İsteğe bağlı' },
    ],
  },
  history: {
    title: 'Tarihsel veri', description: 'Tarihsel Doğrulama ekranında kullanılacak fiyat dosyasını belirt.',
    fields: [
      { key: 'BIST_BACKTEST_HISTORY_FILE', label: 'Yerel tarihsel fiyat dosyası' },
      { key: 'BIST_BACKTEST_ADJUSTMENT_METHOD', label: 'Düzeltme yöntemi' },
    ],
  },
  matriks: {
    title: 'Matriks IQ', description: 'Aynı bilgisayarda Matriks IQ ve Dışarıdan Emir Kabulü API erişimi açık olmalı. Test, terminaldeki hesap listesinden deneme oturumunu doğrular.',
    fields: [{ key: 'MATRIKS_IQ_PORT', label: 'Yerel API bağlantı noktası', kind: 'number', placeholder: String(defaultMatriksPort) }],
  },
} satisfies Record<string, ConnectionGroup>

export type ConnectionId = keyof typeof connectionGroups
export const connectionIds = Object.keys(connectionGroups) as ConnectionId[]
export const newsTokenName = /^BIST_NEWS_TOKEN_[A-Z0-9_]{1,60}$/

export function newsTokenNames(text: string | undefined): string[] {
  if (!text) return []
  try {
    const sources: unknown = JSON.parse(text)
    if (!Array.isArray(sources) || sources.length > 10) return []
    return [...new Set(sources.flatMap((source) =>
      typeof source?.tokenEnv === 'string' && newsTokenName.test(source.tokenEnv) ? [source.tokenEnv as string] : []))]
  } catch { return [] }
}

export function validConnectionId(id: unknown): id is ConnectionId {
  return typeof id === 'string' && Object.hasOwn(connectionGroups, id)
}

export interface ConnectionTest {
  ok: boolean
  message: string
  checkedAt: string
  retryAt?: string
}

export interface ConnectionSummary {
  values: Record<string, string>
  secrets: string[]
  configured: boolean
  test?: ConnectionTest
}

export interface ConnectionSettingsView {
  editable: boolean
  issue?: string
  groups: Record<ConnectionId, ConnectionSummary>
}
