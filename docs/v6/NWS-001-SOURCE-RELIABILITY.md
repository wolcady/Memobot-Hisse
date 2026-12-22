# V6-NWS-001 — İzinli olay kaynakları ve veri güvenilirliği

## Kapsam ve karar

Bu kayıt KAP, SEC EDGAR, şirket yatırımcı ilişkileri, RSS ve makro takvim kaynaklarını NWS-001 kapsamında değerlendirir. Kaynaklardan gelen ham metin public GitHub artifact'ına veya uygulama veritabanına yazılmaz; mevcut `server/news/normalize.ts` metinden sınırlı türetilmiş özet/etiket üretir, `NewsEvent` içine ham `content` alanını koymaz. Kaynak metni kullanıcı tarafından yerel olarak görülüp saklanabilir; dağıtım yapılmayacağı kullanıcı tarafından 22.12.2026'da açıkça teyit edilmiştir.

KAP bildirimlerini MemoBot'un kişisel, yerel ve ticari olmayan kullanımında kullanma kararı kullanıcıya aittir. 22.12.2026 kullanıcı teyidi, daha önceki KAP kullanmama kararını bu kapsamda günceller. Bu kayıt ücretli KAP ürünü, production MKK API erişimi, geçmiş veri kapsamı veya model eğitimi hakkı iddia etmez. Haber yönü ve olay etkisi NWS-003/NWS-006'da ayrıca ölçülecektir.

## Kaynak matrisi

| Kaynak | Kullanım ve kimlik | Zamanlar / tekrarlar | Doğruluk ve kapsam sınırı |
|---|---|---|---|
| KAP / BIST | Resmî bildirim ID (`disclosureIndex`) veya kaynakça sağlanıyorsa canonical KAP URL; şirketi KAP issuer ID, ISIN ve BIST koduyla eşleştir. Kişisel bot içi kullanım kullanıcı tarafından onaylandı. | Kaynağın yayın zamanı ayrı; botun ilk gözlem zamanı `firstSeenAt`; yerel alım `receivedAt`; kaynağın erişilebilir zamanı `availableAt`; düzeltme `updatedAt`. Bildirim ID ile idempotent dedupe, düzeltme/ek bildirimler related ID ile bağlanır. | KAP/MKK API ve borsapy website adapter farklı upstream'lerdir. borsapy 0.11.0 company listesi başına varsayılan 20 kayıt döndürür; bu tam piyasa geçmişi değildir. Eski tarihli, boş veya kesilmiş yanıt güncel haber yok anlamına gelmez. |
| SEC EDGAR | `data.sec.gov` submissions/companyfacts; CIK asıl issuer anahtarı, ticker yalnız yardımcı eşlemedir. Filing accession number ve form türü olay kimliğidir. | Filing acceptance/publication zamanı kaynak alanından, `availableAt` SEC'in yayın zamanı veya ilk gözlemden; `firstSeenAt` yerel gözlemden alınır. Düzeltme/yeniden dosyalama accession ve related filing ile ayrılır. | SEC API ücretsiz ve anahtarsızdır. Bot bir geçerli User-Agent kullanır, küçük/seyrek isteklerle çalışır ve SEC'in yayımladığı fair-access sınırlarına uyar. Eksik CIK/ticker eşlemesi eşleşmemiş bırakılır. |
| Şirket IR | Önceden tanımlı issuer alan adındaki resmi release/RSS; issuer ID + canonical URL/hash. | RSS `pubDate`/`updated` ya da resmi sayfa zamanı kaynakta aynen tutulur; ilk gözlem yerel saatle eklenir. GUID/URL ile dedupe. | Tüm şirket siteleri için tek bir format veya izin varsayılmaz. Kaynak bağlantısı doğrulanmamışsa `SOURCE_NOT_CONFIGURED`; yayın zamanı bulunmuyorsa `PUBLICATION_UNVERIFIED`. |
| RSS | Kullanıcının tanımladığı resmi yayıncı feed URL'si, feed GUID ve canonical item URL. | `pubDate` ve `updated` ayrı; aynı GUID tekrarları birleştirilir. GUID yoksa URL + yayıncı kimliği kullanılır. | Her feed için ayrı kaynak kararı gerekir; haber ajansı veya abonelik içeriği varsayılan kaynak değildir. `feedparser` eklenmedi; RSS parser adayı olarak kalır. |
| Makro takvim / ajans | UDA-005'te bulunan BLS, BEA, TCMB, TÜİK ve diğer resmî yayımlayıcılar; seri/kategori ve release ID. | Yayın anı, ilk gözlem, dönem tarihi ve sonradan revizyon ayrı alanlardır. Revizyon eski sonucu silmez; yeni sürüm bağlantılı kaydedilir. | Takvimdeki plan tarihi gerçekleşme kanıtı değildir. İlk sürüm ile revize edilmiş değer ayrılmadan olay etkisi hesaplanmaz. |

## Mevcut uygulama doğrulaması

- `server/news/normalize.ts`: allowlist dışında link reddedilir; yalnız tekil şirket kimliği eşleşmesi kabul edilir; eksik/çelişkili eşleşme `UNMATCHED_ISSUER` olur. Başlık tek başına pozitif/negatif yön üretmez. Kaynağın kategorisi korunur.
- Yayın, erişilebilirlik, güncelleme ve bot gözlem zamanları farklı alanlarda tutulur. Geçersiz veya eksik yayın zamanı `PUBLICATION_UNVERIFIED` üretir; düzeltme bağlantısızsa `UNLINKED_REVISION` olur.
- `server/news/store.ts`: kaynak + olay kimliğiyle tekrarlar birleştirilir; ilk gözlem ve alınma zamanı korunur; değişiklik gözlem zamanı ile sürümlenir. Ham `content` normalize edilmiş `NewsEvent` içine alınmaz.
- `server/news/provider.ts`: HTTPS, host allowlist, bounded body, timeout, redirect yasağı ve yapılandırılmış günlük kota aralığı uygulanır. SEC için aynı ilkeleri kullan; geçerli User-Agent sağlayıcı konfigürasyonunun parçası olmalıdır.
- Var olan `server/news/news.test.ts` sentetik testleri timestamp ayrımı, issuer çakışması/eşleşmemesi, allowlist dışı link, correction/dedup, pagination ve 429 retry davranışını kapsar. NWS-001 değişikliği için ham metnin normalize edilmiş kayda geçmediğini doğrulayan bir test eklendi.

## Kütüphane/alternatif kararı — NWS-001 kapsamı

| Aday | NWS-001 kararı | Gerekçe ve takip |
|---|---|---|
| V6-R35 `feedparser` | `BENCHMARK_REQUIRED` / NWS-001 | RSS için olgun, Python uyumlu aday; bu görevde izinli ve gerçek feed örneği ile native/parser parity kanıtı yok. Mevcut runtime TypeScript; yeni dependency/worker eklemek için fayda, pin, lisans, security ve kaynak ölçümü kanıtlanmadı. Kurulmadı. |
| V6-R52 OpenBB | `REJECT` / NWS-001 | NWS-001 için doğrudan SEC/official RSS kaynakları yeterli; geniş sağlayıcı katmanı yeni kapsama veya güvenilirlik kazancı göstermiyor. Önceki UDA-005 ret gerekçesi korunur. |
| V6-R32 finBERT, V6-R33 transformers, V6-R34 vaderSentiment | NWS-001 kapsam dışı; NWS-002 hedefi | Kaynak güvenilirliği ve entity/timestamp hatalarını çözmezler. NWS-002'de model/lisans/benchmark incelemesi yapılır. |

## Kabul sınırı

Bu görev kaynak sözleşmesi ve sentetik normalizasyon/dedupe güvenilirliğini kapsar. Bu belgede gerçek KAP/SEC verisi çekildiği, KAP geçmişinin tam olduğu, haberlerin doğru/yanlışlığının otomatik doğrulandığı veya haberin işlem avantajı sağladığı iddia edilmez. Kaynak erişim hatası, boş yanıt, eski yanıt ve belirsiz entity ayrı kalite durumlarıdır; sessizlik "haber yok" sonucu değildir.
