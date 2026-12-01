# BIST Veri Ajanı

## Kaynak araştırması

26 Kasım 2026’da Borsa İstanbul’un veri yayını, veri dağıtımı ve tatil takvimi sayfaları ile KAP Yardım sayfasına erişim denendi. Aday sağlayıcılar Twelve Data ve Alpha Vantage’ın resmî dokümantasyon ve şart sayfaları da kontrol kapsamındaydı. Bulut ortamının HTTP vekili bu alan adlarına bağlantıda 403 döndürdü.

Veri Ajanı'nın varsayılan durumu `SOURCE_NOT_CONFIGURED`. Kullanım şartı referansı eksik bir adaptör tanımlanırsa ajan `LICENSE_UNVERIFIED` gösterir.

- [Borsa İstanbul Veri Yayını](https://www.borsaistanbul.com/veriler/veri-yayini)
- [Borsa İstanbul Veri Dağıtım ve Endeks Lisanslama](https://www.borsaistanbul.com/sss/veri-dagitim-ve-endeks-lisanslama)
- [Borsa İstanbul Tatil Takvimi](https://www.borsaistanbul.com/veriler/borsa-istanbul-tatil-takvimi)
- [KAP Yardım](https://kap.org.tr/tr/icerik/Diger/yardim)
- [Twelve Data BIST kapsamı](https://twelvedata.com/exchanges/XIST) · [API](https://twelvedata.com/docs) · [Planlar](https://twelvedata.com/pricing) · [Koşullar](https://twelvedata.com/terms)
- [Alpha Vantage API](https://www.alphavantage.co/documentation/) · [Koşullar](https://www.alphavantage.co/terms_of_service/)

### BIST 100 gün içi kapsam testi

27 Kasım 2026 tarihli KAP XU100 listesi resmî Borsa İstanbul bültenindeki 100 endeks üyesiyle eşleşti. DataCedar’ın açık hisse sayfalarında THYAO, ASELS ve GARAN için 27 Kasım’a kadar gün içi mum bulundu. Sağlayıcının belgeli toplu mum API’si ücretsiz Explorer planında bir istekte üç hisse ve saniyede bir istek kabul ediyor. Planın gün içi sorgu penceresi, eldeki veriler için son yedi gün. Plan tablosunda aylık istek sayısı belirtilmiyor. [KAP endeksleri](https://www.kap.org.tr/tr/Endeksler) · [DataCedar dokümantasyonu](https://datacedar.com/docs#ep-bars) · [Explorer planı](https://datacedar.com/pricing)

Ayarlar → API, Gmail ve Telegram bağlantıları → DataCedar · BIST 100 bölümünde Explorer anahtarını kaydedip **BIST 100 Kapsamını Test Et** düğmesine bas. Test, 27 Kasım bileşen listesindeki 100 kodu 34 grupta sorgular. Sağlayıcının tanımadığı kodlar varsa ilgili grubu tekil sorgulara böler. Son altı günde süresi dolmuş 15 dakikalık OHLCV örneklerini denetler. Son gözlenen oturumda kaç hissenin geçerli kaydı olduğunu, her hissenin son mum kapanış saatlerinin aralığını ve veri boşluklarını gösterir. Anahtar olmadan sağlayıcı `401 AUTH_MISSING` döndürdü. Gerçek 100 hisse kapsamı hesap anahtarıyla ölçülebilir.

Test için PostgreSQL gerekmez. 15 dakika mum aralığıdır. Yayın gecikmesi ve oturum takvimine göre eksiksiz seri kapsamı için ayrıca doğrulama gerekir. DataCedar koşulları kişisel ve kurum içi sorgu sonuçlarını makul ölçüde saklamaya izin veriyor, büyük ölçekli arşiv kopyalamayı sınırlıyor. Kayıtlı anahtar Piyasa Fiyatları’ndaki gün içi mum taramasında da kullanılır. [DataCedar koşulları](https://datacedar.com/terms)

Explorer günlük sorgular için bir yıla kadar izin veriyor. İncelenen açık hisse sayfalarından ASELS ve GARAN’da günlük kayıt görünmedi. BIST 100’ün günlük ve haftalık geçmişi ayrıca doğrulanmalı. [Explorer planı](https://datacedar.com/pricing) · [ASELS](https://datacedar.com/markets/bist/asels) · [GARAN](https://datacedar.com/markets/bist/garan)

27 Kasım resmî günlük bülteninde 627 geçerli pay fiyat kaydı ve 100 BIST 100 üyesinin tamamı bulundu. Bülten dosyası günlük açılış, en yüksek, en düşük, kapanış ve işlem adedi içeriyor. Uygulama içinde otomatik kullanım ve saklama için Borsa İstanbul’un yazılı izni gerekiyor. [BIST bültenleri](https://www.borsaistanbul.com/veriler/pay-piyasasi-verileri/bulten-verileri) · [Telif hakkı ve çekince ihbarı](https://www.borsaistanbul.com/telif-hakki-ve-cekince-ihbari)

### Bürküt ile toplu gün sonu verisi

28 Kasım 2026’da sağlayıcının geliştirici sayfasından ücretsiz planın 1.000 kredi/ay ve 10 istek/dakika sınırları doğrulandı. Şartlar bireysel geliştiricilerin kişisel takip ve ticari olmayan araştırma amacıyla API kullanımını kapsıyor. Anahtar ücretsiz hesapta oluşturuluyor. [Geliştirici planı](https://burkutportfoy.com/developers) · [Kullanım şartları](https://burkutportfoy.com/kullanim-sartlari)

- `/stocks/eod?assetClass=STOCK` belgede kesinleşmiş günlük açılış, yüksek, düşük, kapanış ve TL işlem tutarını tüm BIST payları için tek krediyle sunuyor. Ayda 22 işlem günü için bir günlük çekim 22 kredi kullanır.
- `/stocks/history` ücretsiz planda bir krediyle beş pay için en fazla 90 işlem günlük geçmiş sunuyor. Günde bir BIST 100 turu 20 kredi, 22 işlem günlük ayda 440 kredi. `volume` ve `turnoverTRY` işlem tutarıdır. Varsa `shareVolume` gerçek pay adedini verir. Toplu yanıtta ve aynı oturumdaki 100 hissenin tamamında bu alan hesap anahtarıyla kontrol edilmelidir. Anahtarsız belgeli toplu tarihçe isteği HTTP `401` döndürdü. [/quota ve toplu veri belgeleri](https://burkutportfoy.com/developers) · [Postman şeması](https://burkutportfoy.com/burkut-api.postman_collection.json)

**Ayarlar → API, Gmail ve Telegram bağlantıları → Bürküt · Günlük ve haftalık** bölümünde anahtarı kaydet. **Piyasa Fiyatları → Gün Sonu Verisini Getir** düğmesi son kesinleşmiş oturumu sorgular. Açılış, en yüksek, en düşük ve kapanış alanları geçerli olan hisseleri listeler. BIST 100 fiyat ve lot kapsamı 27 Kasım 2026 bileşen listesiyle ölçülür. Lot sütunu `shareVolume` alanından gelir. Uygulama aynı anahtarla başarılı yanıtı bir saat bellekte kullanır ve sağlayıcının bekleme süresine uyar. Gün sonu tablosu PostgreSQL gerektirmez. [Bürküt SDK gün sonu sözleşmesi](https://github.com/sametakan29/burkut-sdks/blob/main/nodejs/src/types.ts)

### BIST 100 mum tablosu

Varsayılan **borsapy** seçeneği güncel `XU100` üyelerini kullanır. Hisse seçiminde `XUTUM` üyeleri de bulunur. BIST 100’ün her üyesi seçilen periyotta sorgulanır. Kayıtların zaman damgaları karşılaştırılır ve son mumda eksik kalan semboller gösterilir. Kaynak kapanış seansında daha kısa bir son mum yayımlayabilir. Üye listesi alınamazsa ekranda kullanılan kayıtlı listenin tarihi görünür. **Mum geçmişini getir** tek hissede en fazla 240 kapanmış mum gösterir. [borsapy belgeleri](https://github.com/saidsurucu/borsapy) · [Borsa İstanbul endeks verileri](https://www.borsaistanbul.com/endeksler/endeks-verileri)

**Mali tabloları getir** son dört tamamlanmış hesap dönemini borsapy’nin kullandığı İş Yatırım MaliTablo servisine tek sorguda sorar. Boş değerler eksik olarak görünür. Banka ve sigorta şirketleri için UFRS grubu kullanılır. Tabloda görülen tarih hesap döneminin sonudur. Resmî KAP yayımlanma ve düzeltme zamanları gerektiren temel puanlama ayrı veri kullanır. [İş Yatırım sağlayıcısı](https://github.com/saidsurucu/borsapy/blob/master/borsapy/_providers/isyatirim.py)

29 Kasım 2026’daki Windows testinde XU100 listesi 100, XUTUM listesi 578 kod döndürdü. 27 Kasım seansına ait 15 dakika, 30 dakika, 1 saat ve 4 saatlik mumlar ile 23 Kasım haftasının kapanmış mumu beş sorgunun her birinde 100/100 hisse için geldi. Aynı 100 şirkette bilanço ve gelir tablosu kapsamı 100/100, nakit akışı kapsamı 89/100 oldu. Son bilanço dönemi 97 şirkette 2026/09, ikisinde 2026/06 ve birinde 2026/03 olarak döndü.

Yerel okuma ekranı sorguları kullanıcı düğmesine basıldığında yapar. Fiyat kaynağı TradingView, borsapy belgelerine göre yaklaşık 15 dakika gecikmelidir. TradingView hükümleri otomatik veri toplamayı ve verinin algoritmik karar veya emir üretiminde kullanımını kısıtlar. [TradingView koşulları, madde 3 ve 12](https://www.tradingview.com/policies/)

**DataCedar** seçildiğinde uygulama 15 dakikalık mumları alır. 30 dakika, 1 saat ve 4 saatlik mumları sürekli işlem seansının eksiksiz, sıralı 15 dakikalık mumlarından hesaplar. **Bürküt** seçildiğinde uygulama haftalık veriyi `interval=1wk` uç noktasından alır ve lot miktarı için `shareVolume` alanını kullanır. [DataCedar toplu mum API’si](https://datacedar.com/docs#ep-bars) · [Bürküt toplu tarihçe API’si](https://burkutportfoy.com/burkut-api.postman_collection.json)

DataCedar ve Bürküt taramaları 27 Kasım 2026 tarihli BIST 100 bileşen listesiyle çalışır. Bu kaynakların hesap anahtarları Ayarlar ekranından yüklenir. V1 fiyat ve mali tablo ekranı PostgreSQL olmadan çalışır. Teknik Stratejiler ve Tarihsel Doğrulama aşağıdaki adaptör ve PostgreSQL yapılandırmasını kullanır.

### Fırsat Listeleri

**Kayıtlı kapanış listeleri** önceki borsapy taramasından kalan tarihli günlük ve haftalık sonuçları gösterir. Yeni tarama program açılınca [Otomatik BIST 100 Taraması](bist-monitor.md) kurallarına göre ilerler. Arşivde haftalık kapanış, tamamlanmış haftanın son gözlenen seansına aittir. Eski karşılaştırma XU100 seanslarıyla eşleşen, bölünmeye göre düzeltilmiş günlük mumları kullanmıştır.

- **Kanal kırılımı** için kapanış önceki 20 dönemin en yüksek fiyatını aşar.
- **Hacimli yükseliş** için kapanış önceki kapanışın üzerindedir ve lot hacmi önceki 20 dönemin ortalamasının en az 1,5 katıdır. Haftalık hacim seans lotlarının toplamıdır.

Önceki liste sonuçları yerel `runtime/firsatlar.sqlite` dosyasında saklanır. Kişisel listeler ve seçili liste tarayıcıda aynı yerel adrese bağlı olarak saklanır. [borsapy fiyat geçmişi](https://github.com/saidsurucu/borsapy#fiyat-geçmişi)

### Yahoo Finance ve Investing kapsam kontrolü

17 Kasım 2026 tarihli bağımsız taramanın yayınladığı çıktıyı 27 Kasım KAP BIST 100 listesiyle karşılaştırdık. 100 kodun tamamında geçerli kapanış ve hem Yahoo hem Borsa İstanbul kaynağı vardı. Çıktının son fiyat tarihi 17 Kasım. Yahoo Finans’ın web koşulları otomatik veri alımını önceden izne bağlıyor. [Tarama çıktısı](https://ilhangemini12.github.io/bist-research-terminal/data/latest.json) · [Yahoo koşulları](https://legal.yahoo.com/ie/en/yahoo/terms/otos/index.html)

Investing’de BIST 100 bileşen tablosu ve tekil hisselerin günlük fiyat geçmişi görülebiliyor. Sitenin koşulları verileri otomatik bir fiyat arşivinde kullanmak için önceden yazılı izin istiyor. [Bileşen tablosu](https://www.investing.com/indices/ise-100-components) · [Kullanım koşulları](https://www.investing.com/about-us/terms-and-conditions)

### Python kütüphaneleri

27 Kasım 2026’da PyPI sürümlerinin kaynak kodu ve paket belgeleri incelendi. Aşağıdaki veri işlevleri kullanıcıdan aracı kurum hesabı veya API anahtarı istemiyor.

| Paket | Kaynak ve kapsam |
| --- | --- |
| `yfinance` 1.8.0 | Yahoo Finance üzerinden günlük fiyat ve desteklenen endeks geçmişi. Finansal tablo yöntemi de var. BIST hisselerindeki bilanço kapsamı doğrulanamadı. [Paket belgeleri](https://pypi.org/project/yfinance/1.8.0/) · [Fiyat kaynağı](https://github.com/ranaroussi/yfinance/blob/1.8.0/yfinance/scrapers/history.py) |
| `borsapy` 0.11.0 | Günlük OHLCV ve endeks geçmişi için TradingView’in grafik bağlantısını, finansal tablolar için İş Yatırım’ı kullanır. Kütüphane belgeleri varsayılan TradingView akışı için yaklaşık 15 dakika gecikme bildirir. [Veri kaynakları](https://github.com/saidsurucu/borsapy/tree/v0.11.0#veri-kaynakları) |
| `isyatirimhisse` 5.0.1 | İş Yatırım sitesinden günlük hisse kayıtları ve günlük endeks değerleri ile dönemsel finansal tabloları alır. [Paket belgeleri](https://pypi.org/project/isyatirimhisse/5.0.1/) |

Önceki bulut denemesinde vekil sunucu üç sağlayıcı için 403 döndürdü. Windows’taki doğrudan bağlantıda borsapy ile BIST 100 fiyat ve mali tablo okumaları çalıştı. Otomatik Veri Ajanı aşağıdaki sağlayıcı sözleşmesini ve takvimi kullanır.

## Piyasa Fiyatları ekranı

TradingView bağlantısı seçilen BIST sembolünü ve mum periyodunu sağlayıcının kendi grafik ekranında açar. Tarayıcı testinde sağlayıcının gömülü bileşeni BIST sembolü için kendi grafik ekranına yönlendirdi. Günlük BIST tablosu Bürküt API’sini kullanır. [TradingView bileşen kapsamı](https://www.tradingview.com/widget-docs/markets/) · [Kullanım koşulları](https://www.tradingview.com/policies/)

EODHD günlük fiyat bağlantısı, hesabın kişisel API kullanımına ve İstanbul hisse verisine izin vermesi halinde kullanılabilir. Sağlayıcının resmî istemcisi günlük OHLCV uç noktasını belgeliyor. Ücretsiz hesabın BIST kapsamı, tarihçe sınırı ve kotası doğrulanamadı. [EODHD resmî istemcisi](https://github.com/EodHistoricalData/EODHD-APIs-Python-Financial-Library) · [Günlük fiyat API’si](https://eodhd.com/financial-apis/api-for-historical-data-and-volumes/) · [Planlar](https://eodhd.com/pricing)

Windows paketinde `.\Baslat.cmd -FiyatAnahtari` komutu girilen anahtarla THYAO günlük fiyatını kontrol eder. Son yedi gün içinde tarihli kayıt alınırsa anahtarı Windows kullanıcısı için şifreler. Sonraki başlatmada kaydı okur. Kaynak koddan çalıştırırken sunucu ortamındaki `BIST_EODHD_API_KEY` kullanılabilir.

EODHD tablosu bir hisse için önceki İstanbul takvim gününe kadar en fazla bir yıllık veri ister ve son 30 kaydı gösterir. Süreç başına günde en fazla sekiz sağlayıcı isteği yapılır. Kaynağın kota yanıtı uygulanır ve sonuçlar bellekte önbelleklenir. Bu ekran PostgreSQL gerektirmez. Teknik Stratejiler ve Tarihsel Doğrulama için aşağıdaki takvim ve veri sözleşmesi geçerlidir.

## Çalıştırma

`npm run dev`, `npm run preview` ve üretim için `npm run build` ardından `npm start`, arayüzle aynı kökende salt okunur `GET /api/bist/data-agent` uç noktasını sunar. Kullanım referansı, takvim ve PostgreSQL bağlantısı hazır olduğunda alım backend başlatılırken otomatik zamanlanır. Ayarlar ekranındaki demo evreni ve senaryoları Veri Ajanı’ndan bağımsızdır.

Kaynak seçimi tamamlandığında aşağıdaki değerleri sunucunun ortam değişkenleri veya secret yöneticisi üzerinden girin. Üretim çalıştırıcısı isteğe bağlı `.env` dosyasını yerelde de okuyabilir.

| Değişken | Anlamı |
| --- | --- |
| `BIST_SOURCE_ID` | Sağlayıcının kalıcı kimliği ve kartta görünen adı. Farklı sağlayıcılara farklı kimlik verilir. |
| `BIST_SOURCE_URL` | Aşağıdaki sözleşmeyi uygulayan yetkili HTTPS adaptörünün kök adresi. |
| `BIST_USAGE_REFERENCE` | Operatörün doğruladığı otomatik çekim, analiz ve saklama izninin koşul veya sözleşme referansı. HTTPS URL’sidir. |
| `BIST_CALENDAR_REFERENCE` | Adaptörün esas aldığı doğrulanmış resmî BIST takvimi referansı. HTTPS URL’sidir. |
| `DATABASE_URL` | Projeye ayrılmış PostgreSQL bağlantısı. Ajan ilk çalışmada kendi iki tablosunu oluşturur. |
| `BIST_API_TOKEN` | Adaptör Bearer kimlik doğrulaması istiyorsa sunucuya bir kez girilir. |
| `BIST_REQUESTS_PER_DAY` | Doğrulanmış günlük istek kotası. Katalog, takvim ve mum istekleri aynı bütçeden düşer. Yerel bütçe UTC gününde sıfırlanır. |
| `BIST_REQUEST_INTERVAL_MS` | İki istek arasında en kısa bekleme. Varsayılan 1.000 ms. Sağlayıcının dakika ve saniye limitlerine göre ayarlanır. |
| `BIST_POLL_MS` | Turlar arasındaki bekleme. Varsayılan 60.000 ms. |
| `BIST_BATCH_SIZE` | İstek grubu başına üst sınır. Varsayılan 10. Adaptörün daha düşük limiti önceliklidir. |
| `BIST_UNIVERSE` | `bist100` (varsayılan), `bist30`, `all` veya `watchlist`. |
| `BIST_WATCHLIST` | `watchlist` evreni için virgülle ayrılan kullanıcı sembolleri. Ajan bunları kaynak kataloğuyla eşleştirir. |
| `BIST_INTRADAY_DAYS`, `BIST_HISTORY_DAYS` | İlk alım hedefleri. Varsayılan 30 gün ve 1.500 gün. Sağlayıcı tarihçe sınırına göre ayarlanır. |

Cloud dağıtımında adaptör adresi ağda izinli olmalıdır. Ortamın HTTPS vekilini kullanmak için desteklenen Node sürümünde `NODE_USE_ENV_PROXY=1` ayarlanabilir. PostgreSQL bağlantısı, TLS ve kimlik bilgileri dağıtımın güvenli bağlantı yapılandırmasından gelir.

## Yetkili adaptör sözleşmesi

Bu uçlar Memobot’un normalleştirilmiş adaptör sözleşmesidir. Gelecekte bağlanacak sağlayıcı, izin verilen belgeli API üzerinden bu sözleşmeye eşlenebilir. Ajanın doğrudan tükettiği sözleşme [provider.ts](../server/bist/provider.ts) dosyasındadır.

- `GET catalog` yanıtı `{ instruments, intervals, maxBatchSize, documentedDelaySeconds }` alanlarını verir. Enstrümanlar güncel etkin `market: "BIST"`, `assetType: "equity"` ve `currency: "TRY"` kayıtlarıdır. Her kayıt `symbol`, `companyName`, varsa `isin` ve doğrulanmış `indices` üyeliklerini (`BIST30`, `BIST100`) taşır. `intervals` yalnızca kaynaktaki gerçek OHLCV biçimlerinden `15m`, `1d`, `1w` değerlerini içerir. Belgelenmiş gecikme varsa saniye olarak, yoksa `0` olarak verilir.
- `GET calendar?from=YYYY-MM-DD&through=YYYY-MM-DD` dahilî aralıktaki **her İstanbul tarihini** döndürür. Yanıt `{ timezone: "Europe/Istanbul", reference, days }` biçimindedir. Her gün `{ date, bars: [{ start, end }] }` içerir. `bars` resmî seans fazlarına uygun beklenen mum aralıklarıdır. İşlem olmayan günlerde boş dizi kullanılır. Seans araları ve yarım gün sınırları adaptör tarafından resmî takvimle eşlenir. Her zaman damgası RFC 3339 biçiminde açık UTC ofsetli olmalıdır.
- `POST candles` gövdesi `{ timeframe, ranges: [{ symbol, from, through }] }` biçimindedir. `from` mum başlangıcının alt sınırı, `through` mum sonunun üst sınırıdır. `{ candles: [...] }` yanıtındaki her mum `symbol, timeframe, start, end, sourceAt, open, high, low, close, volume, closed, adjustment, corporateActionsVerified` içerir. `publishedAt` varsa kaynağın doğrulanabilir yayın zamanıdır. `sourceAt` kaynaktaki olay zamanı, `start/end` resmî seans sınırlarına eşlenmiş mum aralığıdır. Hacim pay adedi olarak negatif olmayan tam sayıdır. `adjustment` değeri `RAW`, `ADJUSTED` veya `UNKNOWN` olur. Kurumsal işlemler doğrulandıysa `corporateActionAffectsSeries` de açıkça bildirilir. Adaptör kendi sağlayıcısının sayfalamasını ve kota sınırlarını gözeterek istenen aralıktaki mevcut kayıtları döndürür.
- `429` yanıtı için `Retry-After` saniye veya HTTP tarihi olarak verilebilir. Ajan bekleme süresini PostgreSQL’e yazar. HTTP hataları, zaman aşımı ve bozuk JSON durum API’sinde neden kodlarıyla açıklanır.

## Kalite ve saklama

Mumlar PostgreSQL’de sağlayıcı, sembol, zaman dilimi ve UTC başlangıcına göre tekilleştirilir. Aynı kayıt yeniden geldiğinde ilk kayıt zamanı korunur. Sağlayıcının kapalı mumu, aynı aralığın türetilmiş mumundan önceliklidir. Günlük ve haftalık birleştirme yalnızca takvimdeki gerekli kapanmış 15 dakikalık mumlar mevcutsa yapılır. Kurumsal işlemden etkilenen uyumsuz fiyat serileri birleştirilmez.

Ajan, yapılandırılan takvim ve tarihçe penceresindeki eksik mumları sayar. Artımlı istekler en yeni kayıt ve kısa örtüşme aralığından başlar. Gün içi desteği olmayan kaynakta geçerli günlük veya haftalık veri varsa mod `EOD_ONLY` olur. `DELAYED_15M` için sağlayıcı 900 saniyeyi belgelemeli ve mumun kaynak ve yayın zamanları bu gecikmeyi desteklemelidir. Kullanıcıya ayrıca kaynak olayıyla sisteme giriş arasındaki ölçülen süre gösterilir.

Son beklenen mum kaynakça kapsanmıyorsa önbellek yaşıyla birlikte `STALE` veya `PARTIAL` gösterilir. Hiç geçerli kapsama alınamaması, bağlantı sorunu veya zaman aşımı `SOURCE_UNAVAILABLE` nedenleridir. Eksik geçmiş, doğrulanamayan kurumsal işlem, şema, takvim, kota ve depolama hataları ayrı durum ve neden kodlarıyla saklanır.

## Doğrulama

`npm test` kaynağı doğrulama, takvim, OHLCV ve HTTP adaptör testlerini çalıştırır. PostgreSQL entegrasyonunu da çalıştırmak için ayrı, boş bir test veritabanının bağlantısını `BIST_TEST_DATABASE_URL` ile verin. Testler yapay fixture kullanır.

## Teknik stratejiler için isteğe bağlı alanlar

Adaptör, geçerli fiyat adımını `tickSize` ile sunabilir. CVD için yalnızca gerçek işlem yönü ayrımı doğrulanmışsa `aggressor: { source: "TRADE_SIDE", buyVolume, sellVolume }` gönderilir. İki hacim değeri negatif olmayan tam sayılardır ve toplamları mum hacmine eşittir. [Teknik Strateji Ajanı](bist-technical-strategy.md)
