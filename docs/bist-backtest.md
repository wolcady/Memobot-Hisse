# Backtest / Tarihsel Doğrulama

**Tarihsel Doğrulama** sayfası, PostgreSQL'de kayıtlı BIST kararlarının sonraki fiyat davranışını ölçer. Dönem, kapsam, semboller, aralık, ufuklar, benchmark ve maliyetler seçildikten sonra **Veri hazırlığını kontrol et** çalıştırılır. Ekran sembol bazında fiyat, boşluklar, kurumsal düzeltme, arşiv başlangıç zamanları ve endeks kapsamını gösterir. **Backtest çalıştır ve kaydet** uygun veriyle rapor oluşturur. Rapor sıraları özgün ajan kaydına bağlanır.

## Analiz kapsamları

| Kapsam | Kullanılan kayıt |
| --- | --- |
| Birleşik | Orkestratörün özgün arşiv kaydındaki F, T, S, etiket, sürüm ve eşikler. Kayıtlı fiyat, temel rapor ve Haber/KAP kapsamı doğrulanır. Aralık günlük veya haftalıktır. |
| Teknik | Seçili aralıktaki ölçülebilir `READY` strateji kararları. Kayıtlı AL, SAT/ÇIKIŞ ve BEKLE kullanılır. BEKLE raporda NÖTR olarak gösterilir. T eksikse fiyat hareketi ölçülebilir ve puan boş kalır. |
| Temel | Temel Ajanın yayımlanma zamanı doğrulanmış, yeterli kapsamlı F kaydı. Arşivdeki sektör modeli ile kategori ağırlıkları korunur. Gözlem etiketi TEMEL PUAN olur. |
| Haber/KAP | Olayın seçili sembole eşleşen ilk zaman damgası doğrulanmış arşiv sürümü, kayıtlı yönü ve yayın zamanı. Ölçüm erişildiği zamanda başlar. İptal bildirimleri tek başına sinyal oluşturmaz. |

Mevcut 20 temel gösterge ve sektör kuralları kaynağında kalır. Temel kayıt ekranı ham, eksik ve uygulanamaz değerleri gösterir. Teknik filtreler mevcut strateji kataloğunu kullanır. Funding/OI ve Cross-Crypto ölçüm kapsamı dışındadır. CVD için arşivde gerçek alış ve satış hacmi, mum hacmi toplamı ve girdi zamanlarının doğrulanması gerekir. [Temel Analiz kılavuzu](bist-fundamental-agent.md) · [Teknik kayıt kataloğu](bist-technical-strategy.md)

### Zaman ve özgün karar

Birleşik ölçüm kayıttaki S ve etiketi doğrudan kullanır. Eşikler yeniden hesaplanmaz veya optimize edilmez. Kayıtlı `bist-decision-1` sürümünde S = %60 F + %40 T. Yüksek risk koşulunda kayıtlı kural S < 30 iken en az bir bileşenin 35'in altında olmasını kontrol eder. İstek tanımında bu sınır iki bileşen için belirtilmişti. Rapor arşiv kuralını gösterir. Haber veya KAP'tan ayrı puan alınmaz. [Karar modeli](bist-decision-agent.md)

Ölçüme girişte kararın kaydedildiği zaman esas alınır. Yeni teknik kayıtlar oluşturulma zamanını ayrıca saklar. Eski teknik kayıtlarda mevcut karar zamanı kullanılır. Yeni Orkestratör kayıtları özgün karar veya geçmiş tekrar oynatımı olarak işaretlenir. Eski birleşik kaydın özgün kabul edilmesi için kayıt ve analiz İstanbul'da aynı güne ait olmalı ve piyasa görüntüsü analiz anında alınmış olmalıdır. Sonradan oluşturulan geçmiş tekrar oynatımları örnekleme alınmaz. Temel tabloların kullanılan sürümü, teknik girdilerin kapanışları ve Haber/KAP olaylarının erişim zamanları karar anıyla karşılaştırılır.

Seçili kapsamda birleşik kayıt yetersizse ekran **Tam tarihsel doğrulama yapılamıyor** gösterir. Alt kapsam ayrı seçilir. Mevcut Teknik Ajan toplu `technical_score` üretmediğinden bunun eksik olduğu arşivler birleşik ölçüm sağlamaz. Teknik kapsam, gerekli fiyat ve strateji kayıtları varsa kullanılabilir. Arşivde hangi tarihten beri verinin bulunduğu seçime ve kurulumdaki PostgreSQL kayıtlarına bağlıdır.

## Fiyat ve endeks kurulumu

İki fiyat yolu bulunur. Yerel tarihsel dosya yapılandırılırsa tek kaynak olarak o dosya okunur. Diğer durumda Veri Ajanının mevcut PostgreSQL günlük mumları ve doğrulanmış BIST seans takvimi kullanılır. Veri Ajanı pay verisi sağladığı için endeks ve tarihsel evren ayrıca bir kaynaktan gelir.

| Ayar | Anlamı |
| --- | --- |
| `DATABASE_URL` | Mevcut ajan ve arşiv veritabanı. |
| `BIST_BACKTEST_HISTORY_FILE` | İsteğe bağlı yerel JSON fiyat, takvim, endeks ve tarihsel evren dosyası. Ücretli akış gerektirmez. |
| `BIST_BACKTEST_ADJUSTMENT_METHOD` | Veri Ajanı günlük mumları kullanıldığında sağlayıcının bölünme, nakit temettü ve sermaye artışı düzeltme yöntemi. Sağlayıcı gerçekten belgelediğinde açıklamayı girin. Mumun `ADJUSTED` ve kurumsal işlemlerinin doğrulanmış olması da gerekir. |

Yerel dosya karar veya puan almaz. Rapor yalnızca veritabanındaki özgün ajan kayıtlarını kullanır. Dosya 32 MiB'a kadar olabilir. Kayıtları bir seferde tamamlanmış kaynak sürümü olarak değiştirin.

### Yerel JSON yapısı

- `source: { name, version, updatedAt, reference }`. Sürüm ve güncelleme zamanı fiyat görüntüsünü tanımlar. Kaynak referansı HTTPS adresidir.
- `calendar: { from, through, timezone: "Europe/Istanbul", reference, days }`. Dahilî aralıktaki her gün sıralı yer alır. Açık gün `{ date, openAt, closeAt }`, kapalı gün `{ date, openAt: null, closeAt: null }` olur. İlk ve son saatler gerçek BIST seansına aittir.
- `equities: [{ symbol, adjustment, rows, noTrade? }]`. `adjustment: { verified: true, method, actions: ["SPLIT", "CASH_DIVIDEND", "CAPITAL_INCREASE"] }` kaynakta doğrulanan ortak fiyat bazını tanımlar. Günlük satır `{ date, open, close, volume, availableAt }` biçimindedir. Açılış ve kapanış aynı düzeltilmiş bazdadır. Hacim pozitif tam sayıdır. `noTrade`, resmi seans bulunduğu hâlde bu sembolde işlem gerçekleşmediği kaynakça teyit edilmiş tarihleri içerir. Bir tarih hem `rows` hem `noTrade` içinde yer alamaz.
- `benchmarks?: [{ symbol, name, kind, rows }]`. BIST 100 için sembol `XU100` olur. `kind` fiyat endeksi için `price`, toplam getiri endeksi için `total_return`. Satır `{ date, open, close, availableAt }` biçimindedir. Sektör endeksi kodu evren kaydından eşlenir.
- `universe?: { from, through, reference, includesDelisted, members }`. `members` tarihsel listelemeyi ve sektör değişimlerini çakışmayan dönemlerle taşır. Her satır `{ symbol, from, through, sector?, benchmark?, delisted }` biçimindedir. Üyelik ve sektör dönemleri tarihsel referansta doğrulanmalıdır. `includesDelisted` kaynağın daha sonra kot dışı kalan payları kapsadığını bildirir.

Günler `YYYY-MM-DD`, zaman damgaları ofsetli RFC 3339 biçimindedir. Gün sonu satırı seans kapandıktan sonra erişilebilir olabilir. Tarihsel evren veya kot dışı kapsam kanıtı yoksa hayatta kalma yanlılığı uyarısı gösterilir. Uygulama bu boşluğu bugünkü hisse listesiyle doldurmaz.

## Ölçüm, örneklem ve kayıt

- Giriş, karar kaydından **sonra** açılan ilk gerçek seansın düzeltilmiş açılışıdır. Bir günlük ufuk o seansın kapanışında biter. Beş ve yirmi gün aynı giriş seansından başlayarak resmi işlem günlerini sayar. İlk açılış eksikse gözlem hesaplanamaz. Yalnızca doğrulanmış işlemsiz gün giriş öncesinde atlanır. Ufukta eksik seans veya henüz gerçekleşmemiş kapanış varsa getiri boş kalır.
- Brüt getiri = çıkış kapanışı ÷ giriş açılışı − 1. Fazla getiri = brüt getiri − aynı seans açılışı ile kapanışı arasındaki endeks getirisi. BIST 100 ve sektör ayrı eşleştirilir. Endeks tipi ve eşleşen örnek sayısı raporda yer alır.
- Maliyetli alım referansı = çıkış × (1 − kayma) × (1 − komisyon) ÷ [giriş × (1 + kayma) × (1 + komisyon)] − 1. Baz puan varsayımları iki tarafa da uygulanır. Bu sütun AL ve GÜÇLÜ AL gözlemlerindedir. SAT/ÇIKIŞ ve yüksek risk gözlemleri sonraki olağan fiyat değişimini gösterir. Vergi ve portföy getirisi hesaplanmaz.
- Pozitif ve negatif getiri oranları ölçülen örneklerin payıdır. Sıfır getiriler örneklemde kalır. Tüm sinyaller görünümü tekrarları korur ve aynı sembol/yöndeki örtüşen ufukları sayar. Benzersiz gün görünümü her sembol, yön ve İstanbul karar günü için ilk kaydı seçer. Seçim gelecekteki getiriden bağımsızdır.
- Her rapor çalışma kimliğini, filtreleri, kaynak sürümünü, veri ve ajan zamanlarını, kayıtlı eşikleri, düzeltme yöntemini, fiyat noktalarını, kapsamı ve özetleri saklar. Aynı kayıt ve fiyat sürümü aynı ölçümleri verir. Daha sonra gelen fiyat revizyonu yeni çalışmayı etkileyebilir. Önceki rapor arşivden okunur.
- Bir çalışmada en çok beş yıl, elle en çok 80 sembol ve toplam en çok 3.000 gözlem seçilebilir. Sonuçlar sayfalanır. Aynı kararın eski ve yeni fiyat sürümleri farklı çalışma kimliği taşır.

## API ve test

`POST /api/bist/backtests` gövdesi `{ action: "prepare" | "run", config }`. Hazırlık kontrolü kapsamı döndürür. Çalıştırma aynı kontrolleri yeniden uygular ve raporu PostgreSQL'e ekler. `GET /api/bist/backtests?run=<UUID>&offset=0` arşivlenmiş raporu ve gözlemleri döndürür. `&observation=<anahtar>` gözlemin özgün ajan görüntüsünü açar. [Ortak veri sözleşmesi](../shared/backtest.ts)

`npm test` zaman uyumunu, ileri ufukları, eksik ve işlemsiz seansları, kurumsal düzeltmeyi, benchmarkları, maliyetleri, örtüşmeleri ve tarihsel kaynak sürümlerini sınar. PostgreSQL entegrasyonu ayrı test veritabanına `BIST_TEST_DATABASE_URL` ile bağlanır. Test fiyatları uygulamada gerçek veri olarak kullanılmaz.

## BIST ve ABD strateji ve model doğrulama planı

MemoBot'un kendi stratejileri ve istatistik modelleri aynı yöntemle BIST ve ABD için sınanacak. İlk BIST denemesi SuperTrend veya AlphaTrend/EMA V2 stratejilerinden biriyle başlayacak. PyBroker, zaman sıralı geçmiş test ve ileri dönem doğrulaması için ilk adaydır. Çok sayıda gösterge, stop ve kâr al ayarını topluca karşılaştırmak gerektiğinde vectorbt değerlendirilecek. [PyBroker walk-forward](https://www.pybroker.com/en/latest/reference/pybroker.strategy.html) · [VectorBT örnekleri](https://vectorbt.dev/getting-started/usage/)

- MemoBot zaman damgalı sinyali, strateji ve model sürümünü, giriş koşulunu, varsa zarar kes ve kâr al seviyelerini test için sağlar. Geçmiş veriyle yeniden üretilen sinyaller simülasyon kaydı olarak etiketlenir. Özgün karar kayıtları ileri takipte kendi zaman damgalarıyla ölçülür.
- Karar V2'nin referans sürümü, istatistik katkısı çıkarılmış hali ve önceden belirlenmiş tek bir model eklenmiş hali aynı veri, dönem ve maliyet varsayımları altında kıyaslanır. Model yeniden eğitiliyorsa yalnızca test döneminden önce sonucu tamamlanmış örnekleri kullanır.
- BIST ve ABD sonuçları kendi tarihsel hisse evreni, seans takvimi, kurumsal işlemleri, işlem kısıtları ve kıyas endeksiyle ayrı hesaplanır. Örnek sayısı, başarı oranı, maliyet sonrası ortalama sonuç ve azami düşüş raporlanır. Aynı mumda stop ve hedefe ulaşılırsa, daha ince veri yokken stopa öncelik verilmesi önerilen test varsayımıdır.
- Geçmiş simülasyon, BIST ileri sinyal takibi ve ABD Alpaca PAPER dolumları ayrı kanıt olarak raporlanır. Doğrulama sonuçları çalışan strateji sürümünü veya eşikleri otomatik değiştirmez.

Bu bölüm tasarım kaydıdır. Uygulama kullanıcı “çalış” dediğinde başlar.
