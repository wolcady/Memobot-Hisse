# MemoBot Hisse V1 BIST ve ABD İş Planı

**Durum · 5 Aralık 2026, İstanbul.** Kullanıcı uygulamayı başlattı. Önceki devirde pazartesi için ayrılan iş kaldırıldı.

BIST mevcut tarama, analiz, rapor ve Telegram akışını sürdürür. Bu planda BIST’e kendi stratejilerini ve istatistik modellerini geçmişte doğrulama çalışması eklenir. ABD ilk sürümü seçilebilir NYSE ve Nasdaq evrenini, V2 karar akışını, otomatik Alpaca PAPER hisse emirlerini ve ayrı bir CALL / PUT / BEKLE öneri ekranını kapsar. Opsiyonlar öneri ve sanal izleme kapsamında kalır.

Her madde, karşısındaki kabul koşulu doğrulandığında `[x]` olur. Tamamlanan maddeye tarih ve dayanak olan dosya, rapor veya gözlem eklenir. Sağlayıcı, eşik ve sürüm seçimi gerektiren maddelerin dayanağı karar kaydıdır.

### İlk altyapı adımları

- [x] **Yerel ABD ekranını mevcut uygulamaya bağla.** Piyasa menüsüne ABD ekranı, kalıcı NYSE/Nasdaq seçimi ve kotasyon çakışmalarını kontrol eden Alpaca varlık isteği eklendi. 5 Aralık 2026 · [Arayüz](../src/pages/UsMarket.tsx) · [Yerel servis](../server/us/runtime.ts)
- [x] **Mevcut Bağlantılar ekranını genişlet.** Alpaca PAPER anahtarları mevcut şifreli depoya, isteğe bağlı SEC erişim e-postası kendi bağlantı grubuna bağlandı. PAPER hesap ve seans kontrolü ile hisse pozisyonları/açık emirlerin okunması eklendi. 5 Aralık 2026 · [Bağlantı ekranı](../src/components/ConnectionSettings.tsx) · [PAPER adaptörü](../server/us/alpaca.ts)
- [x] **İlk kaynak okuma yolunu ekle.** Alpaca IEX/SIP günlük grafik, tam seans kapsamı varsa 52 hafta tepe/dip, doğrudan SEC yıllık finansal okuma ve eksik kayıtlar için durdurulabilir arşiv yükleme eklendi. 5 Aralık 2026 · [PAPER veri adaptörü](../server/us/alpaca.ts) · [SEC adaptörü](../server/us/sec.ts)
- [x] **Opsiyon zinciri için ilk ekranı bağla.** Seçili dayanak ve vadede gösterge veya OPRA kotasyonundan CALL/PUT sözleşme listesi, alış/satış ve kotasyon zamanı okunur. 5 Aralık 2026 · [Opsiyon ekranı](../src/pages/UsOptions.tsx)

Bu dört alt adımın kaynak ve sözdizimi kontrolü tamamlandı. OpenBB karşılaştırması ve sağlayıcıyla uçtan uca doğrulama ana kabul kapsamındadır.

### Temel filtre, teknik tarama ve risk ön kontrolü

- [x] **Sektör profili ve temel filtre arayüzü.** Yıllık finansallar SEC SIC gruplarına göre değerlendiriliyor. Asgari/azami eşikler, eleme ve puan katkısı, kabul edilen dönem yaşı ve sürüm arayüzden yönetiliyor. Eksik kritik veri ve profilsiz sektör için inceleme durumu gösteriliyor. 5 Aralık 2026 · [Filtre](../server/us/fundamental-filter.ts) · [Arayüz](../src/pages/UsFundamentalFilters.tsx)
- [x] **SEC bildirim dizininden güncelleme.** Elle başlatılan veya açılış öncesi isteğe bağlı çalışan iş, son 14 günlük taramada değişen kayıtlı şirketleri yeniliyor. Şirketin yeni bildirimine göre finansallar yeniden okunuyor. İlk filtre değerlendirmesi yıllık tabloları kullanıyor. 5 Aralık 2026 · [SEC adaptörü](../server/us/sec.ts) · [Yerel çalışma](../server/us/runtime.ts)
- [x] **Temeli geçen hisselerde teknik tarama pilotu.** Normal seansın tamamlanmış 15 dakikalık mumları aday sınırıyla taranıyor. AlphaTrend V2, EMA V2 ve SuperTrend seçilebiliyor. Kaynak, dönem, kurallar ve SPY/QQQ bağlamı arşivleniyor. Bu pilot teknik tetikleri raporluyor. 5 Aralık 2026 · [Tarama motoru](../server/us/technical.ts) · [Arayüz ve arşiv](../src/pages/UsTechnicalScan.tsx)
- [x] **PAPER risk ön kontrolü ve bağlantı kontrolü.** Risk limitleri arayüzde kaydediliyor. Son taramadaki hisse için güncel kotasyon, seans, nakit, günlük kayıp ve maruziyetle izin verilen tam pay miktarı hesaplanıyor. Telegram hedef sohbeti Ayarlar → Bağlantılar’dan doğrulanabiliyor. 5 Aralık 2026 · [PAPER kontrolü](../server/us/paper-risk.ts) · [Arayüz](../src/pages/UsPaperRisk.tsx) · [Bağlantılar](../src/components/ConnectionSettings.tsx)

Bu alt adımların sözdizimi kontrolü tamamlandı. Birleşik ABD Karar V2 kalibrasyonu ve gerçek sağlayıcı doğrulaması ana kabul kapsamındadır.

### ABD temel analiz araştırması

- [x] **OpenBB karşılaştırma ekranı.** Hisse finansallarında aynı dönem ve USD olan altı OpenBB SEC ölçümü, yerel EDGAR kaydıyla kıyaslanır. Kaynak ve karşılaştırma zamanı kaydedilir. 5 Aralık 2026 · [Araştırma ekranı](../src/components/UsFundamentalResearch.tsx)
- [x] **TradingAgents kısa liste araştırmasını bağla.** Bugünkü teknik adaylar ve güncel temel filtre koşulu, elle çalışan araştırma için sunucuda doğrulanır. Model ayarı şifreli bağlantı deposuna, SEC kaynaklı rapor hisse araştırma ekranına bağlandı. 5 Aralık 2026 · [Araştırma süreci](../server/us/fundamental_research.py) · [Bağlantı ekranı](../src/components/ConnectionSettings.tsx)

OpenBB SEC 2.0.0 ve TradingAgents 0.7.1 ayrı yerel Python ortamına kuruldu. Kullanılan modüller yüklenebiliyor. Şirket örneklerinde OpenBB ve EDGAR bildirim eşliği, anahtarlı model çağrısı ve tarama yükü ana kabul maddelerinde açık.

### ABD Karar V2 pilotu

- [x] **Birleşik hisse kararı ve USD işlem planı.** Seçili stratejilerin kapanış tetikleri, hacim teyidi, SPY/QQQ rejimi ve USD seviyelerinden AL, BEKLE veya SAT üretilir. Puan bileşenleri, ana gerekçe, temel filtre sürümü, SEC kaydı ve hedefin kaynağı arşivlenir. Pilot puan eşiği rejim yönüyle uyumda 60, diğer durumlarda 65. Riskli rejimde yeni alım bekler. 6 Aralık 2026 · [Karar kuralları](../server/us/decision-v2.ts) · [Tarama ekranı](../src/pages/UsTechnicalScan.tsx)
- [x] **Kurulum hafızası ve kararın kullanım noktaları.** İlk kurulum, devam ve yeni kapanış teyidi aynı işlemde taramayla birlikte kaydedilir. PAPER yeni alımı, opsiyon dayanak yönü, Telegram ve ABD replay pilot kararını kullanır. PAPER aynı kurulum için ikinci emir niyeti açmaz. Tarama kapasitesi dolduğunda daha uzun süredir bekleyen temel aday önce incelenir. 6 Aralık 2026 · [Yerel tarama](../server/us/runtime.ts) · [PAPER kayıtları](../server/us/paper-orders.ts)

İstatistik katkısı onaylanana kadar sıfırdır. Pilot eşiklerinin ileri dönem ölçümü, tam ABD piyasa genişliği ve sektör bağlamı, 52 haftalık verinin otomatik arşiv kapsamı ve sağlayıcıyla uçtan uca kabul açık. Tarama ekranı aynı gün mevcut 52 haftalık arşivi kullanır. Kapsamı doğrulayan regresyon testleri toplu doğrulama kuyruğunda.

### ABD Karar V2 ileri izleme

- [x] **Yeni AL kurulumunu yayımlandığı anda kaydet.** Kurulum başına ilk uygun plan, veri akışı, karar ve strateji sürümleri, temel filtre, seans, USD seviyeleri ve maliyet varsayımı birlikte arşivlenir. Her iki yönde 2 baz puan komisyon ve 5 baz puan kayma, pozisyonda en fazla 12 mum ve aynı seans sınırı kullanılır. 6 Aralık 2026 · [İleri izleme kaydı](../server/us/forward.ts)
- [x] **Bağımsız mum toplama ve sonuç ekranı.** Takipteki hisseler teknik tarama sırasından bağımsız gruplanır ve bir döngüde en çok 20 kayıt işlenir. Yayımdan sonraki tamamlanmış mumlar, gözlem zamanı ve SPY kıyasıyla değerlendirilir. Bekleyen, geç tamamlanan ve eksik kayıtlar görünür. Zamanında kapanan örnekler kendi sürüm ve veri akışlarına göre gruplanır. 6 Aralık 2026 · [İleri izleme ekranı](../src/components/UsForwardEvidence.tsx)

Geçmiş taramalar yeni ileri kayıt olarak alınmaz. Zamanında örnek, sağlayıcının beklenen mum zamanına 20 dakika içinde gözlemlenen veriyle kapanır. Veri 24 saat içinde tamamlanamazsa kayıt eksik olarak kapanır. İleri örnek birikimi, istatistik katkısı onayı ve toplu testler açık.

### ABD piyasa katılımı ve hisse grafiği

- [x] **Sektör ETF katılımı ve göreli hareket.** On bir sektör ETF'sinin açılıştan değişimi, hacmi, yaklaşık işlem tutarı ve IWM değişimi aynı tarama kesitinde arşivlenir. Eksik seanslar katılım sayısına girmez. Bilinen SEC SIC gruplarında hissenin uygun ETF'ye göre farkı gösterilir. Bu bir piyasa göstergesi örneklemidir. SIC–ETF eşlemesi MemoBot'un yaklaşık sektör göstergesi seçimidir. 6 Aralık 2026 · [Piyasa bağlamı](../server/us/market-pulse.ts) · [SEC SIC listesi](https://www.sec.gov/search-filings/standard-industrial-classification-sic-code-list) · [Sektör ETF listesi](https://www.ssga.com/us/en/individual/capabilities/equities/sector-investing/select-sector-etfs)
- [x] **Sinyalli hisselerin 52 haftalık arşivi ve karar grafiği.** Sembol, borsa, seans ve veri akışı başına bir fiyat arşivi işi açılır. Önceki tamamlanmış günlük mumlar tepe/dip için yeterliyse sonucun gerçek gözlem zamanı gösterilir. USD mum ve hacim grafiğinde destek, direnç, giriş, stop, hedef ve strateji seviyesi açılır. 6 Aralık 2026 · [Günlük fiyat arşivi](../server/us/range-archive.ts) · [Tarama ekranı](../src/pages/UsTechnicalScan.tsx)

Pilot rejim puanı SPY ve QQQ kuralıyla hesaplanır. Piyasa katılımı ve sektör farkının puana katkısı ileri veride sınanacak. Sektör ETF verisinin ve 52 haftalık fiyat arşivinin kapsamı toplu kabulde ölçülecek.

### ABD SEC şirket bildirimleri

- [x] **SEC bildirim arşivi ve ilk gözlem.** Son 30 gündeki 8-K, 10-Q, 10-K ve izlenen yabancı ihraççı formları şirket kimliğiyle saklanır. İlk MemoBot gözlemi korunur. Hisse finansallarında elle yenileme ve sinyal gelen şirketlerde sınırlı arka plan güncellemesi vardır. 6 Aralık 2026 · [SEC veri adaptörü](../server/us/sec.ts) · [Bildirim arşivi](../server/us/disclosures.ts) · [SEC EDGAR API](https://www.sec.gov/search-filings/edgar-application-programming-interfaces)
- [x] **Karar anındaki bildirimleri görünür kıl.** Teknik tarama kaydı ancak tarama başlamadan gözlenmiş SEC bildirimlerini taşır. Seçili önemli 8-K maddeleri işaretlenir. Hisse Telegram kartı yakın tarihli önemli açıklamayı, TradingAgents ise taramada kayıtlı bildirim üst verisini kullanabilir. 6 Aralık 2026 · [Bildirim ekranı](../src/components/UsDisclosures.tsx)

Bildirim başlıkları form ve madde koduna dayanır. Belge içeriğinin analizi ve olayların karar puanına katkısının ölçümü ayrı kabul işleridir. SEC örnekleriyle uçtan uca kontrol toplu doğrulamaya alındı.

### ABD istatistik modelinin ayrı dönemde doğrulanması

- [x] **Bir modeli ileri dönemden önce sabitle.** Strateji, karar, temel filtre, sanal işlem kuralı ve IEX/SIP sürümleri eşleşen zamanında sonuçlardan 90 günlük eğitim alınır. En az 30 kapanış, 10 farklı seans ve iki puan aralığında beşer örnek gerekir. Eğitim gözlemlerinin özeti ve imzası, ortak başarı oranı ve sabit puan aralıkları kaydedilir. Aynı grup tek modelle sınanır. 6 Aralık 2026 · [Model arşivi](../server/us/forward-models.ts)
- [x] **Sonraki 45 günü kıyasla.** Sonraki seansların zamanında kapanan sanal AL işlemleriyle ortak başarı olasılığı ve sabit modelin Brier kaybı yan yana gösterilir. Seanslara eşit ağırlık veren fark ayrıca hesaplanır. İşaretli istatistik puanı önizlemesi arayüzde görünür. 6 Aralık 2026 · [Doğrulama ekranı](../src/components/UsForwardModels.tsx)

Bu ölçüm, yayımlanmış AL kararları arasındaki sanal dolum örneklerini kapsar. Alt eşiklerdeki elenmiş adayların getirisi ayrıca ölçülmelidir. İstatistik katkısı ileri sonuçlar ve kullanıcı onayı bekler.

### PAPER emir motoru ve hisse bildirimleri

- [x] **Otomatik PAPER hisse emrini bağla.** Yerel arayüzde açılan PAPER modu, güncel otomatik taramadan gelen adaylarda risk ön kontrolü ve likidite eşiği geçildiğinde limitli alış ile bağlı zarar kes ve kâr al emirlerini hazırlar. İlk pilot aynı anda tek MemoBot emir döngüsü yönetir. LIVE kilitlidir. 5 Aralık 2026 · [Alpaca adaptörü](../server/us/alpaca.ts) · [PAPER arayüzü](../src/pages/UsPaperRisk.tsx)
- [x] **Emir niyeti, dolum ve yeniden bağlanma kaydı.** Emir kimliği ve niyet SQLite'a gönderimden önce kaydedilir. Kimliği belirsiz emir yeniden gönderilmez. Alpaca'daki giriş, kısmi dolum, iptal, koruma ve çıkış düzenli uzlaştırılır. Kısmi dolum sonrası koşulları sağlanan pozisyona OCO koruması bağlanır. Gerçekleşen brüt sonuç dolum fiyatlarından hesaplanır. 5 Aralık 2026 · [Emir yönetimi](../server/us/paper-orders.ts)
- [x] **Hisse ve PAPER Telegram akışını bağla.** Yeni teknik tetikler, değişen seviyeler ve PAPER giriş/çıkış dolumları seçilebilir. Grafik ve açıklama kuyruğu, strateji sürümü, doğrulanabilen 52 haftalık seviyeler, zarar kes/kâr al ve PAPER örnek istatistiğini taşır. Gönderim sonucu belirsiz kaldığında aynı kart tekrar gönderilmez. 5 Aralık 2026 · [Bildirim servisi](../server/us/telegram.ts) · [Bildirim ayarları](../src/pages/UsNotifications.tsx)

Bu alt adımlar kaynak ve sözdizimi düzeyinde doğrulandı. Gerçek Alpaca PAPER dolumu ve Telegram teslimi toplu kabul kontrolünde doğrulanacak.

### Opsiyon önerileri, sanal izleme ve öğrenme

- [x] **CALL / PUT / BEKLE önerisini teknik taramaya bağla.** Açık normal seansta güncel dayanak yönü, bozulma seviyesi, vade, delta, kotasyon tazeliği ve spread ile sözleşme seçilir. Opsiyon ayarları ve isteğe bağlı otomatik öneri arayüzden yönetilir. İlk taslak vade 14–45 gün, azami spread %15, sanal zarar kes %30 ve kâr al %60 olarak gelir. 5 Aralık 2026 · [Öneri kuralları](../server/us/options-strategy.ts) · [Opsiyon ekranı](../src/pages/UsOptions.tsx)
- [x] **Zaman damgalı sanal takibi bağla.** Sözleşme satış kotasyonundan sanal giriş ve sonraki alış kotasyonundan sanal çıkış kaydedilir. Zarar kes, kâr al, dayanak bozulması ve fiyatı ölçülemeyen vade ayrı durumlar. Dayanak yönü eşzamanlı veri varsa ayrıca ölçülür. Opsiyon motoru piyasa verisi okur. 5 Aralık 2026 · [Sanal takip](../server/us/options-ledger.ts)
- [x] **Kapanmış örneklerden öğrenen model ekle.** Sözleşme grupları vade, delta, yön, fiyat akışı ve strateji sürümüyle ayrılır. Eğitimde yalnızca değerlendirme anından önce kapanmış örnekler kullanılır. Öğrenilmiş oran, yeterli ileri örnekte temel tahmini Brier ölçümünde geçtiğinde sıralamaya katkı sağlar. Sürüm ve ölçüm koşulları karta kaydedilir. 5 Aralık 2026 · [Model doğrulama ve puanlama](../server/us/options-strategy.ts)
- [x] **Opsiyon grafiği ve Telegram kartını bağla.** Dayanak mum grafiği, 52 haftalık tepe/dip, destek/direnç, bozulma ve prim planı gösterilir. En az dört zaman damgalı kotasyonla prim grafiği eklenir. Yeni öneri ve sanal kapanışlar ayrı Telegram türü olarak seçilebilir. 5 Aralık 2026 · [Opsiyon ekranı](../src/pages/UsOptions.tsx) · [Telegram](../server/us/telegram.ts)

Opsiyon alt adımları yerel kaynak ve sözdizimi düzeyinde doğrulandı. Sağlayıcı, gerçek Telegram teslimi, ileri dönem sanal sonuç ve model performansı ana kabul maddelerinde açık.

### BIST ve ABD strateji doğrulama

- [x] **Özgün arşiv sinyallerini replay ekranına bağla.** BIST sürümlü sinyal günlüğü ve yerel 15 dakikalık arşiv, ABD yeni tarama sürümü, yayım zamanı, seans ve fiyat arşiviyle okunur. BIST XU100 ve ABD SPY kıyasını ayrı kullanır. Eksik mumlu ve sürümü doğrulanamayan planlar açık gösterilir. 5 Aralık 2026 · [Yerel replay](../server/backtest/strategy-replay-runtime.ts) · [Arayüz](../src/pages/StrategyReplay.tsx)
- [x] **Maliyet, zarar kes, hedef ve dönem kıyası.** Aynı seanslık ilk pilotta BIST kırılım girişi, ABD limitli alış varsayımıyla simüle edilir. Bir mumda iki seviyeye ulaşılırsa zarar kes önce varsayılır. Kayma/komisyon uygulanır. Dokuz stop/hedef ayarı önceki dönemde kıyaslanır ve yeterli örnek varsa seçilen ayar ayrı değerlendirme döneminde izlenir. 5 Aralık 2026 · [Replay kuralları](../server/backtest/strategy-replay.ts)
- [x] **PyBroker portföy defteri kontrolünü bağla.** Arayüzde seçilince tamamlanmış MemoBot simülasyonunun maliyetli alım/satımını bağımsız PyBroker portföy defterine işler ve farkı raporlar. İlk pilotta stop/hedef sırası MemoBot replay tarafından çözülür. PyBroker paketi yerel Borsapy ortamında görünmediğinden gerçek paket karşılaştırması toplu doğrulamaya kaldı. 5 Aralık 2026 · [PyBroker köprüsü](../server/backtest/strategy-replay-python.ts)
- [x] **BIST V2 istatistik katkısını kıyaslama ve tek model sabitleme.** Özgün denetim planıyla eşleşen kayıtlarda tam V2 ve istatistik katkısı çıkarılmış sonuç aynı kapasitede karşılaştırılır. Arşivde yeterli zaman damgalı veri bulunan tek bir model, parametreleriyle gelecekte başlayacak dönemden önce sabitlenebilir. Kıyas canlı strateji seçimini değiştirmez. 5 Aralık 2026 · [Replay ve model kaydı](../server/backtest/strategy-replay-runtime.ts)

Bu alt adımlar yerel kaynak ve sözdizimi düzeyinde doğrulandı. ABD birleşik V2 istatistik katkısı henüz arşivlenmediğinden model çıkarma kıyası BIST kapsamındadır. Yeterli ileri örneklem, PyBroker paketli doğrulama ve daha geniş taramada vectorbt değerlendirmesi ana kabul maddelerinde açık.

## 1. Kapsam ve veri seçimi

- [ ] **K01 · Piyasa profilleri ve evren.** BIST, NYSE ve Nasdaq kayıtlarının piyasa, kotasyon, varlık türü, para birimi ve seans ayarlarını tanımla. ABD’de NYSE ve Nasdaq tek tek veya birlikte seçilebilsin. Birleşik evrende sembol tekilliğini ve yeni borsa ekleme yolunu doğrula. İlk ETF listesini ve hangilerinin piyasa göstergesi veya işlem adayı olduğunu kapat.
- [ ] **K02 · Fiyat ve opsiyon sağlayıcıları.** Hisse geçmişi, mumlar, güncel kotasyon, kurumsal işlemler ve opsiyon zinciri için kapsamı, gecikmeyi, bütçeyi, sorgu sınırını ve tarihsel derinliği karşılaştır. Alpaca IEX/SIP seçimini ve opsiyon verisinin kaynağını örnek veride doğrula. Bir varlığın kotasyon borsası ile fiyat akışının kapsamını ayrı kaydet.
- [ ] **K03 · Repo ve sürüm seçimi.** OpenBB, TradingAgents, PyBroker ve vectorbt için kullanılacak rolü, sürümü, lisansı ve yerel Windows/TypeScript entegrasyonunu kaydet. Python araçlarının tarama ve emir döngüsüyle bağlantısını belirle. Varsa ek veri veya model maliyeti görünür olsun.

## 2. Ücretsiz temel filtre ve aday havuzu

- [ ] **T01 · SEC finansalları.** OpenBB V5 SEC modülünü örnek şirketlerde EDGAR ile karşılaştır. Gelir tablosu, bilanço ve nakit akışı, şirket kimliği, dönem, para birimi ve yayım zamanı doğru eşleşsin. İlk geniş yükleme için doğrudan SEC toplu arşivinin faydasını ölç. Ücretsiz temel filtre model API’si olmadan çalışsın.
- [ ] **T02 · Sektör bazlı kurallar.** Büyüme, kârlılık, nakit akışı ve borçluluk ölçümlerinden hangisinin eleme şartı, hangisinin puan katkısı olacağını belirle. Sektör farkları ve eksik, eskimiş ya da karşılaştırılamayan veriler için karar nedeni görünür olsun.
- [ ] **T03 · Karar anındaki bilgi ve arşiv.** İlk ve düzeltilmiş finansal açıklamaları sürümleriyle sakla. Aynı tarihte yeniden çalıştırılan değerlendirme seçilen rapor sürümüne bağlanabilsin. Daha sonra yayımlanan bilgi geçmiş karara girmesin.
- [ ] **T04 · İlk yükleme ve güncelleme.** NYSE ve Nasdaq aday havuzunun ilk yüklemesini ölç. Yerel puanlar saklansın ve yeni finansal bildirim geldiğinde ilgili şirket yeniden değerlendirilsin. Temeli geçen hisseler teknik takibe girsin. Açık pozisyon ve emirler adaylıktan düşse de takip edilsin.
- [ ] **T05 · TradingAgents derin incelemesi.** Teknik taramada öne çıkan kısa listede finansal değişimler, değerleme, haber ve riskler kaynaklarıyla raporlansın. Sürüm, çalışma sıklığı, aday sınırı ve maliyet sınırı belirli olsun. MemoBot’un temel filtresi ve kısa metrik yorumu bağımsız çalışsın. [ABD temel analiz planı](us-fundamental-plan.md)

## 3. ABD veri akışı ve V2 kararı

- [ ] **V01 · Seans ve kalite kapısı.** ABD normal seansı, tatil, erken kapanış ve yaz saati doğrulansın. Tazelik, tamamlanmış mum, eksik veya yinelenen kayıt, anormal değer ve temettü/bölünme düzeltmesi kontrol edilsin. Kalan kayıt gerekçeli olarak işaretlensin. Hesap erişimi emir aşamasında değerlendirilsin.
- [ ] **V02 · Sürekli tarama ve kapasite.** Teknik taramayı temel filtreden geçen grupta çalıştır. Tamamlanmış 15 dakikalık mumla sinyal, dakikalık fiyat ve işlem takibi önerisini prototipte ölç. CPU, bellek, sorgu sayısı ve gecikmeye göre takip kapasitesini belirle. Açık PAPER pozisyonları ve emirler kesintiden sonra yeniden takibe alınsın.
- [ ] **V03 · ABD piyasa rejimi.** Seçilen endeks/ETF’lerle trend, piyasa katılımı, hacim ve oynaklığı ölç. USD cinsinden piyasa bağlamı ve performans kıyasını belirle. Risk-off koşulunun yeni alımı sıkılaştırdığı ve varlıkta ayrı bir satış gerekçesi arandığı gösterilsin.
- [ ] **V04 · Teknik, temel ve olay değerlendirmesi.** V2 strateji kurulumlarını, sürümlerini, hacim ve kapanış teyidini ve ABD şirket açıklamalarını bağla. Benzer göstergelerin katkısı iki kez sayılmasın. Onaylanmış istatistik katkısı işaretiyle kaydedilsin. Hisse başına AL / BEKLE / SAT, puan, güven, ufuk ve ana gerekçe üretilebilsin.
- [ ] **V05 · Seviyeler ve işlem planı.** 52 haftalık tepe/dip, USD bazlı destek/direnç bölgeleri, giriş, geçersizleşme, zarar kes, kâr al, pozisyon boyutu ve risk/getiri oranını kaydet. Öneri Hafızası yaklaşımıyla devam eden kurulum ve yeni teyitli giriş ayrılabilsin.
- [ ] **V06 · Arayüz ve arşiv.** BIST ve ABD filtreleri, sembol detayları, karar, arşiv ve portföy kayıtları kendi piyasasında açılabilsin. ABD’de veri zamanı, kaynak, gecikme, karar ve strateji sürümü görünür olsun.

## 4. Alpaca PAPER hisse işlemleri

- [ ] **P01 · Bağlantı ve modlar.** Alpaca PAPER hesabı, varlık listesi, pozisyon, açık emir ve alım gücü doğrulansın. Sinyal ve PAPER modları ayırt edilsin. PAPER ve LIVE anahtarları ile bağlantıları ayrı tutulsun, anahtarlar log ve bildirimlerde görünmesin. İlk sürümde LIVE kilitli olsun.
- [ ] **P02 · İşlem öncesi risk.** İlk kapsam normal seans, long-only, nakit sınırı ve izin verilen hisse/ETF’ler. Emir için veri tazeliği, varlık uygunluğu, spread/likidite, fiyat, pozisyon boyutu, toplam/sektör maruziyeti ve günlük zarar limiti kontrol edilsin. Limit değerleri PAPER öncesi belirlenip kaydedilsin.
- [ ] **P03 · Emir ve dolum yaşam döngüsü.** MemoBot’un planından otomatik PAPER emri, benzersiz emir kimliğiyle gönderilebilsin. Ret, bekleme, kısmi dolum, dolum ve iptal izlenebilsin. Zarar kes ve kâr al yönetimi ile pozisyon ve kâr/zarar hesabı gerçekleşen dolumlara göre güncellensin.
- [ ] **P04 · Kurtarma ve koruma.** Yeniden başlatma, zaman aşımı ve bağlantı kaybında Alpaca ile açık emir ve pozisyonlar uzlaştırılsın. Uzlaşma tamamlanana kadar yeni emir gönderimi beklesin. Tekrarlı sinyal/gönderim testinde çift emir oluşmasın. Emir gönderimini durdurma kontrolü doğrulansın.

## 5. Opsiyon öneri ekranı ve öğrenme

- [ ] **O01 · Zincir ve sözleşme seçimi.** Dayanak yönü, zaman ufku, vade, kullanım fiyatı, prim, spread, likidite ve mevcutsa duyarlılık verileriyle CALL / PUT / BEKLE üret. Sözleşme veya veri uygun değilse gerekçeli BEKLE göster.
- [ ] **O02 · Öneri kartı ve sanal plan.** Dayanağın 52 haftalık tepe/dibi, destek/direnç ve geçersizleşme seviyesi ile sözleşmenin prim cinsinden sanal giriş, stop ve kâr al planı gösterilsin. Opsiyon önerisinin emir akışına girmediği uçtan uca doğrulansın.
- [ ] **O03 · Zaman damgalı sanal takip.** Öneri anında erişilebilir zincir ve kotasyon, varsayılan sanal dolum, hedef, stop, vade ve sonuç kaydedilsin. Geçmiş prim veya alış–satış verisi eksik örnekler ölçümde ayrı görünür olsun.
- [ ] **O04 · Öğrenen model.** Dayanak yön tahmini ve sözleşme seçimi ayrı ölçülsün. Etiket, özellik ve model sürümü kaydedilsin. Yeni model yalnızca o anda tamamlanmış örneklerle eğitilip sonraki dönemde sınansın. Doğrulanmış sürüm, kayıtlı bir kararla öneri akışına alınsın.

## 6. BIST ve ABD geçmiş testleri

- [ ] **D01 · MemoBot sinyal kaydıyla ilk deneme.** BIST’te SuperTrend veya AlphaTrend/EMA V2, ABD’de V2’ye taşınan ilk strateji seçilsin. Zaman damgalı MemoBot sinyali, sürümü ve işlem planı PyBroker simülasyonunda kaynak kayıtla karşılaştırılsın.
- [ ] **D02 · Model katkısını ölç.** V2 referansı, istatistik katkısı çıkarılmış sürüm ve önceden belirlenmiş tek model eklenmiş sürüm aynı veri ve maliyet altında kıyaslansın. Geçmişte parametre seçilen dönem ile ileri test dönemi ayrılabilsin.
- [ ] **D03 · Parametre taraması.** Çoklu ayar ihtiyacı varsa vectorbt ile gösterge, stop ve kâr al kombinasyonlarını kıyasla. Seçilen ayarlar bağımsız dönemde sınansın. Aynı mumda stop ve hedef görülürse kullanılacak sıralama kuralı baştan kaydedilsin.
- [ ] **D04 · Piyasa bazında rapor.** BIST ve ABD için tarihsel evren, seans, kurumsal işlem, maliyet, kayma ve kıyas endeksi ayrı uygulansın. Örnek sayısı, başarı oranı, maliyet sonrası sonuç ve azami düşüş raporlansın. Geçmiş tekrar oynatımı, özgün ileri sinyal takibi, ABD PAPER dolumu ve opsiyon sanal sonucu ayrı gösterilsin. [BIST geçmiş test ve ortak doğrulama planı](bist-backtest.md)

## 7. Grafik ve Telegram

- [ ] **G01 · Mum grafiği.** TradingView tarzı okunabilir mum grafiğinde destek/direnç bantları, giriş bölgesi, stop, kâr al, hacim ve sinyali tetikleyen gösterge yer alsın. 52 haftalık tepe/dip kartta bulunur ve görünür aralıkta grafiğe işaretlenir. Opsiyonda dayanak grafik ana panel, yeterli veri varsa prim grafiği ek paneldir.
- [ ] **G02 · Hisse ve opsiyon bildirimleri.** Her kart strateji ve sürüm, ufuk, örnek sayısı, başarı oranı, ortalama sonuç, ölçüm türü, veri zamanı/gecikmesi ve kısa bot yorumu taşısın. Seviye ve işlem planı kartta ve ilgili grafikte uyuşsun. Opsiyon kartında CALL/PUT, vade, kullanım fiyatı ve prim, uygun örnekte görünür olsun. Yetersiz örneklem etiketlensin.
- [ ] **G03 · Bildirim zamanlaması.** Yeni sinyal ve işlem planı değişiklikleri bildirilsin. Hisse PAPER dolum ve çıkışları, opsiyon sanal hedef ve stop olaylarından farklı etiketle görünsün. Tekrar deneme veya yeniden başlatma çift bildirim üretmesin. Telegram kartı ilgili MemoBot kaydına bağlanabilsin.

## 8. Arayüz ve ayar yönetimi

Normal kurulum, günlük kullanım ve inceleme MemoBot arayüzünden yapılır. Ayarlar mevcut ekran yapısına yerleştirilir. Kullanıcıya gösterilecek yapılandırmaların kaydetme, doğrulama, sıfırlama ve hata durumları ilgili ekranda bulunur.

- [ ] **A01 · Ayarlar → Bağlantılar.** Mevcut Bağlantılar ekranına Alpaca PAPER, seçilen hisse ve opsiyon veri sağlayıcıları, Telegram ve etkinleştirilirse TradingAgents bağlantıları eklenir. Gerekli API anahtarı, secret veya token burada girilir ve güncellenir. Her bağlantıda kaydetme, bağlantıyı test etme, kaldırma, son kontrol zamanı ve anlaşılır hata bilgisi bulunur. Açık SEC bağlantısında anahtar alanı yerine kaynak durumu gösterilir. Kimlik bilgileri sunucuda şifreli saklanır ve kaydedilmiş değerler arayüzde maskeli görünür. PAPER ve LIVE ayrı gösterilir. İlk sürümde LIVE kilit durumu görünür.
- [ ] **A02 · Tarama ve strateji ayarları.** BIST/ABD seçimi, NYSE/Nasdaq kapsamı, tarama zamanı, takip kapasitesi, etkin strateji ve sürümler ile kullanıcı tarafından değiştirilebilen filtre ve risk ayarları ilgili ekranlardan yönetilir. Değişiklik öncesi geçerlilik kontrolü yapılır. Kullanıcı kaydedilen ayar ile son taramada fiilen kullanılan ayarı ayırt edebilir.
- [ ] **A03 · İşlem, opsiyon ve bildirim kontrolleri.** PAPER başlatma ve durdurma, risk limitleri ve emir durumu işlem ekranından veya ilgili ayarlardan yönetilir. Opsiyon ekranı öneri ve sanal izlemeyi gösterir. Telegram’da hisse ve opsiyon için bildirim türü, hedef ve test bildirimi ayarlanabilir. Geçmiş doğrulama ekranından piyasa, strateji, dönem ve simülasyon ayarları seçilip sonuç görülebilir.
- [ ] **A04 · Arayüzden ilk kurulum ve günlük kullanım.** Yerel arayüzden bağlantıları gir, doğrula ve yeniden başlatma sonrası girişlerin durumunu kontrol et. Ardından evreni seç, tarama başlat, işlem ve öneri kayıtlarını incele, Telegram testini ve geçmiş test raporunu aç. Bu olağan kullanım adımları için terminal veya elle yapılandırma dosyası düzenleme gerekmemeli.

## 9. Toplu doğrulama ve teslim

- [ ] **Y01 · BIST geriye dönük uyumluluk.** Mevcut BIST Tüm taraması, mevcut strateji sürümleri, KAP, Öneri Hafızası, Model Portföy, raporlar ve Telegram normal giriş noktalarından kontrol edilsin. Yerel veri ve bağlantı ayarları kullanılarak uyumluluk doğrulansın.
- [ ] **Y02 · ABD uçtan uca kabul.** Seçili bir hisseyle finansal veri, temel filtre, teknik karar, risk kapısı, PAPER emir, dolum, portföy, arşiv ve Telegram zinciri doğrulansın. Bir opsiyon örneğiyle öneri, grafik, Telegram ve sanal sonuç akışı doğrulansın. Sağlayıcı kesintisi ve gecikmeli veri senaryoları ölçülsün.
- [ ] **Y03 · Toplu teknik kontrol.** Mevcut doğrulama kuyruğunda testler, TypeScript kontrolü ve bir üretim derlemesi topluca çalıştırılsın. Tarama yükü ve başarılı PAPER senaryoları kabul kaydına bağlansın. Çalışan yerel hizmete yayın veya yeniden başlatma ayrı kullanıcı isteğiyle yapılır.

## İlk sürüm sonrası koşullu canlı açılış

- [ ] **L01 · Kullanıcı onayı ve canlı uygunluk.** Bu madde ilk sürüm teslim şartı değildir. Kullanıcı açıkça “LIVE’ı aç” dediğinde canlı hesap ve ülke/KYC uygunluğu, seçili veri akışı, PAPER kanıtı, hesap ayarları, ayrı LIVE anahtarı, manuel yetki ve risk limitleri doğrulanır. Koşullar sağlandığında canlı kilidi açılır.


## V3 genişletilmiş uygulama planı (08.12.2026)

24 sembol sınırı günlük evren sınırı değildir. Kullanıcının onayladığı hedef, temel filtreden geçen tüm ABD hisselerinin açılış ve kapanış değerlendirmesi, ilk 100 hissenin otomatik strateji takibi ve ayrı BIST/ABD portföyleridir.

- [ ] **V3-011 · Geniş evren puanlama.** Günlük geçmiş ve açılışta tamamlanan mum, kapanışta tamamlanan günlük veri; bütün uygun adaylar paketler halinde değerlendirilir. İlk günlük puanlama çekirdeği kodlandı; açılış gözlemi, kalıcı kayıt, zamanlama, kapsam ve sağlayıcı testi bekliyor.
- [ ] **V3-012 · Top 100.** Sürümlü, zaman damgalı liste; eksik veri ayrı, kısmi tarama eski listeyi sessizce değiştirmez. Önceki kapanış listesi açılışa taşınır, yeni liste tamamlanınca değiştirilir.
- [ ] **V3-013 · Otomatik stratejiler.** Etkin ve ABD uyumlu stratejiler Top 100 tamamını işler. Paket sınırı toplam aday sınırı olmaz. Geciken sinyal emir üretmez. Açık pozisyon ve emirler temel filtre veya liste dışına çıksa da risk takibi sürer.
- [ ] **V3-014 · Ortak kaynak yönetimi.** Borsa takvimleri, çakışan seanslar, adil kaynak tahsisi ve öncelikli emir uzlaştırması; CPU/RAM ve kota ölçümü. Ağır arka plan işleri emir kontrolünü engellemez.
- [ ] **V3-015 · ABD kapanış raporu.** Piyasa, sektör, temel/teknik, liste değişimi, strateji sonuçları, SEC, PAPER, veri ve sistem kalitesi; eksik alanlar açıkça etiketlenir.
- [ ] **V3-016 · Birleşik e-posta.** BIST kapanışında orijinal kayıt sabitlenir; ABD kapanışı ve veri hazır olunca işlem günü bazında tek Markdown/JSON e-posta gönderilir. Tatil, erken kapanış, DST, Türkiye gece yarısı ve yeniden başlatma dikkate alınır. Mevcut dosya ve konu sözleşmesi korunur; çift gönderim önlenir.
- [ ] **V3-017 · ABD Model Portföy.** BIST modelinin uygun ortak mantığını yeniden kullan, ayrı USD defteri ve SPY kıyası; haftalık revizyon, sonraki uygun seans sanal dolumu, gerçek emir yok.
- [ ] **V3-018 · Model Portföy arayüzü.** Piyasa bazında ağırlık, seçim gerekçesi, işlem geçmişi, getiri ve risk; BIST ve ABD kayıtları birbirine karışmaz.
- [ ] **V3-019 · Model Portföy raporu.** İki portföyün günlük/haftalık/aylık ve başlangıçtan beri sonuçları, kıyas ölçütleri ve liste değişimleri; para birimleri ayrı, ortak para birimi karşılaştırması yalnız doğrulanmış kur verisi ile.
