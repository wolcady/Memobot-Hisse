# BIST Temel Analiz Ajanı

Hisse detayındaki **Temel Analiz** bölümü KAP raporlarını, gösterge puanlarını, kapsamı, riskleri ve kayıtlı teknik değerlendirmeyi gösterir. Her değerlendirme kaynak görüntüsü, puanlar, koşullar, gerekçe ve model sürümüyle PostgreSQL'e ayrı kayıt olarak eklenir. Karar geçmişi bu kayıtları okur. Puanlar model ölçütlerine uyumu gösterir. Etiketlerden emir veya portföy işlemi üretilmez.

## Kaynağı bağlama

KAP'ta şirketlerin yayımladığı özgün finansal raporları ve varsa düzeltilmiş sürümlerini kullanın. Bulut ağ geçidi KAP bildirim sorgusu bağlantısına 403 döndürdü. Canlı KAP alımı bu ortamda doğrulanamadı. Varsayılan kaynak durumu `SOURCE_NOT_CONFIGURED`. KAP'tan erişebildiğiniz raporları yerel dosyalara aktararak ücretli veri akışı kurmadan başlayabilirsiniz. [KAP bildirim sorgusu](https://www.kap.org.tr/tr/bildirim-sorgu)

| Sunucu ayarı | Kullanım |
| --- | --- |
| `DATABASE_URL` | Mevcut PostgreSQL veritabanı. Değerlendirme, teknik kayıt okuma ve karar arşivi için gerekli. |
| `BIST_FUNDAMENTAL_SNAPSHOT_DIR` | Tercih edilen yerel seçenek. Dizin içindeki `<SEMBOL>.json` dosyası aşağıdaki biçimdedir. Her değerlendirmede yeniden okunur. Dosyaları yazarken önce geçici bir dosyayı tamamlayıp sonra hedef adla değiştirin. |
| `BIST_FUNDAMENTAL_SOURCE_URL` | İsteğe bağlı uzak seçenek. `GET` isteğinde `symbol` ve RFC 3339 `asOf` parametrelerini alan HTTPS adaptörünün tam adresi. |
| `BIST_FUNDAMENTAL_USAGE_REFERENCE` | Uzak akış için doğrulanmış kullanım koşullarının HTTPS referansı. Eksikse `LICENSE_UNVERIFIED`. |
| `BIST_FUNDAMENTAL_TOKEN` | Uzak adaptör gerektiriyorsa kullanılan sunucu tarafı Bearer token. |

İki kaynak tanımlandığında yerel dizin kullanılır. Her iki kaynak da aynı JSON sözleşmesini kullanır. Rapor PDF'leri veya Excel tabloları aktarımdan önce bu formata eşlenir. Gösterge için kaydı doğrulanamayan değerleri `null` bırakın veya alanı atlayın. Dosyada bulunamayan sembol ya da başarısız bağlantı `SOURCE_UNAVAILABLE`, doğrulamadan geçmeyen içerik `SCHEMA_ERROR` kaynak durumuyla gösterilir. Geliştirme ve üretim aynı API'yi sunar.

### Şirket, rapor ve fiyat sözleşmesi

- Üst nesne `{ subject, peers }` biçimindedir. `subject` istenen BIST sembolünü içerir. `peers` BIST emsalleridir. Şirket nesnesi `symbol`, `market: "BIST"`, `assetType: "equity"`, `profile`, `subsector`, `sector`, `bistGroup`, `classifiedAt`, `reports` ve isteğe bağlı `quotes` ile `dividends` dizilerini taşır. `classifiedAt` kullanılan sektör sınıflandırmasının geçerli ve bilinir hâle geldiği anı gösterir. Geçmiş değerlendirme için o tarihte bilinen şirket listesini ve sınıflandırmayı sağlayın. Profil anahtarları `industrial`, `bank`, `insurance`, `reit` ve `holding`. Bilinmeyen veya analiz tarihinden sonra geçerli bir profil `SECTOR_PROFILE_REQUIRED` üretir.
- Rapor `symbol`, `id`, `disclosureId`, resmi KAP alan adındaki `url`, `source: "KAP"`, `comparisonBasis: "COMPANY_FILING"`, `currency: "TRY"`, `unit` (`TRY`, `THOUSAND_TRY`, `MILLION_TRY`), `statementType` (`CONSOLIDATED`, `STANDALONE`), `period: { fiscalYear, quarter, periodEnd }`, `publishedAt`, `updatedAt`, `basis` ve `rows` içerir. `publishedAt` ilk kamuya açıklanma zamanı, `updatedAt` bu sürümün kamuya açıklandığı zamandır. İlk sürümde aynı zamanları verin. Düzeltmeler için önceki sürümü de saklayın. Kaynak indirme zamanını bu alanlara yazmayın.
- `basis` nesnesi `{ standard, date }` biçimindedir. `TMS29`, `IAS29` veya `OTHER_RESTATED` için tarih, raporun dönem sonu satın alma gücü tarihidir. `NOMINAL` için tarih `null` olur. Satır `{ period, kind, basisDate, incomeYtd?, cashYtd?, balance?, eps?, propertyArea? }` biçimindedir. `kind` bir ana dönem satırı için `CURRENT`, önceki karşılaştırmalı satırlar için `COMPARATIVE`. Satırların `basisDate` değeri rapor bazıyla aynı olmalıdır. Bir satırın parasal alanları rapor birimindedir. `capex`, faiz gideri ve faizli borçlar pozitif tutar olarak aktarılır. Tanınan alan adları rapor sözleşmesinde tanımlıdır. [Alan tanımları](../server/fundamental/reports.ts)
- `eps` nesnesi `dilutedQuarter`, `dilutedYtd`, `basicQuarter`, `basicYtd` anahtarlarını kabul eder. Her değer `{ value, basis, weightedShares? }` biçimindedir. `value` hisse başına TL'dir. `basis` bedelli, bedelsiz ve bölünme düzeltmelerinden sonra aynı hisse bazını tanımlar. `propertyArea` aynı fiziksel birimde `occupied` ve `leasable` alanlarını kabul eder. `audit` isteğe bağlı `opinion` (`CLEAN`, `QUALIFIED`, `ADVERSE`, `DISCLAIMER`), `materialGoingConcern` ve `materialRestatement` alanlarını taşır. Denetim alanlarını yalnızca raporda doğrulandığında doldurun.
- `quotes` kayıtları `{ priceAt, availableAt, price, marketCap, shareBasis, currency: "TRY", verified: true, source, url }` biçimindedir. `marketCap` TL, `price` hisse başına TL'dir. Günlük kapanış kullanılabilir. Analiz anında erişilebilir en yakın fiyat ve piyasa değeri kullanılır. Yaşı yedi günü aşan gözlemler kapsam dışıdır. Geçmiş yüzdelikler için her eski raporun yayın zamanında bilinen tarihli fiyat kayıtları gerekir.
- `dividends` kaydı `{ from, through, availableAt, cashTotal, cashPerShare, shareBasis, basis, complete: true, currency: "TRY", url }` biçimindedir. KAP açıklamalarından doğrulanmış, analiz gününde biten 12 aylık pencereyi kullanın. `cashTotal` TL, `cashPerShare` hisse başına TL'dir. Toplam nakit tutar finansal raporla aynı satın alma gücünde, hisse başı tutar fiyat kaydıyla aynı hisse bazında olmalıdır. Doğrulanmış temettü ödememe durumunu `0` ile gösterin. Veri eksikse `null` kullanın.

Tüm zaman damgaları saat dilimi içeren RFC 3339 biçimindedir. Dönem ve pencere günleri `YYYY-MM-DD` biçimindedir. Arayüz zamanları İstanbul saatinde gösterir.

## Dönem hesabı ve karşılaştırma

Kesim anında kamuya açık en son rapor dönemi seçilir. Aynı dönemde varsa konsolide tablo kullanılır. Ardından o türün en son yayımlanan sürümü alınır. Ana raporun şirketçe yayımlanmış düzeltilmiş satırları önceliklidir. Ek satırlar aynı tablo türü ve satın alma gücü standardı/tarihi doğrulanırsa kullanılır. Bu sürüm satın alma gücü düzeltmesini kaynak verisinde doğrular. Ortak bazda yayımlanmış değer bulunamadığında o hesap eksik kalır.

Q1 üç aylık toplamdır. Q2 altı aydan üç ayın, Q3 dokuz aydan altı ayın ve Q4 yıldan dokuz ayın çıkarılmasıyla hesaplanır. TTM son dört tamamlanmış, ardışık çeyreğin toplamıdır. İkinci TTM, kendisinden önceki dört bağımsız çeyrektir. Dönem sonu bilanço bakiyeleri alınır. Stok ortalaması gereken oranlar için dört çeyrek ayrılmış dönem açılışı ve kapanışı kullanılır. EPS için öncelik doğrulanmış seyreltilmiş çeyrek serisidir. Birikimli EPS yalnızca aynı düzeltilmiş hisse bazında ve aynı ağırlıklı hisse sayısıyla farklanır. Tutarlı temel EPS serisi, ilgili dönem aralığında seyreltilmiş EPS yayımlanmamışsa kullanılabilir.

Pozitif ve anlamlı tutar gerektiren paydalarda başlangıç sınırı 1 TL, EPS büyümesinde 0,0001 TL'dir. Kâr veya EPS işaret değiştirdiğinde ve önceki değer sıfıra yakınken büyüme yüzdesi verilmez. Nominal rapordan reel hasılat büyümesi hesaplanmaz. Büyüme yüzdeliklerinde nominal ve satın alma gücü düzeltilmiş sonuçlar ayrı tutulur.

## Finans dışı faaliyet şirketleri

Ağırlık sütunu gösterge başına **nominal toplam puan ağırlığını** gösterir. Kategori ağırlıkları büyüme %15, kârlılık %25, nakit kalitesi %20, finansal dayanıklılık %20 ve değerleme/temettü %20'dir.

| ID | Gösterge | Formül | Yön | Nominal ağırlık |
| --- | --- | --- | --- | ---: |
| M01 | Reel hasılat büyümesi | Aynı satın alma gücünde TTM hasılat ÷ önceki TTM hasılat − 1 | Yüksek | %5 |
| M02 | Esas faaliyet kârı büyümesi | TTM EBIT ÷ önceki TTM EBIT − 1 | Yüksek | %5 |
| M03 | Hisse başı kâr büyümesi | Tutarlı düzeltilmiş TTM EPS ÷ önceki TTM EPS − 1 | Yüksek | %5 |
| M04 | Brüt marj | TTM brüt kâr ÷ TTM hasılat | Yüksek | %5 |
| M05 | Faaliyet marjı | TTM EBIT ÷ TTM hasılat | Yüksek | %5 |
| M06 | Net kâr marjı | TTM ana ortaklık net kârı ÷ TTM hasılat | Yüksek | %5 |
| M07 | ROE | TTM ana ortaklık net kârı ÷ ortalama ana ortaklık özkaynağı | Yüksek | %5 |
| M08 | ROIC | EBIT × (1 − TTM efektif vergi oranı) ÷ ortalama yatırılan sermaye. Sermaye = faizli borç + toplam özkaynak − nakit. Vergi oranı = TTM vergi gideri ÷ TTM vergi öncesi kâr. | Yüksek | %5 |
| M09 | Kârın nakde dönüşümü | TTM işletme nakit akışı ÷ pozitif TTM ana ortaklık net kârı | Yüksek | %20 ÷ 3 |
| M10 | Serbest nakit akışı marjı | TTM (işletme nakit akışı − yatırım harcaması) ÷ TTM hasılat | Yüksek | %20 ÷ 3 |
| M11 | Serbest nakit akışı getirisi | TTM serbest nakit akışı ÷ analiz anındaki piyasa değeri | Yüksek | %20 ÷ 3 |
| M12 | Cari oran | Dönen varlık ÷ kısa vadeli yükümlülük | Hedef aralık | %5 |
| M13 | Net borç / EBITDA | (Kısa ve uzun faizli borç − nakit) ÷ pozitif TTM EBITDA | Düşük | %5 |
| M14 | Faiz karşılama | TTM EBIT ÷ pozitif TTM faiz gideri | Yüksek | %5 |
| M15 | Borç / özkaynak | Faizli borç ÷ pozitif ana ortaklık özkaynağı | Düşük | %5 |
| M16 | Temettü ödeme oranı | 12 aylık nakit temettü ÷ pozitif TTM ana ortaklık net kârı | Hedef aralık | %4 |
| M17 | Temettü verimi | 12 aylık düzeltilmiş hisse başı temettü ÷ analiz anındaki hisse fiyatı | Hedef aralık | %4 |
| M18 | F/K | Analiz anındaki piyasa değeri ÷ pozitif TTM ana ortaklık net kârı | Düşük | %4 |
| M19 | FD/FAVÖK | (Piyasa değeri + faizli borç + azınlık payı − nakit) ÷ pozitif TTM EBITDA | Düşük | %4 |
| M20 | PD/DD | Analiz anındaki piyasa değeri ÷ pozitif ana ortaklık özkaynağı | Düşük | %4 |

Faizli borç, finansman niteliğindeki kısa ve uzun borçlardan oluşur. Ticari borçlar ve faizsiz yükümlülükler kapsam dışıdır. Firma değeri girdileri aynı finansal tablo kapsamındadır. Bireysel tabloda azınlık payı sıfır kabul edilir. F/K büyüme ve kârlılık, PD/DD ise ROE ile birlikte gösterilir.

## Banka, sigorta, GYO ve holding modelleri

Kategori ağırlıkları aynıdır. Aşağıdaki her hücrede belirtilen ağırlık **gösterge başına nominal ağırlıktır**. Uygun veri yoksa ilgili sektör profili yetersiz veri döndürür.

| Profil | Kategori | Formüller | Ağırlık |
| --- | --- | --- | ---: |
| Banka | Büyüme | Net ücret/komisyon büyümesi = TTM net ücret ve komisyon geliri ÷ önceki TTM − 1 | %15 |
| Banka | Kârlılık | Net faiz marjı = TTM net faiz geliri ÷ ortalama faiz getirili varlık. Maliyet/gelir = TTM faaliyet gideri ÷ TTM net faaliyet geliri. ROA = TTM ana ortaklık net kârı ÷ ortalama varlık. ROE = M07. | %6,25 |
| Banka | Nakit / varlık kalitesi | TGA = takipteki kredi ÷ brüt kredi. TGA karşılık kapsamı = TGA karşılığı ÷ TGA. Risk maliyeti = TTM kredi değer düşüklüğü gideri ÷ ortalama brüt kredi. | %20 ÷ 3 |
| Banka | Dayanıklılık | Sermaye yeterliliği = düzenleyici sermaye ÷ risk ağırlıklı varlık. Kredi/mevduat = brüt kredi ÷ mevduat. | %10 |
| Banka | Değerleme | F/K, PD/DD, ödeme oranı ve temettü verimi = M18, M20, M16, M17. | %5 |
| Sigorta | Büyüme | Prim büyümesi = TTM brüt yazılan prim ÷ önceki TTM − 1. | %15 |
| Sigorta | Kârlılık | Hasar oranı = TTM gerçekleşen hasar ÷ kazanılmış prim. Gider oranı = TTM sigortacılık gideri ÷ kazanılmış prim. Birleşik oran = hasar ve gider toplamı ÷ kazanılmış prim. ROE = M07. | %6,25 |
| Sigorta | Nakit / varlık kalitesi | Yatırım geliri getirisi = TTM yatırım geliri ÷ ortalama yatırım varlıkları. | %20 |
| Sigorta | Dayanıklılık | Solvency oranı = mevcut sermaye ÷ gerekli sermaye. | %20 |
| Sigorta | Değerleme | F/K, PD/DD, ödeme oranı ve temettü verimi = M18, M20, M16, M17. | %5 |
| GYO | Büyüme | Kira geliri büyümesi = TTM kira geliri ÷ önceki TTM − 1. | %15 |
| GYO | Kârlılık | Doluluk = dolu alan ÷ kiralanabilir alan. Net kira faaliyet marjı = TTM net gayrimenkul faaliyet geliri ÷ TTM kira geliri. | %12,5 |
| GYO | Nakit / varlık kalitesi | FFO ve AFFO getirileri = TTM raporlanan FFO veya AFFO ÷ piyasa değeri. | %10 |
| GYO | Dayanıklılık | Faizli borç ÷ raporlanan gayrimenkul gerçeğe uygun değeri. | %20 |
| GYO | Değerleme | Net aktif değer iskontosu/premi = 1 − piyasa değeri ÷ raporlanan net aktif değer. Ödeme oranı ve temettü verimi = M16, M17. | %20 ÷ 3 |
| Holding | Büyüme | İştirak portföyü büyümesi = kapanış portföy değeri ÷ önceki yıl eş dönem değeri − 1. | %15 |
| Holding | Kârlılık | ROE = M07. İştirak portföyü geliri = TTM portföy geliri ÷ ortalama portföy değeri. | %12,5 |
| Holding | Nakit / varlık kalitesi | TTM solo holding işletme nakit akışı ÷ ortalama iştirak portföyü değeri. | %20 |
| Holding | Dayanıklılık | (Solo faizli borç − solo nakit) ÷ iştirak portföyü değeri. | %20 |
| Holding | Değerleme | Net aktif değer iskontosu/premi = 1 − piyasa değeri ÷ raporlanan net aktif değer. Ödeme oranı ve temettü verimi = M16, M17. | %20 ÷ 3 |

## Puanlama ve risk

Her gösterge `0,70 × emsal yüzdeliği + 0,30 × kendi geçmiş yüzdeliği` formülüyle 0–100 ölçeğinde puanlanır. Emsaller aynı profil ve aynı rapor döneminden seçilir. Her gösterge için en az beş geçerli emsal aranır. Alt sektör yetersizse daha geniş sektör, o da yetersizse BIST sektör grubu kullanılır. Seçilen grup açıklamada yer alır. Şirket geçmişi son beş yılda kamuya açık hâle gelen, en çok 20 eski çeyrekten oluşur. Her gösterge için en az beş geçerli geçmiş gözlemi gerekir. Eski gösterge verileri ilgili çeyreğin ilk uygun rapor sürümü yayımlandığındaki bilgiyle hesaplanır.

Emsal dağılımının %5 ve %95 yüzdelikleri hesaplanır. Şirketin, emsallerin ve geçmiş gözlemlerin puanlamaya giren değerleri bu aralıkta tutulur. Ham değerler ekranda görünür. Eşit gözlemler ortalama sıra alır. Düşük değer istediğimiz ölçütlerde sıra ters çevrilir. Hedefli göstergelerde orta %50'lik emsal aralığı ve başlangıç sınırları kullanılır. Cari oran sınırları 1–3×, brüt kredi/mevduat 0,6–1,3×, ödeme oranı %20–%100 ve temettü verimi %0–%20'dir. Puanlama aralığa olan uzaklığı ölçer. Temettü pozitif kârı veya serbest nakit akışını aşıyorsa ilgili gösterge puanı en çok 35 olur. Karşılanabilirlik doğrulanamadığında ham değer gösterilebilir ve puan boş kalır. Ödeme olmadığı doğrulanmışsa göstergeler `N/A` olur.

Kategori ortalaması kategori içindeki geçerli göstergelerin yapılandırılmış ağırlıklarını kullanır. Varsayılan gösterge ağırlıkları kendi kategorilerinde eşittir. Temel puan beş kategori puanının ağırlıklı toplamıdır. Nominal göstergelerin en az %75'i puanlanmış olmalı ve her kategoride en az bir geçerli gösterge bulunmalıdır. Eksik, N/A ve emsali/geçmişi yetersiz göstergeler kapsamı azaltır. Geçerli 0 puan kapsamda sayılır. Eşik ve ağırlıklar `bist-fundamental-1` sürümü için başlangıç varsayımıdır. [Model yapılandırması](../server/fundamental/config.ts)

Negatif özkaynak ve doğrulanmış olumsuz denetim görüşü, görüş vermekten kaçınma veya önemli süreklilik belirsizliği ciddi risktir. Sınırlı olumlu denetim görüşü ve 1'in altında faiz karşılama kritik bayraktır. Kritik bayraklar alım etiketlerini engeller. Tekrarlayan faaliyet zararı veya negatif işletme nakit akışı, negatif EBITDA, 4× üzeri net borç/EBITDA, temettü sorunu ve önemli tablo düzeltmesi ayrı uyarılar olarak gösterilir.

## Temel ve teknik karar

Teknik Ajanın aynı sembol için kesim anında kayıtlı `technical_score` değeri 0–100 arasındaysa T olarak aynen alınır. Varsa `technical_reason` olduğu gibi gösterilir. Strateji sinyalleri puana çevrilmez. Mevcut teknik üretici 16 stratejinin kararlarını yayımlar ve toplu `technical_score` alanı üretmez. Bu koşulda yeterli finansal veri varsa F gösterilir, T, S ve birleşik etiket boş kalır. F eksikse varsa T gösterilir ve birleşik sonuç boş kalır.

Her iki puan varsa `S = 0,60 × F + 0,40 × T`. Karar için S'nin hesaplanan değeriyle ilk karşılanan kural uygulanır. Arayüz puanları en çok iki ondalıkla gösterir.

| Öncelik | Koşul | Etiket |
| ---: | --- | --- |
| 1 | Doğrulanmış ciddi risk veya S < 30 ve F ya da T < 35 | GÜÇLÜ SAT/YÜKSEK RİSK |
| 2 | Pozisyon elde ve Teknik Ajanın geçerli, kayıtlı SAT/ÇIKIŞ sinyali var | SAT/ÇIKIŞ |
| 3 | Puan farkı en az 25 | NÖTR |
| 4 | S < 45 | SAT/ÇIKIŞ |
| 5 | S ≥ 80, F ≥ 70, T ≥ 60 ve kritik risk bulunmuyor | GÜÇLÜ AL |
| 6 | S ≥ 65, F ≥ 55, T ≥ 50 ve kritik risk bulunmuyor | AL |
| 7 | Diğer geçerli puan bileşimleri | NÖTR |

Pozisyon yokken SAT/ÇIKIŞ ve yüksek risk açıklamasında “Yeni alım önerisi yok” ifadesi gösterilir. Raporun satın alma gücü bazı, gösterge kapsamı, puan ayrışması ve ilgili riskler aynı karar kaydında görünür.

## API, geçmiş ve test

- `GET /api/bist/fundamentals?symbol=SEMBOL` son kaydı, kaynak yapılandırmasını ve son 20 kayıt kimliğini döndürür. `&run=<UUID>` arşivlenmiş belirli bir kararı açar.
- `POST /api/bist/fundamentals`, `application/json` ile `{ "symbol": "...", "holding": false }` alır ve değerlendirmeyi arşivler. Geçmiş bilgiye bağlı bir değerlendirme için `asOf` alanına saat dilimli zaman damgası verin. `technicalRunId` verilirse aynı sembolün kesim anına kadar mevcut olan belirli kaydı kullanılır. Diğer durumda o anda mevcut en son teknik kayıt seçilir.
- Arşivde veri kümesinin o ana kadar erişilebilir, TL'ye normalize edilmiş hâli ve özgün teknik kayıt saklanır. Daha sonra eklenen bir rapor veya yeni teknik değerlendirme eski kararın puanına ya da gerekçesine uygulanmaz.
- `npm test` formülleri, karşılaştırmaları, kapsamı ve sınıflandırmayı sınar. Ayrı test veritabanı için `BIST_TEST_DATABASE_URL` verildiğinde HTTP ve PostgreSQL arşiv testleri de çalışır. Test verileri örnektir ve üretim kaynağına yüklenmez.
