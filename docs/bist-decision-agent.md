# BIST Orkestratör / Karar Ajanı

Hisse detayındaki **Karar Ajanı**, seçilen sembol için günlük veya haftalık nihai değerlendirmeyi oluşturur. Ajanlar kendi analizlerinin kaynağıdır. Orkestratör kayıtlı F ve T'yi aynen alır ve yalnızca birleşik puanı ile karar kurallarını hesaplar. Etiket karar desteğidir. Puanlar başlangıç modelinin ölçütlerine uyumu gösterir.

## Girdi sözleşmesi

| Ajan | Kullanılan kayıt |
| --- | --- |
| Veri | BIST Veri Ajanının sembol ve aralık bazlı görüntüsü. Sağlayıcı, kaynak ve alım zamanları, kapanmış mum, gecikme, kalite, eksik ve bozuk mum sayısı ile resmi takvimin bir sonraki beklenen kapanışı kaydedilir. Yeni Teknik Ajan kayıtları günlük ve haftalık piyasa görüntülerini de taşır. |
| Teknik Strateji | Aynı sembol ve kesim anında kayıtlı `technical_score` (T), varsa `technical_direction`, `technical_frame` ve `technical_reason`, 16 stratejinin sonuçları, mum girdilerinin özeti ve kural sürümü. Fiyat kapanışı, sağlayıcı, kaynak zamanı ve alım zamanı seçilen piyasa görüntüsüyle eşleşmelidir. |
| Temel Analiz | `fundamental_score` (F), sektör profili, gösterge kapsamı, risk bayrakları ve KAP raporunun dönemi, yayını, sürümü ve bağlantısı. |
| Haber/KAP | Kesim anına kadar gözlemlenen olay sürümü, tam sembol eşleşmesi, yayımlanma ve gözlem zamanları, kaynak, doğrulama düzeyi, yön, önem ve etki süresi. |

Teknik ve temel kayıt kimlikleri, zamanları ve sürümleri karar görüntüsünde bulunur. Teknik Ajan yalnızca uygulanan ve kanıtı doğrulanabilen `READY` stratejiler için alım, çıkış veya bekleme sinyali sağlar. Funding/OI ve Cross-Crypto `NOT_APPLICABLE`, gerçek agresif işlem yönü yoksa CVD `DATA_UNAVAILABLE` olarak gösterilir. Mevcut teknik üretici toplu `technical_score` alanını henüz doldurmuyor. Bu alan gelene kadar mevcut temel puan kısmi olarak gösterilir.

### Kalite ve zaman uyumu

- Nihai sonuç için iki puan 0–100 arasında olmalı. Temel kaydın sektörü doğrulanmış, beş kategorisi dolu ve kapsamı en az %75 olmalıdır. Kullanılan temel değerlendirme en çok 7 günlük ve KAP raporunun dönem sonu en çok 185 günlük olabilir. Bunlar sürümlü başlangıç sınırlarıdır.
- Veri Ajanı ve kapanmış mum için `READY`, `DELAYED_15M` ve `EOD_ONLY` kabul edilir. Seçilen sembolün son beş günlük veya dört haftalık beklenen kapanışı resmi takvimle karşılaştırılır. Eksik, bozuk, kurumsal işlemi doğrulanmamış veya beklenen son kapanışı bulunmayan veri değerlendirmeyi durdurur.
- Kayıtlar tek sembole ve tek `analysis_as_of` anına bağlanır. Teknik karar ve temel çıktı bu anda üretilmiş olmalı. Temel raporun kullanılan sürümü temel analizin kesim anına kadar kamuya açıklanmış olmalıdır.
- Geçmiş kesim anı açıkça verildiğinde Teknik Ajanın arşivindeki piyasa görüntüsü kullanılır. Görüntü, doğrulanmış takvim kapsamı içinde ve sonraki beklenen kapanışa kadar geçerlidir. Piyasa görüntüsü bulunmayan eski teknik kayıtlar kısmi değerlendirme verir.
- Eksik puan, uygunsuz kalite veya yetersiz profil/kapsam `INSUFFICIENT_DATA` ve **DEĞERLENDİRİLEMİYOR** üretir. Elde olan geçerli F veya T ayrı görünür. Birleşik puan boş kalır. Haber/KAP eksikliği ayrıca belirtilir.

## Puan ve sınıflandırma

`S = 0,60 × F + 0,40 × T` ve `uyuşmazlık = |F − T|`. Eşikler hesaplanan puanlara uygulanır. Arayüz puanları iki ondalığa kadar gösterir.

Veri yeterliyse karşılanan ilk kural uygulanır.

| Öncelik | Koşul | Nihai etiket |
| ---: | --- | --- |
| 1 | Doğrulanmış kritik finansal/denetim riski ya da S < 30 ve F veya T < 35 | GÜÇLÜ SAT/YÜKSEK RİSK |
| 2 | S < 45 ya da eldeki pozisyon için geçerli teknik çıkış | SAT/ÇIKIŞ |
| 3 | F ve T arasında en az 25 puan fark ya da belirgin teknik çelişki | NÖTR |
| 4 | S ≥ 80, F ≥ 70, T ≥ 60 ve alım kısıtı yok | GÜÇLÜ AL |
| 5 | S ≥ 65, F ≥ 55, T ≥ 50 ve alım kısıtı yok | AL |
| 6 | Diğer geçerli puan bileşimleri | NÖTR |

Kritik temel bayrak ve doğrulanmış Haber/KAP alım kısıtı 4. ve 5. kuralları engeller. Teknik yön SAT/ÇIKIŞ ise veya güncel stratejiler hem alım hem çıkış bildiriyorsa alım teyidi oluşmaz. Açıkça elde olduğu belirtilen pozisyon için arşivdeki eşleşen son kapanışa ait SAT/ÇIKIŞ sinyali çıkış kuralını tetikler. Pozisyon bilinmiyorsa sonuç “Yeni alım önerisi yok. Elde varsa çıkış değerlendir.” şeklinde açıklanır. [Sürümlü yapılandırma](../server/decision/config.ts)

## Haber/KAP kısıtları

Karar motoru son 90 gün içinde, kesim anında görülebilen kayıtları inceler. En çok 250 olay döner ve kırpılmış kapsam açıkça belirtilir. Bir risk kısıtı için aynı sembole kesin eşlenmiş KAP kaydı, geçerli yayın ve gözlem zamanı, uygun kaynak kalitesi, yüksek olay önemi ve Haber/KAP Ajanının metinden doğruladığı olgu etiketi gerekir. Doğrulanmış olumsuz denetim görüşü, görüş vermekten kaçınma, önemli süreklilik belirsizliği, temerrüt veya ciddi finansal usulsüzlük yüksek risk kuralını tetikleyebilir. İşlem durması ve faaliyet durması alımları engelleyebilir. İlgili KAP kaydına bağlanan iptal, düzeltme veya işlem sırasının açılması eski kısıtı geçersiz kılar.

Olumlu haber ve düşük doğrulama düzeyindeki içerik bağlam olarak gösterilir. Olaylar sayısal puana eklenmez. Finansal raporda veya temel risk kaydında temsil edilen olay aynı kanıt olarak işaretlenir. Arayüz hangi olayın kısıt getirdiğini ve kısıt kaldırıldığında etiketin değişip değişmeyeceğini gösterir.

## API ve arşiv

- `GET /api/bist/decisions?symbol=THYAO&frame=1d`, ilgili aralığın son kararını ve son 20 kaydın özetini döndürür. `frame=1w` haftalıktır. `run=<UUID>` arşivdeki belirli kararı açar.
- `POST /api/bist/decisions`, `application/json` ile örneğin `{ "symbol": "THYAO", "frame": "1d", "holding": null }` alır. `holding` gerçek pozisyon bilgisini `true`, `false` veya `null` olarak taşır. Geçmiş analiz için RFC 3339 biçiminde `analysis_as_of` verilebilir. `technical_run_id` ve `fundamental_run_id` isteğe bağlıdır. Seçilmezse kesim anındaki en uygun aralıkta son teknik kayıt ve son temel kayıt okunur.
- Çıktı `analysis_as_of`, `frame`, `fundamental_score`, `technical_score`, `combined_score`, `disagreement`, `status`, `label`, `rule`, `issues` ve kayıtlı `explanation` alanlarını içerir. Piyasa, temel, teknik ve haber görüntüleri ile olayın etikete etkisi aynı yanıtta bulunur. [Ortak veri sözleşmesi](../shared/decision.ts)
- PostgreSQL `memobot_bist_decision_runs` tablosuna her değerlendirmeyi ayrı ekler. Arşiv ekranı kaydedilmiş sonucu ve gerekçeyi okur. Yeni rapor veya olay düzeltmesi eski kararın içeriğini değiştirmez.
- Haber/KAP tablosunda olay değişiklikleri ayrı gözlem sürümleri olarak saklanır. Yükseltme sırasında eski olay için yalnızca en son mevcut sürüm aktarılabilir. Önceki sürüm bulunmadığı kesimlerde ilgili olay kapsam dışında kalır. Geçmişteki kaynak durumu doğrulanamıyorsa kapsam kısmi olarak gösterilir.

Bu akış mevcut `DATABASE_URL` yapılandırmasını kullanır. Tarayıcıdan **Karar Ajanı → Değerlendir ve kaydet** seçildiğinde mevcut kayıtlar okunur. Otomatik emir, aracı kurum bağlantısı ve portföy işlemi yoktur. Kaynak ayarları için [Veri Ajanı](bist-data-agent.md), [Temel Analiz](bist-fundamental-agent.md) ve [Haber/KAP](bist-news-agent.md) kılavuzlarına bakın.

## Doğrulama

`npm test` model eşiklerini, eksik ve eski girdileri, teknik çelişkiyi, haber risklerini ve puanların bağımsızlığını sınar. `BIST_TEST_DATABASE_URL` verildiğinde PostgreSQL entegrasyonu günlük/haftalık kayıt seçimini, aynı olayın zaman içindeki farklı sürümlerini ve arşivin değişmezliğini doğrular.
