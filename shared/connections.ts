export const connectionsPath = '/api/settings/connections'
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
  telegram: {
    title: 'Telegram', description: 'BotFather anahtarını ve bildirimin hedef sohbetini tanımla.',
    fields: [
      { key: 'TELEGRAM_BOT_TOKEN', label: 'Bot tokenı', kind: 'secret' },
      { key: 'TELEGRAM_CHAT_ID', label: 'Sohbet kimliği', placeholder: '123456789 veya @kanaladi' },
    ],
  },
  alpacaPaper: {
    title: 'Alpaca PAPER',
    description: 'ABD varlık listesi ve PAPER hesabı için deneme hesabının anahtarlarını gir.',
    fields: [
      { key: 'ALPACA_PAPER_KEY_ID', label: 'PAPER API anahtarı', kind: 'secret' },
      { key: 'ALPACA_PAPER_SECRET_KEY', label: 'PAPER gizli anahtarı', kind: 'secret' },
    ],
  },
  secEdgar: {
    title: 'SEC EDGAR',
    description: 'Ücretsiz ABD finansallarına erişimde kullanılacak istek iletişim adresi.',
    fields: [{ key: 'US_SEC_CONTACT_EMAIL', label: 'SEC iletişim e-postası', placeholder: 'ornek@firma.com' }],
  },
  tradingAgents: {
    title: 'TradingAgents · ABD araştırması',
    description: 'İsteğe bağlı temel analiz için OpenAI API anahtarı ve model kimliği. Araştırma isteği API ücreti doğurabilir.',
    fields: [
      { key: 'US_RESEARCH_OPENAI_API_KEY', label: 'OpenAI API anahtarı', kind: 'secret' },
      { key: 'US_RESEARCH_OPENAI_MODEL', label: 'OpenAI model kimliği' },
    ],
  },
  gmail: {
    title: 'Gmail · Osmanlı, KAP ve kapanış raporu', description: 'Osmanlı bülteni ve BorsaDirekt KAP değerlendirmesi bu posta kutusundan gelir. Kapanış raporu aynı Gmail adresine iki ekle gönderilir.',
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

export interface ConnectionSummary {
  values: Record<string, string>
  secrets: string[]
  configured: boolean
}

export interface ConnectionSettingsView {
  editable: boolean
  issue?: string
  groups: Record<ConnectionId, ConnectionSummary>
}
