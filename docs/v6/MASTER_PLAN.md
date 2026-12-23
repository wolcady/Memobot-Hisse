Warning: truncated output (original token count: 12322)
Total output lines: 427

# MemoBot Hisse V6 — Master Plan V1.1

Kaynak: MHQ-V6-2026 V1.1 (09.12.2026), 50 sayfa; statik PDF. Ayrıntılı görev kapsamları ve faz kabul kriterleri PLAN_SCOPE.json dosyasına aktarılmıştır. DONANIM.md, AGENTS.md ve RESOURCE_BASELINE.md bağlayıcıdır.

| Faz | Başlık | Görev | Ön koşul |
|---|---|---:|---|
| 00 / GOV | Proje yönetimi, kalıcı hafıza ve devir | 6 | Yok |
| 01 / AUD | V5 kaynak kodu ve operasyon denetimi | 6 | GOV |
| 02 / SEC | Public GitHub, sıfır ücret ve tedarik güvenliği | 6 | GOV, AUD |
| 03 / BDA | BIST veri ajanı ve point-in-time arşiv | 6 | AUD, SEC |
| 04 / UDA | ABD hisse veri ajanı ve temel veri | 6 | AUD, SEC |
| 05 / ODA | ABD opsiyon veri ajanı ve tarihsel zincir | 6 | AUD, SEC, UDA |
| 06 / CLD | GitHub tabanlı araştırma ve bulut veri hattı | 7 | SEC, BDA, UDA, ODA |
| 07 / VAL | Ortak backtest ve bilimsel doğrulama | 6 | CLD |
| 08 / UXF | Tam arayüz dönüşümü: tasarım sistemi | 6 | AUD, GOV |
| 09 / FAC | Ortak faktör kütüphanesi, rejim ve volatilite | 6 | VAL, BDA, UDA |
| 10 / BQT | BIST bağımsız Quant motoru | 6 | FAC, VAL, BDA |
| 11 / UQT | ABD hisse bağımsız Quant motoru | 6 | FAC, VAL, UDA |
| 12 / OPR | Opsiyon matematiksel fiyatlama ve volatilite yüzeyi | 6 | ODA, FAC, VAL |
| 13 / OQT | ABD opsiyon bağımsız Quant motoru | 6 | OPR, ODA, UQT, VAL |
| 14 / NWS | Haber, KAP, SEC ve olay etkisi | 6 | BDA, UDA, ODA, VAL |
| 15 / PRB | Olasılık, EV ve meta-labeling | 6 | VAL, BQT, UQT, OQT, NWS |
| 16 / RSK | Bağımsız risk ve merkezi hesap maruziyeti | 6 | PRB, OPR |
| 17 / EXE | İşlem, takip ve çıkış altyapısı | 6 | RSK, OQT, UQT |
| 18 / LRN | Otonom öğrenme, deney ve model sicili | 6 | CLD, VAL, PRB, RSK, EXE |
| 19 / ORC | Üç bağımsız orkestratör ve ortak kontrol | 6 | PRB, RSK, LRN, EXE |
| 20 / UIX | V5 arayüzünün tamamının yenilenmesi | 7 | UXF, CLD, BQT, UQT, OQT, LRN, ORC |
| 21 / REP | Raporlama, Telegram ve proje takibi | 6 | UIX, LRN, ORC |
| 22 / OPS | Kaynak, güvenlik ve Bekçi sertleştirme | 6 | CLD, UIX, EXE, REP |
| 23 / REL | Toplu regresyon, kontrollü dağıtım ve devir | 6 | OPS, REP, ORC |

24 faz, 146 görev, 56 repo, 100 deney. Sadece kabul kanıtı olan DONE görevleri ilerleme sayılır. CI_PASSED bilimsel/operasyonel kabul değildir. Main, public, deploy, risk, emir ve model aktivasyonu açık onay gerektirir.

## V1.1 bağlayıcı çalışma sözleşmesi
- Tek doğruluk kaynağı: bu master plan, PLAN_SCOPE.json (ayrıntılı kapsam ve Issue eşlemesi), PHASE_REGISTER/TASK_REGISTER (durum, bağımlılık, kanıt, CI), diğer docs/v6 sicilleri, kök DONANIM.md ve AGENTS.md. PDF statik referans. Güncel kullanıcı kararı ve sürümlü değişiklik kaydı korunur; V1.0 çelişkilerinde V1.1 ve DONANIM.md geçerli.
- GitHub Issue #10 (https://github.com/wolcady/Memobot-Hisse/issues/10) takip aynasıdır. 146 ayrı Issue yerine bütün görevler aynı gerçek Issue içinde kalıcı ID ile eşleştirildi. Ayrı teknik Issue gerekirse ID ile ilişkilendirilir; kutular kanıt yerine geçmez.
- BIST/US/OPT ayrı evren, feed, model, strateji, portföy, sonuç ve kalibrasyon. Ortak katman veri sözleşmesi, zamanlama, güvenlik, telemetry, araştırma ve kaynak yönetimi. US opsiyona yön/horizon/olay/veri kalitesi verir, OPT kararı bağımsız; ortak hesap maruziyet vetosu. BIST emir yok, US PAPER mevcut yetki, OPT sanal/PAPER pasif; gerçek para yok. Main/deploy/public/risk/emir/model aktivasyonu ayrı açık onay.
- Ücretli API/LLM/runner/depolama veya fallback yok; izin/kota yoksa blokaj; gizli veri ve ham lisanslı veri public değil. Public geçmiş/log/artifact/lisans denetimi ve kullanıcı onayı şart; araştırma anahtarları emir veremez. GitHub repo araştırması/testi için, 7/24 sunucu değil.
- Donanım: DONANIM.md bağlayıcı. i7-14700F, 32 GB DDR5, RTX 3060 Ti; 4 GiB canlı, 8 GiB araştırma, 12 GiB toplam, ağır iş ≤4 worker/native thread, 3 GiB VRAM, 150 GB sıcak disk; Python 3.12, CPU fallback. Eski laptop ve özel çift bot stres testi WAIVED; yeni bileşen ölçülmeden aktif olmaz. Normal pasif izleme sürer. Küçük ölçülmüş iş ayrı düşük öncelikli süreçte; ağır iş izinli ücretsiz cloud; ağır yerel fallback yok. Bir ağır araştırma işi; ayrı CI concurrency, 60–120 dk timeout başlangıç, sabit trial/seed, günlük incremental, haftalık geniş, aylık/veri eşiğinde eğitim. Kripto takvimi/lease ve disk ayrımı korunur.
- Bilimsel kapılar G01 matematik/golden %100, G02 PIT/lineage/lisans/feed/no look-ahead, G03 net EV ve maliyetli baseline, G04 locked OOS/WF/purged/embargo, G05 PBO ≤%20 ve DSR ≥0,95 aday, G06 rejim/parametre/stres/slippage ve net fayda/güven aralığı, G07 ≥30 gün gölge başlangıç hedefi ve yeterli bağımsız örneklem (kalibrasyon adayı 300+ etkin/uygun sonuç), G08 kaynak/güvenlik/schema/rollback/reconciliation/fail-closed, G09 açık onay, G10 sınırlı PAPER/BIST öneri canary/drift/geri dönüş. Eşikler garanti değil; yetersiz örneklem veya ölçüm UNKNOWN/BLOCKED. Yaşam döngüsü REGISTERED → MATH_VALIDATED → BACKTESTED → OOS_VALIDATED → SHADOW → APPROVAL_PENDING → CANARY → ACTIVE (yalnız izinli).
- Deney: ID, hipotez/kontrol, veri SHA/izin/feed, train/val/OOS, maliyet, seed, kaynak/trial bütçesi, kod/model SHA, metrik, CI ve karar. Repo puanı işlev 20, matematik 20, test/güvenilirlik 15, CPU/RAM 15, entegrasyon 10, bakım 10, lisans/güvenlik 10; lisans/güvenlik fail ise ret; önce mevcut çözüm ve 1–2 güçlü alternatif. Aday test edilmeden onaylanmaz.
- UI bütün V5 route ve özelliklerini koruyarak yeni tasarım; Kontrol Merkezi, BIST, US, OPT, Quant Lab, Raporlar/Sistem. Mobil/klavye/dark-light, gerçek veri yoksa VERİ YOK; demo etiketi; uzak salt okunur server yetkisi. Bulut kartları gerçek run/queue/progress/kota/artifact/hata/kaynak; öğrenme Champion–Challenger, OOS/shadow/onay/rollback. MD/JSON ve Telegram korunur.
- Her görev öncesi DONANIM, AGENTS, RESOURCE_BASELINE, MASTER_PLAN, PLAN_SCOPE, tüm ilgili siciller, CHECKPOINT ve önceki CLOSE/HANDOFF okunur; gerçek HEAD/main/CI doğrulanır. Sadece hedef görev, çapraz bulgu ID+kanıtla sicile; blocker çözülmeden DONE yok. Tek mantıksal commit/öncelikli CI; CI fail ise sonraki göreve geçme. CI_PASSED ekonomik/operasyonel kabul değil. Uygulama, CI, kabul, bilimsel gate ve host ayrı sayılır; kanıtsız DONE yok. Faz sonunda PHASE-xx-CLOSE.md, CHECKPOINT.json, PHASE-xx-HANDOFF.md, sicil farkları, operasyon/rollback/onay, donanım revizyonu ve sonraki ilk görev. Kısa Türkçe rapor, commit/CI, kısıt, kaynak etkisi ve ilerleme; kod sohbette değil repoda. Kalan iş yalnız istenirse.

## Faz kapsamı ve kabul
### V6-GOV
Çıktı: Kayıt sözleşmeleri, başlangıç promptu, şema ve takip panosu

Kabul: %100 kayıt referansı geçerli, devir dry-run başarılı.

Repo adayları: V6-R56.

- **V6-GOV-001:** Her görev, faz, repo, deney, model, karar, hata, bağımlılık ve değişiklik için kalıcı ID ve JSON şeması tanımla; sürümleyip doğrula.
- **V6-GOV-002:** Tek doğruluk kaynağı docs/v6/ ve kök DONANIM.md/AGENTS.md; görev sicili ve GitHub Issue eşlemesi; PDF statik referans; güncel V1.1 kuralları her devirde okunur.
- **V6-GOV-003:** Çapraz faz kayıt mekanizmasını kur: hedef faz, kaynak görev, kanıt, önem, blokaj, kabul testi, sahip ve tekrar doğrulama.
- **V6-GOV-004:** Faz giriş/çıkış kontrol listesi, checkpoint ve devir promptu üreticisi; donanım sürümü, kaynak etkisi, yerel/bulut kararı ve açık ölçüm blokları dahil; açılış dry-run.
- **V6-GOV-005:** Kapsam değişikliği, ADR, risk, teknik borç ve ertelenen iş politikası; görev kodları asla yeniden kullanılmasın.
- **V6-GOV-006:** Tek CI/branch disiplini, geri dönüş, ilerleme hesaplaması; kullanıcı onayı gerektiren kararları ayır.

### V6-AUD
Çıktı: V5 referans commit, kapsam matrisi, kaynak envanteri ve UNKNOWN kayıtları

Kabul: Tüm mevcut ekranlar, API, stratejiler ve raporlar envanterde; bilinmeyenler açıkça işaretli.

Repo adayları: V6-R54.

- **V6-AUD-001:** Main SHA, branch zinciri, CI sonuçları, sunucuda kurulu SHA ve runtime şema sürümünü sabitle; kullanıcı tarafından bildirilen UI açılışını bağımsız doğrulamadan ayrı tut.
- **V6-AUD-002:** BIST, ABD hisse, opsiyon: dosya, API, DB, ajan, strateji ID/formül/parametre, risk vetosu, gölge/aktif işlev matrisi.
- **V6-AUD-003:** Tüm V5 route, menü, form, grafik, ayar, manuel kontrol ve Telegram/JSON/MD raporlarını ekran bazında kaydet; UI kayıp testi çıkar.
- **V6-AUD-004:** Koddan kaynak darboğazı, CPU/RSS/RAM/disk/I/O, ağ, p50/p95 gecikme, API 429 ve Python worker envanteri. Eski laptop ve özel eş zamanlı test WAIVED; gerçek kaynak verisi UNKNOWN. Hedef PC’de yeni bileşen kabul ölçümü OPS’ye bağlanır.
- **V6-AUD-005:** Mevcut BIST/ABD ileri izleme, backtest, model portföyü ve opsiyon arşivi kapsamını kontrol et; model, veri ve öğrenme boşluklarını sicile aç.
- **V6-AUD-006:** V5 karşılaştırma veri seti (izinli veya sentetik), referans karar/dolum/rapor testleri ve yedek geri yükleme senaryosu oluştur.

### V6-SEC
Çıktı: Yayın uygunluk raporu, erişim matrisi, ücretsiz kaynak sicili

Kabul: Public geçiş yalnızca açık onay ve sızıntı denetimi ile; maliyetli özellik varsayılan kapalı.

Repo adayları: V6-R46, V6-R47, V6-R48.

- **V6-SEC-001:** Git history, tüm branch/tag, LFS, release, artifact, CI log, issue, config ve örnekleri Gitleaks/manuel denetle; sır tespitinde rotate/revoke, geçmiş temizliği ve yeniden tarama.
- **V6-SEC-002:** Orijinal repo public yapılabilirliğini değerlendir; tercih: temiz, kod ve sentetik veriden oluşan public araştırma reposu; özel işlem geçmişi/hesap/konfigürasyon asla public değil.
- **V6-SEC-003:** GitHub Actions minimum izin, SHA-pin, truste…7322 tokens truncated…blocked/unknown status and log failed sync in checkpoint/handoff. Every future START, CLOSE, HANDOFF and generated chat prompt carries this rule. No private trade, credentials, account or licensed raw data transfer.

## 14.12.2026 donanım teyidi (V6-ADR-0013 / V6-CHG-0001)
Kullanıcı tüm DONANIM.md parçalarının siparişini teyit etti; tek değişiklik Scythe Mugen 6 Dual Fan Black Edition. Donanım listesi CONFIRMED, fiziksel host/ölçüm UNKNOWN. OPS-001 gerçek ölçüm ve aktivasyon kapısı, XPH-0001/RISK-0011, bütçeler, Main/V5 ve görev kapsamı korunur.


## 19.12.2026 — Owner-approved BDA-002 continuation (supersedes prior sequencing block)
BDA-001 technical benchmark DONE under V6-ADR-0018/V6-CHG-0006; exact accepted a4b0b5c0dcdbb28d0fa30532af9b22f0f648ace6 / https://github.com/wolcady/Memobot-Hisse/actions/runs/50407146059 / job 155524135519 required steps PASS. BDA-002 is the next task after the new closure-record CI succeeds. 25/146, 4/24 phases, BDA 1/6. No repeat installation, THYAO, BIST100 or precision tests. BIST100 result: 100/100, 58 calendar-day 15m requested range, 137200/133199 bars, 133199 common, no null/duplicates; 4000 extra 18:00 bars and GWIND 11.11.2026 09:45; two-symbol precision diagnostic 10641/10652 OHLC at 1e-5, not whole-market result. 18:00 session → BDA-003; numerical quality → BDA-005. XPH-0024 HIGH release gate at REL-001; source guard unchanged, no provider rights or live activation inferred. Next task covers entire BIST universe. Main/V5 unchanged, no paid service. Notion sync per protocol. Default GPT Instant; if complex architecture, PIT integrity, critical tests or persistent failures require more reasoning, ask user to switch to GPT-6.2 Sol Medium and return to Instant afterwards; no guaranteed automatic switching.

## 19.12.2026 — Kalıcı adaptif model kullanımı (V6-ADR-0019 / V6-CHG-0007)
- Tüm 24 faz ve 146 görev, gelecekteki tüm sohbetler ve devirlerde varsayılan GPT-6.2 Sol Instant (Instant). Rutin koordinasyon, kayıt/doküman düzenleme, standart kod ve test, GitHub/Notion eşitleme, CI kontrolü ve basit hata düzeltmelerinde Sol Medium kullanılmaz veya önerilmez.
- Yalnız gerçekten gerekli karmaşık mimari, kritik güvenlik/PIT/matematiksel doğrulama, belirsiz ve ciddi hata veya kalıcı test başarısızlığı gibi işlerde Instant yeterli değilse kısa gerekçe ile GPT-6.2 Sol Medium öner; kullanıcı gerektiğinde manuel geçiş yapar. Kritik iş bitince Instant'a dön. Otomatik model değiştirme yeteneği varsayılmaz; gereksiz yükseltme yok.
- Bu çalışma tercihi görev kalitesini, kaynak/CI, güvenlik, veri ve kabul kapılarını değiştirmez. Her yeni START/CLOSE/HANDOFF ve üretilen sohbet promptunda aktar; eski tarihli model önerileri bu açıklamaya tabidir.

## 19.12.2026 — Model geçiş komutu ve eylem disiplini (V6-ADR-0021 / V6-CHG-0009)
- Tüm 24 faz ve 146 görevde önceki Instant varsayılanı korunur. Gerçekten gerekli karmaşık/kritik işte Instant yeterli değilse kullanıcıya tek ve net bir model komutu ver: **Şimdi GPT-6.2 Sol — Medium.** Kritik iş bittiğinde: **Şimdi GPT-6.2 Sol — Instant.** Kullanıcı model menüsünden geçişi kendisi yapar. Otomatik geçiş varsayılmaz; gereksiz geçiş isteme.
- "Devam" talebi, mevcut yetki ve kabul kapıları içinde sıradaki somut işlemi yapmak anlamına gelir. Önce mevcut araçları kullan; aynı durum özetini, tekrarlanan özrü veya yapılmamış işi yapılmış gibi sunmayı bırak. Bir işlem gerçekten bloke ise tek seferde tam neden ve gerekli kullanıcı eylemini belirt. Başarılı testleri gerekçesiz tekrarlama. Tamamlanan işi kanıt/commit/CI ile bildir. Bu kural tüm yeni sohbet, START/CLOSE/HANDOFF ve üretilen promptlarda geçerlidir; kapsam, güvenlik ve kabul kapılarını değiştirmez.

## 20.12.2026 — Haftalık kullanım bütçesi ve düşük tüketim protokolü (V6-ADR-0024 / V6-CHG-0012)
- Tüm 24 faz/146 görev ve gelecek sohbetler: varsayılan Instant, kısa eylem odaklı cevaplar. Rutin GitHub/Notion, CI kontrolü, sicil güncelleme ve standart kod/test için Medium isteme. Kritik tasarım, güvenlik/PIT/matematik veya çözülemeyen hata için yalnız kapsamı daraltılmış gerekçeli manuel Medium iste; bitince derhal Instant'a dön. Instant'ın kabul edilmiş işini Medium ile yeniden inceleme; yeni somut hata/kanıt veya değişiklik yoksa sonuç ve SHA/CI kanıtını kullan.
- Bağlamı bütçele: her görevde güncel HEAD/Main/CI, ilgili kayıtlar ve zorunlu kurallara eriş; aynı oturumda daha önce okunmuş değişmemiş belgeyi doğrulanmış blob SHA ve mevcut içerikle tekrar kullan. Değişen veya eksik belgeyi oku; eski/stale içerik kullanma. Büyük sicilleri tam metin olarak tekrar modele dökme; ilgili ID, bağlantılı kapılar, sayım ve değişiklikleri deterministik filtrele; loglarda gerekli test özeti ve hata satırları. İlk yeni sohbette gerekli devir ve kurallar mutlaka yüklenir. Bu tasarruf zorunlu kontrolleri kaldırmaz.
- İşi doğrudan, tek görev/tek öncelikli CI disiplininde yap. Yalnız yeni/değişen modülün odaklı yerel testleri ve gerekli standart CI; kabul edilmiş probe/test/araştırmayı yeniden başlatma. Kayıt güncellemelerini aynı gerekli commit içinde birleştir; sırf ilerleme mesajı, ek durum kaydı veya kota politikası için ayrı CI başlatma. Kabul/kapanış CI ve hata düzeltme kapıları korunur. CI çalışırken yeni push yok; sürekli durum polling yerine kullanıcı dönüşü veya kontrollü tek kontrol.
- Araçları amaca yönelik ve toplu kullan; aynı yanıtı almak için web/connector/terminal tekrarlarından kaçın. Basit filtreleme, karşılaştırma, sayım ve dönüşümleri deterministik araçlara bırak. Gereksiz alt-ajan, uzun rapor, tam log ve yeniden planlama yok. GitHub/Notion mevcut kayıtları en küçük gerekli değişiklikle eşitle; zorunlu kabul, güvenlik ve lisans kanıtlarını azaltma.
- Kota yüzdesi/sıfırlanma bilgisi yalnız kullanıcı tarafından görülen değer; asistan otomatik ölçüm, model geçişi, tüketim garantisi veya sabit maliyet iddia etmez. Normalde faz sonunda veya belirgin hızlı düşüşte bir kez kullanıcıdan kalan yüzdeyi iste. Önerilen rezerv kuralı: haftalık kalan %50 altında gereksiz Medium ve yeni uzun araştırmayı durdur, kritik yükseltme için açık kullanıcı onayı; %20 ve altında yeni yoğun araç/kod işlerinden önce kullanıcıya sor, yalnız düşük maliyetli koordinasyon veya gerekli güvenli kapanış. Kullanıcı daha sıkı eşik belirleyebilir. Otomatik kredi satın alma/yenileme yok; 0 TL. Kullanıcı ağır işin devamını açıkça onaylayabilir, fakat diğer proje kapıları değişmez.
- Her yeni START/CLOSE/HANDOFF ve üretilen prompt bu protokolü taşır; tüm mevcut kabul, kaynak, risk, Paper Only, Main/V5 ve 0 TL sınırları aynı. Kullanım tasarrufu uğruna düşük kaliteli iş, uydurma kanıt veya güvenlik bypass'ı yok.

## 20.12.2026 — Görev bazlı model seçimi: Luna + Sol + Astra (V6-ADR-0025 / V6-CHG-0013)
- Kullanıcı, Instant'ın bu projede yürütücü olarak istenen performansı göstermediğini ve yeni model dağılımını açıkça onayladı. Model seçimi açısından bu bölüm önceki ADR-0019/0021/0024 tercihinin yerine geçer; ADR-0024'ün bağlam, tekrar, CI, %50/%20 rezervi ve 0 TL kuralları korunur. Tüm 24 faz/146 görev, yeni sohbet ve START/CLOSE/HANDOFF belgelerinde bağlayıcı.
- **Ana kodlama ve geliştirme: GPT-6.2 Sol — Medium.** Modül geliştirme, test yazma ve standart hata düzeltme. İşin sorumlusu bu modeli kullanır; önce Instant'a verip aynı işi yeniden yaptırmaz.
- **Ara işler: GPT-6 Luna**, seçicide mevcutsa desteklenen en düşük yeterli akıl yürütme düzeyi. GitHub/Notion eşitleme, CI durum/özet, mevcut sicil güncellemesi, devir ve kısa dokümantasyon, deterministik filtreleme. Luna erişimi yoksa veya araç işlemini yapamıyorsa tek seferde GPT-6.2 Sol — Medium ile tamamlama; tekrar tekrar Instant veya model değişimi döngüsü yok.
- **Kritik tasarım/quant matematiği/karmaşık hata: GPT-6.3 Astra — Light**, erişilebilir ve gerçekten gerekli ise; Light yetersizliği somut kanıtla belirlendiğinde Astra Medium. %50 altı kritik yükseltme ve %20 altı yeni yoğun iş için mevcut rezerv onayı geçerli. GPU/CPU/CI ve risk kapıları değişmez. Standart görevde High/Astra gereksiz.
- **Instant yalnızca araç gerektirmeyen basit sohbet, açıklama ve kısa soru**; proje kodu veya repo/Notion/CI yürütücüsü olarak varsayılan değil. Seçici model/akıl yürütme erişimi hesap ve uygulamaya bağlı; Luna veya Astra erişimi doğrulanamıyorsa desteklenen Sol Medium güvenli model alternatifidir. Hedef iş dağılımı yaklaşık Luna %55, Sol Medium %40, Astra %5; bunlar görev oranıdır, token tüketim veya fiyat garantisi değildir.
- Otomatik seçim yalnız uygulamanın sunduğu gerçek yönlendirme varsa kullanılabilir; asistan kullanıcı model menüsünü kendi başına değiştirdiğini veya garantili otomatik geçiş yaptığını iddia etmez. Model değişikliği gerekiyorsa somut tek komut: **Şimdi GPT-6 Luna.** / **Şimdi GPT-6.2 Sol — Medium.** / **Şimdi GPT-6.3 Astra — Light.** / **Şimdi GPT-6.3 Astra — Medium.** Kullanıcı seçiciden değiştirir. Uygun model mevcutsa işi doğrudan yap; yalnız model değişikliği istemek için boş tur yaratma. İş bitince sıradaki gerçek iş kategorisine göre model belirle, koşulsuz Instant'a dönüş yok.
- Kabul edilmiş işi başka modelle tekrar yapma. Tek görev/tek gerekli CI; karar, kayıt, test kanıtı ve Notion doğruluğu korunur. Ücretli API/kredi satın alma/yenileme yok. Haftalık kullanım ölçümü kullanıcı bildirimi; tüketim garantisi yok. Faz sonu kullanıcıdan kalan yüzdesini bir kez iste ve fiili görev başarısı/tüketim gözlemine göre öneriyi güncelle.
