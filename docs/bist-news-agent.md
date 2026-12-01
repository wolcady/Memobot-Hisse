# BIST Haber ve KAP Ajanı

## Kaynak değerlendirmesi

26 Kasım 2026’da KAP yardım, bildirim sorgusu ve REST Veri Yayın Servisi belgesine erişim denendi. Bulut ağ vekili üç isteği de 403 ile engelledi. Ücretsiz bir akışın kapsamı, güncelleme sıklığı, kotası veya otomatik alım ve saklama izni teyit edilemedi. Varsayılan kurulumda kaynak boş ve ajan durumu `SOURCE_NOT_CONFIGURED`.

- [KAP Yardım](https://kap.org.tr/tr/icerik/Diger/yardim)
- [KAP Bildirim Sorgusu](https://kap.org.tr/tr/bildirim-sorgu)
- [KAP REST Veri Yayın Servisi belgesi](https://www.kap.org.tr/tr/api/about/content-file/8a019492945fbe080194b26d8bed4873)

## Yapılandırma

Ajan, geliştirme ve üretimde backend başlarken otomatik çalışır. Doğrulanmış bir akışı etkinleştirmek için mevcut `DATABASE_URL` ile `BIST_NEWS_SOURCES` sunucu değişkenini kullanın. `BIST_NEWS_SOURCES` en fazla on kaynak ve tek KAP akışı içeren bir JSON dizisidir. Kimlik bilgisi alanı doğrudan secret değerini taşımak yerine sunucu ortam değişkeninin adını taşır.

| Alan | Anlamı |
| --- | --- |
| `id`, `name`, `kind` | Kalıcı kaynak kimliği, görünen ad ve `kap` veya `news` türü. Kimliği başka kaynağa yeniden atamayın. |
| `url` | Aşağıdaki sözleşmeyi sunan izinli HTTPS adaptörünün taban adresi. |
| `linkHosts` | Bildirimlerdeki özgün bağlantıların kabul edilen tam alan adları. |
| `usageReference` | Operatörün otomatik erişim, analiz ve saklama için doğruladığı kullanım koşullarının HTTPS referansı. Eksikse `LICENSE_UNVERIFIED`. |
| `contractReference`, `tokenEnv` | KAP için yetkili sözleşme/abonelik kaydının HTTPS referansı ve örneğin `BIST_NEWS_TOKEN_KAP` gibi sunucu secret adı. İkisi KAP için gerekli. |
| `intervalMs`, `requestsPerDay`, `spacingMs` | Doğrulanmış yoklama aralığı, UTC günlük kota ve istekler arası bekleme. Katalog ve bildirim istekleri aynı kotaya dahildir. En kısa aralık 15 saniye, varsayılan istek aralığı 1 saniyedir. |
| `historyDays`, `delaySeconds` | İlk kontrol için gün olarak tarihçe sınırı ve kaynakça belgelenmiş gecikme eşiği. Varsayılanları 7 gün ve 0 saniyedir. |

REST kaynakları ve belgelenmiş RSS akışları, kullanım izni doğrulandıktan sonra aşağıdaki sözleşmeye eşlenebilir. Bu sürüm yetkilendirilmiş JSON adaptörünü tüketir. Sağlayıcıya özel KAP REST istemcisi ve doğrudan RSS ayrıştırıcısı eklenmesi, doğrulanmış sağlayıcı belgesi veya akış seçimine bağlıdır.

## Yetkili adaptör sözleşmesi

- `GET issuers` yanıtı `{ issuers: [...] }` biçimindedir. Satırlar `companyName`, `symbol`, `market: "BIST"`, `assetType: "equity"`, `currency: "TRY"`, `active`, `indices` ve `kapIssuerId` veya `isin` içerir. Üyelik değerleri `BIST30` ve `BIST100` olur. Yalnızca aktif ve tekil şekilde doğrulanmış kimlikler eşlenir.
- `GET events?since=<RFC3339>` veya `GET events?cursor=<opaque>` yanıtı `{ events: [...], nextCursor?, hasMore? }` biçimindedir. `since` kaynakta yeni yayımlanan ya da güncellenen olayları kapsar. Kaynak erişim aralığında güncelleme veya düzeltme varsa adaptör bunları da döndürür. `hasMore` doğruysa ilerleyen bir `nextCursor` gerekir.
- Olay anahtarları `id`, varsa `kapDisclosureId`, `title`, `originalCategory`, `category`, `subcategory?`, `issuers?: [{ companyName?, symbol?, kapIssuerId?, isin? }]`, `publishedAt?`, `availableAt?`, `updatedAt?`, `url`, `content?`, `revision?`, `relatedIds?`. `category` değerleri ortak sözleşmedeki `newsCategories` anahtarlarıdır. `content` yalnızca gerçekten erişilen ve işlemeye izin verilen düz kaynak metnidir. `relatedIds` aynı kaynakta kanonik kimlikleri kullanır. KAP için bu kimlik varsa `kapDisclosureId` kullanılır. `revision` değerleri `original`, `correction`, `cancellation`, `supplement` olur.
- Zaman damgaları açık ofsetli RFC 3339 olmalıdır. Yayın zamanı doğrulanamazsa değer boş tutulur ve kalite nedeni eklenir. Gecikme, belgelenen eşik ile olayın kaynak yayın ve erişilebilirlik zamanları birlikte desteklediğinde işaretlenir.
- İstemci aynı istek adresinde `ETag` veya `Last-Modified` doğrulayıcılarını gönderir. Akış cursor sağlıyorsa artımlı ilerler. Cursor yoksa son tamamlanan isteği 15 dakikalık örtüşmeyle takip eder. Kaynak `429` döndürürse geçerli `Retry-After` süresi ve artan bekleme birlikte uygulanır.

## Çıktı ve saklama

Ortak sözleşme `NewsEvent`, `NewsSourceStatus` ve `NewsFeed` tiplerini sağlar. Salt okunur `GET /api/bist/news` aynı kayıtları uygulamaya ve sonraki ajanların okuyucularına sunar. `universe` değerleri `bist30`, `bist100`, `all`, `watchlist` olur. `watchlist` parametresi virgülle ayrılmış sembollerdir. `symbol` tek bir doğrulanmış sembole göre okur. Eşleşmeyen kayıtlar yalnızca genel akışta gösterilebilir. [Ortak sözleşme](../shared/news.ts)

Olaylar mevcut PostgreSQL veritabanına, kaynak ve kanonik olay kimliği birincil anahtarıyla kaydedilir. İlk yayın, ilk alım, son görülme ve sağlayıcının güncelleme zamanı ayrı tutulur. Haber gövdesi geçici olarak işlenir. Özgün başlık, bağlantı, kategori, yapılandırılmış alanlar ve kısa özet saklanır. İlişkili düzeltmeler ayrı kimlikleriyle görünür ve günlük yeni olay sayısına dahil edilmez. Günlük sayaç, İstanbul tarihiyle aynı gün yayımlanan ve ilk kez alınan eşleşmiş özgün kayıtları sayar.

Sınıflandırıcı yalnızca açık olgu cümlelerini eşler. Başlıkla sınırlı veya belirsiz içerikte yön `belirsiz` kalır. Önem bildirim kategorisini, güven ise sınıflandırmanın metinsel kanıtını yansıtır. Sonraki ajanlar kalite nedenlerini, yayın zamanını ve düzeltme ilişkilerini okuyabilir. Uygulama içi akış saklanır. Telegram bu aşamada yapılandırılmamıştır.

## Doğrulama

`npm test` doğrulama, sınıflandırma ve HTTP adaptörü testlerini çalıştırır. Ayrı test PostgreSQL veritabanını `BIST_TEST_DATABASE_URL` ile vererek saklama ve evren testlerini de çalıştırabilirsiniz.
