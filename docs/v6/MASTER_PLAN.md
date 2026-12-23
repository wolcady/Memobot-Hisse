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
- **V6-SEC-003:** GitHub Actions minimum izin, SHA-pin, trusted workflow, fork/PR secrets ayrımı, korumalı Main, Dependabot ve SBOM/OSV taraması.
- **V6-SEC-004:** Ücretsiz servis uygunluk ve lisans sicili: erişim, kota, saklama, yeniden dağıtım, cloud izinleri, ticari kullanım, bağımlılık lisansı, alternatif kaynak.
- **V6-SEC-005:** 0 ücret politikası: standart runner, büyük runner/ücretli depolama/API/LLM yok; bütçe sınırı/uyarılar, stop koşulları; hizmet şartlarına uygun kullanım.
- **V6-SEC-006:** Public yayın öncesi kullanıcının ayrı onayı; ücretsiz erişim yoksa BLOCKED_FREE_DATA, kaynak izni yoksa BLOCKED_LICENSE; kotayı delme veya yetkisiz erişim yok.

### V6-BDA
Çıktı: BIST veri sözleşmesi, örnek arşiv, kalite raporu

Kabul: Gecikme etiketi, tatil ve şirket aksiyonları testleri başarılı; yetkisiz feed yok.

Repo adayları: V6-R01, V6-R03, V6-R04, V6-R05, V6-R06, V6-R55.

- **V6-BDA-001:** borsapy mevcut sağlayıcılarını benchmark et; İş Yatırım tarihsel ve KAP/izinli kaynak adaylarını şartlara göre karşılaştır; erişim hakkı ve rate-limit doğrula.
- **V6-BDA-002:** BIST hisse evreni, endeks üyeliği, sembol değişikliği, işlemden kalkma, kurumsal aksiyonlar; tarihsel üyelik yoksa survivorship riskini kaydet.
- **V6-BDA-003:** Günlük/haftalık ve izinli 15 dk veri; seans, tatil, yarım gün, müzayede, gecikme, kapanmış mum ve TL/USD dönüşümü; gelecekteki veriyi kullanma.
- **V6-BDA-004:** Finansal tabloları yayın tarihi, revizyon, TMS 29/enflasyon düzeltmesi, para birimi ve dönem ile sakla; KAP olay bağlantısı.
- **V6-BDA-005:** Artımlı çekim, tek alım/çok tüketici, cache, backfill, idempotency, checksum, eksik veri karantinası ve kaynağa göre stale eşiği.
- **V6-BDA-006:** EOD fallback, açık kalite göstergesi; gecikmeli BIST sinyali gerçek zamanlı gibi sunulmaz; BIST emir altyapısı kapsam dışı.

### V6-UDA
Çıktı: ABD IEX/SIP ayrı veri sözleşmesi ve arşiv

Kabul: Feed karışımı 0; zaman, split, seans ve SEC point-in-time testleri başarılı.

Repo adayları: V6-R02, V6-R03, V6-R04, V6-R05, V6-R06, V6-R52, V6-R55.

- **V6-UDA-001:** Alpaca Basic gerçek erişimini test et; IEX kapsamı, SIP yetkisi/gecikmesi, tarihsel veri pencere sınırı, sembol ve istek kotasını belgeye al.
- **V6-UDA-002:** NYSE/Nasdaq, ETF, endeks vekilleri, borsa takvimi, DST, tatil/yarım seans; point-in-time evren ve delisted veri boşluğu.
- **V6-UDA-003:** OHLCV, split/dividend, adjusted/unadjusted fiyat ve toplam getiri ayrımı; bar kapanışı ve yayın/ilk görülme zamanlarını doğrula.
- **V6-UDA-004:** SEC EDGAR XBRL, filings, şirket/CIK eşleşmesi; raporlama dönemi ve kabul zamanı; restatement önceki veriyi üzerine yazmaz.
- **V6-UDA-005:** İzinli makro/kur kaynakları: FRED, TCMB EVDS aday; yayın vintages ve gecikmeler; ücretsiz veri anahtarı işlem anahtarından ayrı.
- **V6-UDA-006:** Batch/stream alternatifleri, backoff, circuit breaker, feed-aware cache ve data lineage; IEX sinyalini tam piyasa SIP gibi gösterme.

### V6-ODA
Çıktı: Opsiyon snapshot/chain arşivi, veri yeterlilik matrisi

Kabul: Indicative, OPRA ve sentetik veri ayrı; eksik zincir/likidite işlem vetosu.

Repo adayları: V6-R02, V6-R03, V6-R04, V6-R05, V6-R06, V6-R55.

- **V6-ODA-001:** V5 opsiyon zinciri, sayfalama, audit, Greeks/IV, metadata, OI/hacim ve dayanak eşlemesini denetle; OCC sembol/çarpan/teslimat doğrula.
- **V6-ODA-002:** Alpaca Basic indicative ve OPRA entitlement ayrımı; tarihsel quote/trade/bar/Greeks erişimi, gerçek kullanılabilir tarih aralığı ve veri koşulları ölç.
- **V6-ODA-003:** Vade/strike tarama, listelenme ve delisting geçmişi, as-of zincir snapshot, bid/ask size, OI gün gecikmesi, olay ve tatil bilgileri.
- **V6-ODA-004:** Arşivle: karar anındaki sözleşme listesi, reddedilen aday, quote timestamp, dayanak, IV/Greeks ve kalite; ham lisanslı veri public değil.
- **V6-ODA-005:** Geçmiş tam zincir bulunamazsa gerçekçi replay yalnız kapsanan tarih/sözleşmelerde; sentetik fiyatlama sadece model testi, performans kanıtı değil.
- **V6-ODA-006:** V5 sanal takip ve indicative öğrenme ayrı kohort; OPRA gerekli kapılar ücretsiz erişimle karşılanmazsa PAPER opsiyon pasif kalır.

### V6-CLD
Çıktı: Üç bağımsız workflow, hibrit iş sınıflandırması, manifest ve güvenli model dağıtımı

Kabul: Ağır araştırma bulutta; ölçülmüş küçük işler yerelde izinli. Ücretli fallback yok; kesinti, bütçe ve takvim testleri başarılı.

Repo adayları: V6-R05, V6-R06, V6-R07, V6-R11, V6-R42, V6-R49, V6-R56.

- **V6-CLD-001:** Standart Linux GitHub-hosted runner üzerinde BIST/US/OPT araştırma workflow'ları; öncelik CI, günlük incremental, haftalık Optuna/WF, aylık veya veri eşiği ML.
- **V6-CLD-002:** Public araştırma reposuna yalnız yeniden dağıtımı ve cloud işlemeyi izin veren dataset/sentetik test; raw işlem günlüğü, hesap kimliği, sır ve özel konum yasak.
- **V6-CLD-003:** İzinli veriyi runner'da kaynaktan al; gerekiyorsa özel ve ücretsiz kota içindeki ayrı araştırma yolu açık onayla; mümkün değilse veri bağımlı eğitim BLOCKED_PRIVATE_DATA.
- **V6-CLD-004:** Dataset manifest: source/feed, as-of, hash, şema, lisans, aralık, eksikler; parça/delta, küçük cache, checkpoint ve tekrar üretilebilir seed.
- **V6-CLD-005:** Kuyruk, tek ağır cloud job başlangıç limiti, 60–120 dk timeout hedefi, concurrency/backoff; CI ve araştırma iptalleri ayrı. Yerel küçük iş için BELOW_NORMAL, en çok 4 işçi ve kaynak kapısı; iki bot ortak ağır iş lease ve çakışma önleme.
- **V6-CLD-006:** Artifact/release manifesti, hash, güvenilir commit, boyut ve güvenli model formatı; hedef PC pull-only doğrulama, gölge ve atomik swap; güvenilmez pickle yok.
- **V6-CLD-007:** Ücretsiz runner/depolama, süre/retention, missed schedule; ağır cloud iş için yerel fallback yok, no keepalive abuse. Yalnız önceden sınıflandırılmış ve ölçülmüş küçük işler yerelde; maliyet 0 TL.

### V6-VAL
Çıktı: Maliyetli backtest standardı ve test kitleri

Kabul: Deterministik tekrar üretim, sızıntı 0, maliyet ve kapsama raporu; başarısız modeller aktive olmaz.

Repo adayları: V6-R09, V6-R10, V6-R17, V6-R39, V6-R41, V6-R42, V6-R53, V6-R55.

- **V6-VAL-001:** VectorBT, LEAN ve mevcut replay'i aynı veri/karar zamanında benchmark et; hızlı vektör taraması ve event-driven doğrulama ayrımı.
- **V6-VAL-002:** Point-in-time train/validation/locked OOS; rolling/anchored walk-forward, purged folds, embargo ve CPCV uygunluğunu test et.
- **V6-VAL-003:** Gerçekçi spread, slippage, komisyon, vergi/işlem ücretleri, kur, likidite/lot/partial fill; BIST gecikme, ABD seans, opsiyon çarpan ve theta.
- **V6-VAL-004:** Look-ahead, survivorship, leakage, selection bias, imbalanced labels, data snooping ve multiple-testing kontrolleri.
- **V6-VAL-005:** Net EV, PnL, Sharpe, Sortino, Calmar, PF, MDD, CVaR, turnover, Brier, IC, DSR/PBO/PSR, block bootstrap ve etkin örneklem.
- **V6-VAL-006:** Model başına deney protokolü, baseline, seed, veri hash, kod SHA, maliyet senaryoları ve başarısız deney kayıtları; OOS bir kez final seçimde.

### V6-UXF
Çıktı: Route/özellik matrisi, tasarım tokenları ve prototip

Kabul: Her eski fonksiyon yeni route'a eşlendi; klavye, mobil, tema ve boş/hata durumları hazır.

Repo adayları: V6-R43, V6-R44.

- **V6-UXF-001:** Mevcut React/TS/Vite ve CSS envanteri; baştan tasarlanan sidebar, dashboard ve market switch; eski route'lara yönlendirme.
- **V6-UXF-002:** Tipografi, spacing, kontrast, dark/light, kart, tablo, badge, progress, chart, drawer, modal ve responsive ortak bileşenler.
- **V6-UXF-003:** Kontrol Merkezi: üç motor, rejim, fırsatlar, pozisyon, feed yaşı, PnL türü, cloud durum ve CPU/RAM; temsili veri gerçek gibi gösterilmez.
- **V6-UXF-004:** Quant Lab tasarım prototipi: Bulut Optimizasyonu, Backtest, Öğrenme, Model Registry; iş durumları ve Champion–Challenger.
- **V6-UXF-005:** Mevcut grafik/işlem detayları, ayarlar ve manuel eylemleri yeniden yerleştir; sadece yetkili yerel UI yazabilir; uzak salt okunur.
- **V6-UXF-006:** Görsel regresyon, Playwright, a11y ve performans bütçesi; eski ekranlar tüm fonksiyon eşlemesi geçmeden kaldırılmaz.

### V6-FAC
Çıktı: Sürümlü feature store ve model adayları

Kabul: Sinyal zamanında bilinen verilerle deterministik faktörler; üç motor ayrı model kayıtları.

Repo adayları: V6-R08, V6-R09, V6-R13, V6-R14, V6-R15, V6-R16, V6-R24, V6-R31, V6-R40.

- **V6-FAC-001:** Momentum, reversal, kalite, değer, kârlılık, büyüme, likidite, hacim, beta, volatilite ve teknik yapı faktörleri; Qlib Alpha158/360 aday.
- **V6-FAC-002:** PIT standardizasyon, winsorization, sektör/market nötralizasyonu, IC/Rank IC/ICIR, decay ve turnover.
- **V6-FAC-003:** ATR/EWMA, GARCH/EGARCH/GJR, HAR-RV ve basit rolling volatility benchmark; ayrı horizon ve piyasa.
- **V6-FAC-004:** HMM, GMM, Markov switching, ADX/trend ve volatilite rejimleri; belirsiz/unknown durumu; geçmişi geleceğe göre yeniden etiketleme yok.
- **V6-FAC-005:** Mevcut AlphaTrend/SuperTrend/EMA/SMC vb. strateji sinyallerini korunmuş ID'lerle feature olarak bağla; koşullu performans matrisi.
- **V6-FAC-006:** Model seçimi yalnız eğitim/validation; rejime göre soft weighting/hard veto deneyleri, OOS net fayda ve kararlılık.

### V6-BQT
Çıktı: BIST faktör, sıralama ve sinyal motoru

Kabul: TL/USD benchmark ayrı; maliyet sonrası OOS ve gölge performans, BIST emir yok.

Repo adayları: V6-R08, V6-R09, V6-R14, V6-R20, V6-R24, V6-R25, V6-R51.

- **V6-BQT-001:** BIST100/BIST30 ve uygun geniş evren; TL ve USD bazlı endeks yönü, göreli güç, sektör breadth/volume, enflasyon ve kur etkisi.
- **V6-BQT-002:** Mevcut temel/teknik skorlar baseline; value, quality, momentum, earnings revision (veri varsa), likidite ve piyasa rejimi faktörleri.
- **V6-BQT-003:** Eşit ağırlık, IC weighted, Ridge/ElasticNet, LightGBM karşılaştır; sektör ve likidite nötr aday sıralaması.
- **V6-BQT-004:** Cross-sectional momentum, mean reversion, breakout ve earnings drift; cointegration çiftleri yalnız araştırma/öneri, uygulanabilir short verisi yoksa long-only.
- **V6-BQT-005:** Beklenen getiri ve horizon, güven aralığı, giriş/stop/TP, sinyal geçerliliği, gecikme ve maliyet; otomatik emir gönderimi yok.
- **V6-BQT-006:** İleri izleme, reddedilen sinyal karşı-olgusal sonucu ve BIST sanal/model portföyü ayrı; BIST öğrenme kayıtları izole.

### V6-UQT
Çıktı: ABD hisse faktör, sıralama ve strateji motoru

Kabul: Feed-aware OOS, SPY benchmark, teknik/temel işlevler korunur; PAPER ancak ayrı kapı.

Repo adayları: V6-R08, V6-R09, V6-R14, V6-R20, V6-R21, V6-R24, V6-R25.

- **V6-UQT-001:** NYSE/Nasdaq ve ETF evreni; piyasa breadth, SPY/QQQ/IWM, sektör rotasyonu, VIX ve makro rejim; veri yoksa unknown.
- **V6-UQT-002:** Qlib faktör araştırması, SEC PIT temel skor, value/quality/profitability, momentum/reversal/earnings drift; benchmark baseline V5.
- **V6-UQT-003:** Ridge/ElasticNet, LightGBM/XGBoost ve basit ensemble; tahmin horizon, likidite, IC, turnover ve maliyet.
- **V6-UQT-004:** StatArb: Engle-Granger/Johansen, Kalman/OLS hedge ratio, PCA residual; short/borrow ve iki bacak riski varsa sadece araştırma.
- **V6-UQT-005:** Portföy adayları, stop/TP, MFE/MAE, limit ve slippage tahmini; hisse ve opsiyon yön veri paylaşımı ancak karar bağımsız.
- **V6-UQT-006:** ABD hisse PAPER ve sanal arşiv, rejected signals ve ileri izleme ayrı; mevcut risk ve otomasyon varsayılanı korunur.

### V6-OPR
Çıktı: Opsiyon fiyatlama benchmark, IV yüzeyi ve dağılım

Kabul: Matematik testleri geçer; arbitraj tutarsızlığı ve yetersiz veri açıkça bloke edilir.

Repo adayları: V6-R13, V6-R14, V6-R17, V6-R18, V6-R19, V6-R40.

- **V6-OPR-001:** QuantLib ve Vollib benchmark; Black-Scholes-Merton referans, Amerikan egzersiz için binomial/finite difference; temettü, faiz, takvim, çarpan.
- **V6-OPR-002:** Greeks (Delta/Gamma/Theta/Vega/Rho) işaret/birim, sonlu fark kontrolü; IV solver no-arbitrage bounds ve bid/ask IV bandı.
- **V6-OPR-003:** IV rank/percentile, realized vs implied, skew, term structure; yeterli temiz zincirde SVI/SABR, arbitrage-free kontrolleri; veri yoksa disabled.
- **V6-OPR-004:** EWMA/GARCH/HAR-RV ve tarihsel volatilite baseline; risk-neutral pricing ile gerçek-dünya getiri tahminini ayır.
- **V6-OPR-005:** Monte Carlo ve bootstrap dayanak + IV + zaman decay senaryoları; Heston ileri deney, seed, stres, hesaplama sınırı; ücretsiz cloud.
- **V6-OPR-006:** Teorik değer-piyasa primi farkı, model belirsizliği, spread ve exit maliyeti; model fiyatı gerçek dolum değildir.

### V6-OQT
Çıktı: CALL/PUT aday seçimi, EV ve sözleşme risk açıklaması

Kabul: V5 risk kapıları korunur, indicative/OPRA kohortları ayrı; net EV kanıtı yoksa BEKLE.

Repo adayları: V6-R10.

- **V6-OQT-001:** ABD hisse motorundan yalnız yön/horizon/olay verisi al; opsiyon kendi vade, strike, IV, Greeks, risk ve bağımsız veto kararını üretir.
- **V6-OQT-002:** Long CALL/PUT V5 strateji envanteri; trend, breakout, reversal, event avoidance; delta, DTE, moneyness, likidite ve vade seçimi deneyleri.
- **V6-OQT-003:** Sözleşme bazlı net EV: PnL dağılımı, spread, fee, slippage, theta, IV crush, exercise/expiry; senaryo tabanlı beklenen getiri.
- **V6-OQT-004:** Olasılık, breakeven, hedef/stop gerçekleşme ve vade öncesi çıkış; delta kazanma olasılığı olarak kullanılmaz; kalibre edilmiş ayrı hedefler.
- **V6-OQT-005:** Volatility arbitrage, gamma scalping, dispersion, skew/term ve multileg stratejileri yalnız araştırma adayları; mevcut long-only sınırı dışına emir yok.
- **V6-OQT-006:** LEAN veya mevcut event replay, geçmiş gerçek chain varsa seçenek taraması; yoksa yalnız ileri izleme ve kapsanan sözleşme replay, sentetik ayrı etiket.

### V6-NWS
Çıktı: Ücretsiz olay ve duygu analizi, olay veto matrisi

Kabul: Yayın ve ilk görülme saatleri ayrı; LLM API ücreti yok; olay/no-news evaluator sözleşmesi sentetik testlerle doğrulanır. Gerçek haber etkisi OOS retesti V6-XPH-0008 altında V6-LRN-004'e taşınmıştır; retest geçene kadar ampirik etki iddiası ve model kullanımı yoktur.

Repo adayları: V6-R32, V6-R33, V6-R34, V6-R35, V6-R52.

- **V6-NWS-001:** KAP, SEC, şirket IR, izinli RSS ve makro takvim; kaynak şartları, timestamp, entity eşleştirme, mükerrer ve yanlış haber kontrolü.
- **V6-NWS-002:** FinBERT/yerel küçük modeller, VADER ve kural tabanlı baseline; Türkçe model adayları lisans/benchmark; ağır inference cloud, yerel hafif.
- **V6-NWS-003:** Event study abnormal returns, earnings surprise, bilanço, temettü, makro, şirket aksiyonu; 15dk/gün/hafta horizon veri uygunluğuna bağlı.
- **V6-NWS-004:** Opsiyon earnings IV crush, olay/gün/vade riski; ücretsiz takvim eksikse güvenlik vetosu, FMP ücretli bağımlılık zorunlu değil.
- **V6-NWS-005:** Haber içeriği untrusted; prompt injection ve ham içerik public'e yüklenmez; yalnız izinli metadata/özellikler.
- **V6-NWS-006:** Aynı temel adaylarda no-news/haber-veto karşılaştırma evaluator sözleşmesi ve sentetik kontroller. Gerçek point-in-time locked-OOS sonucu, yanlış veto ve kaçırılan fırsat raporu V6-XPH-0008 altında V6-LRN-004'te çalıştırılır.

### V6-PRB
Çıktı: Motor başına kalibrasyon ve ekonomik avantaj modeli

Kabul: deterministik kalibrasyon/EV teknik sözleşmeleri ve belirsizlikte abstain. Gerçek per-engine calibration (Brier/Log Loss/ECE/reliability) ve maliyet sonrası EV locked-OOS doğrulaması V6-XPH-0008 altında V6-LRN-004’e taşınmıştır; retest geçene kadar ampirik performans iddiası yoktur.

Repo adayları: V6-R16, V6-R17, V6-R20, V6-R21, V6-R22, V6-R23, V6-R30, V6-R50.

- **V6-PRB-001:** Triple-barrier veya horizon bazlı etiket; time exit, açık/censored işlem ve intrabar stop/TP belirsizliğini ayrı işle.
- **V6-PRB-002:** Ham skor vs logistic/isotonic/Bayesian kalibrasyon; BIST/US/OPT ayrı, yeterli etkin örneklem ve base-rate.
- **V6-PRB-003:** Expected Value = olası net sonuçların olasılık ağırlıklı toplamı; opsiyon gerçek dağılım, hisse maliyetleri; güven aralığı.
- **V6-PRB-004:** Logistic, RF, LightGBM/XGBoost/CatBoost challenger; meta-labeling mevcut sinyali kabul/ret/azaltma; sınıf dengesizliği.
- **V6-PRB-005:** SHAP/permutation, leakage ve feature stability; drift/PSI, Brier, ECE, model açıklaması, fallback V5.
- **V6-PRB-006:** Reddedilen aday karşı-olgusal outcome'ları ayrı güvenilirlik; görülmeyen quote/dolum uydurma yok; model sonuçları motorlar arası taşınmaz.

### V6-RSK
Çıktı: Risk budget, stress ve portföy optimizasyonu

Kabul: Hard limitler aşılmaz; aynı dayanakta hisse+opsiyon riski birleşik kontrol.

Repo adayları: V6-R16, V6-R26, V6-R27, V6-R28, V6-R29, V6-R31.

- **V6-RSK-001:** Her motor ayrı sermaye/para birimi/risk bütçesi; V5 limitler immutable üst sınır; BIST yalnız öneri/sanal, ABD ortak broker hesabı.
- **V6-RSK-002:** Ledoit-Wolf/EWMA kovaryans, sektör/korelasyon kümeleri, beta, VaR/CVaR/ES, drawdown, stres ve gap senaryoları.
- **V6-RSK-003:** Opsiyon delta-equivalent exposure, gamma/vega/theta, premium-at-risk, max loss, expiry/exercise ve aynı dayanak çakışması.
- **V6-RSK-004:** Equal weight, inverse-vol, minimum variance, HRP, CVaR, risk parity, robust/Black-Litterman aday; skfolio/Riskfolio/PyPortfolioOpt benchmark.
- **V6-RSK-005:** Fractional Kelly yalnız sınırlı araştırma; net EV ve belirsizlik, pozisyon boyutu, turnover, nakit rezervi ve lot maliyeti; otomatik risk artışı yasak.
- **V6-RSK-006:** Risk veri eksikliği, kill switch, günlük kayıp latch, drift ve account reconciliation; broker bilgisi bilinmiyorsa yeni risk yok.

### V6-EXE
Çıktı: BIST öneri, ABD PAPER hisse/opsiyon yürütme güvenliği

Kabul: Mock ve izinli PAPER test; gerçek para ve BIST emir yok, opsiyon aktivasyonu ayrı onay.

Repo adayları: V6-R02, V6-R10.

- **V6-EXE-001:** BIST öneri ve hedef/stop izleme; gecikme etiketi ve simülasyon; kullanıcı manuel işlem geçmişi özel kalır.
- **V6-EXE-002:** ABD hisse PAPER mevcut bracket/OCO ve V5 mutabakat regresyonu; idempotency, partial fill, timeout, restart, orphan position.
- **V6-EXE-003:** Opsiyon PAPER V5 pasif adaptör: hesap yetkisi/buying power, OPRA fresh quote, position_intent, seans, DTE, broker sözleşme ve limit preflight.
- **V6-EXE-004:** Opsiyon single-leg day limit; partial entry/exit, cancel/replace, gerçek broker pozisyonu, account lease, hisse ortak bütçe; stop/exit güvenliği ve gap.
- **V6-EXE-005:** MFE/MAE, break-even, trailing ve time/expiry exit deneyleri; gerçek emir maliyeti, implementation shortfall; riski zayıflatma yok.
- **V6-EXE-006:** İşlem geçmişi ve dolum verisi private; simüle, indicative, PAPER, gerçek ayrı; etkinleştirme ancak RELEASE kapısı ve açık onayla.

### V6-LRN
Çıktı: Champion–Challenger, eğitim workflow ve model yaşam döngüsü

Kabul: Öğrenme otomatik, aktivasyon değil; eksik veriyle yeni model yayınlanmaz.

Repo adayları: V6-R08, V6-R09, V6-R11, V6-R12, V6-R23, V6-R30, V6-R36, V6-R37, V6-R38, V6-R49, V6-R56.

- **V6-LRN-001:** Karar/sinyal/veto/sonuç olay sözleşmesi; BIST, US, OPT, feed ve sim/PAPER ayrı ID; etiket gecikmesi/censored outcome.
- **V6-LRN-002:** Kapanan işlemler, reddedilen ve açılmayan sinyaller, shadow alternatifler; private gerçek veriyi public'e aktarmadan izinli araştırma yolu.
- **V6-LRN-003:** Optuna: bağımsız motor/study, seed, pruning, bütçe, parametre sınırları; günlük incremental backtest, haftalık tuning, aylık/data-driven eğitim.
- **V6-LRN-004:** Champion–Challenger aynı snapshot ve maliyetle; locked OOS, model kalibrasyonu, stres, gölge, drift ve rollback; başarısız deney saklanır. PRB-002/003/005 per-engine gerçek kalibrasyon ve maliyet sonrası EV (Brier, Log Loss, ECE/reliability, net EV ve belirsizlik) ile NWS-006 aynı aday setinde haber/no-news karşılaştırması, izinli private replay/outcome verisi bulunduğunda ölçülür (XPH-0008); locked OOS tek kullanımlıdır ve tuning girdisi olmaz.
- **V6-LRN-005:** Qlib/MLflow hafif metadata vs JSON sicil; River drift, RD-Agent/DEAP/PySR aday, ücretli LLM yok; araştırma kodu ayrı, serbest kod çalıştırma yok.
- **V6-LRN-006:** Aday manifest ve açıklama, kullanıcının açık onayı, atomik local activation/rollback; hiçbir model kod/risk/anahtar değiştiremez.

### V6-ORC
Çıktı: Motor başına karar zinciri ve açıklama

Kabul: Veto önceliği ve deterministik fallback; veri karışımı ve double counting 0.

Repo adayları: V6-R16.

- **V6-ORC-001:** BIST, ABD hisse, opsiyon ayrı skor/EV/rejim/strateji ağırlıkları; ortak kod yalnız tip, kaynak, risk sözleşmesi ve telemetry.
- **V6-ORC-002:** Mevcut V5 baseline vs equal/IC/rejim/performans ağırlığı, korelasyon düzeltilmiş ensemble, EV/meta-labeling; net OOS fayda.
- **V6-ORC-003:** Önce hard veri/risk vetosu, sonra kalibre olasılık/EV, portföy uygunluğu, eylem; confidence ve no-trade gerekçesi.
- **V6-ORC-004:** Aynı hisse üzerinde US sinyali opsiyonun kararı değil; bir motor başarısızsa diğerleri etkilenmez; merkezi hesap risk veto.
- **V6-ORC-005:** Opportunity Radar: motor içi risk-adjusted EV, horizon, likidite, veri yaşı; farklı varlık PnL'leri doğrudan puanla karıştırılmaz.
- **V6-ORC-006:** Karar izleri, feature/model SHA, ağırlık, veto, model sürümü, kullanıcı ayarı ve fallback; audit replay.

### V6-UIX
Çıktı: Yeni tüm route'lar, eski özellik eşleme ve ekran testleri

Kabul: V5 işlev kaybı 0; responsive, a11y, yetki ve veri tazeliği testleri.

Repo adayları: V6-R43, V6-R44, V6-R45.

- **V6-UIX-001:** Sidebar ve Kontrol Merkezi: piyasa seçici, durum, fırsatlar, portföy, günlük getiri türü, kaynaklar, uyarılar; üç motorun verisi ayrılmış.
- **V6-UIX-002:** BIST ve ABD hisse sayfaları: piyasa rejimi, screener, faktör/temel/teknik detay, strateji kartları, grafik, portföy ve emir/öneri durumu.
- **V6-UIX-003:** Opsiyon ekranları: dayanak, zincir, IV surface, Greeks, EV dağılımı, sözleşme detayı, sanal/PAPER ayrı, risk ve exit.
- **V6-UIX-004:** Bulut Optimizasyonu: BIST/US/OPT kartları, queue/progress/CI link, son başarı, dataset, kota/retention, artifact, hata/retry; ayrı yerel araştırma ve kaynak göstergesi. Ölçüm ve izin kapısı geçmeden yerel backtest başlatılmaz.
- **V6-UIX-005:** Backtest Merkezi, Öğrenme, Model Yönetimi: equity curve, OOS, maliyet, kalibrasyon, Champion–Challenger, deney geçmişi, onay ve rollback.
- **V6-UIX-006:** Raporlar, Sistem Sağlığı, Bekçi, Ayarlar/Bağlantılar, manuel portföy, Telegram, mevcut tüm kontroller; responsive ve dark/light.
- **V6-UIX-007:** Eski route/özellik matrisi üzerinden Playwright ve görsel regresyon, loading/empty/stale/error, salt okunur Tailscale, polling görünürlük, klavye ve mobil.

### V6-REP
Çıktı: Günlük JSON/Markdown + izleme ve bildirim

Kabul: Mevcut e-posta otomasyonu bozulmaz; rapor şeması sürümlü ve üç motor ayrı.

Repo adayları: V6-R39.

- **V6-REP-001:** V5 mevcut günlük kapanış MD/JSON sözleşmesi korunur; sürümlü QUANT alanı, üç motor, feed ve sim/PAPER ayrı, holiday/partial coverage.
- **V6-REP-002:** Günlük veri sağlığı, sinyal/veto, risk/portföy, PnL, model katkısı, EV/kalibrasyon, drift, cloud iş/deney, kaynak/kota ve açık proje bulguları.
- **V6-REP-003:** Telegram: kritik veri/risk, model aday/onay, cloud hata, sinyal grafiği, stop/TP; rate limit/dedup, özel bilgiler maskeli.
- **V6-REP-004:** GitHub run/commit/model/experiment bağlantıları; ilerleme hesaplaması görev CI vs gölge/aktivasyon ayrı; özel işlem sonucu public issue'da yok.
- **V6-REP-005:** Mevcut Gmail analiz otomasyonu ile uyumluluk testleri; örnek rapor fixture, arşiv ve aynı gün tekrar gönderim idempotency.
- **V6-REP-006:** Model raporları net EV, güven aralığı, örneklem, drift, karar ve neden; yanlış başarı iddiası ve simülasyon/gerçek karışımı yok.

### V6-OPS
Çıktı: Kaynak kabulü, pasif izleme, recovery ve güvenlik raporu

Kabul: Kaynak sınırı ve izolasyon; backup/rollback, fail-closed ve 7/24 izleme. Özel eş zamanlı yük testi zorunlu değil.

Repo adayları: V6-R05, V6-R40, V6-R41, V6-R46, V6-R47, V6-R48, V6-R49, V6-R54.

- **V6-OPS-001:** Hedef PC’de yeni yerel bileşen CPU/RSS/P95, RAM, VRAM, disk, worker/native thread, rate-limit ve canlı gecikme ölçümü; eski laptop/özel çift bot yük testi şart değil; gerçek değerler ölçüm yoksa UNKNOWN.
- **V6-OPS-002:** Artımlı hesap, bounded cache, batching, worker queue, inference ve UI polling azaltma; Polars/DuckDB/Numba benchmark. Windows süreç izolasyonu, thread limitleri, CPU fallback; SSD/HDD snapshot arşiv ve disk guard.
- **V6-OPS-003:** GitHub kesinti/kota/dataset hatası, artifact hash, stale model ve clock skew; yeni işlem veto veya doğrulanmış eski modele fallback.
- **V6-OPS-004:** Watchdog health, güvenli update, broker açık emir/pozisyon, hisse dışı asset, ledger, migration, graceful shutdown, rollback ve DB backup restore.
- **V6-OPS-005:** Secret scanning, dependency/SBOM, erişim sınırı, model supply-chain, public log/artifact taraması ve egress/izin testleri.
- **V6-OPS-006:** Normal 7/24 pasif izleme; ayrı çift bot soak/stres testi zorunlu değil. Ağ kopuşu, crash, restart, disk dolu, lease ve backpressure güvenlik testleri; yeni yerel bileşenler ölçülmeden etkinleşmez.

### V6-REL
Çıktı: V6 release, rollback, kullanıcı onayı ve kapanış paketi

Kabul: Yeni hedef PC’de Main CI ve gerçek host doğrulaması; her model bağımsız gate; opsiyon PAPER ayrı izin. Laptop V5 korunur.

Repo adayları: V6-R42, V6-R43.

- **V6-REL-001:** Tüm faz sicillerini, çapraz bağımlılık ve bulguları kapat/ertele; blocker ve kritik açıklarla release yok; 100% görev ≠ kârlılık/aktivasyon.
- **V6-REL-002:** Final regression: BIST/ABD/OPT, eski UI özellikleri, DB migration, e-posta, Telegram, model, cloud ve güvenlik; skipped test gerekçesi.
- **V6-REL-003:** Tüm V6 görevleri ayrı dalda; yeni masaüstüne taşıma sonrası kullanıcı açık onayıyla Main fast-forward/merge ve tek CI; Bekçi, açık PAPER emir/pozisyon kontrolü, backup ve rollback.
- **V6-REL-004:** Sunucuda SHA, sağlık, üç motor, cloud polling, veri kalitesi, risk, kaynak; kontrollü gölge; eski V5'e geri dönüş testi.
- **V6-REL-005:** Model onayı: en az belirlenen örneklem, net maliyetli OOS, shadow ve stres; hisse PAPER canary ve opsiyon PAPER ayrı preflight/onay; gerçek para kapsam dışı.
- **V6-REL-006:** Release notes, güncel master plan, nihai görev/deney/model/risk sicilleri, işletim kılavuzu ve sonraki faz/versiyon için devir; bitiş kriterlerini kanıtla.

## Fazlar arası repo değerlendirme kapısı (09.12.2026 kullanıcı talimatı)
REPO_REVIEW_PROTOCOL.md bağlayıcıdır: her fazın plan adayları ve faydalı yeni alternatifler incelenir; öneriler sekiz başlıkla kullanıcıya sunulur, açık onaydan önce entegrasyon yok. Test/ret/kanıt REPO_REGISTER.json ve ilgili sicillerde, kapanış ve devir promptunda yer alır. V1.1'in 24 faz/146 görev/56 başlangıç adayı/100 deney kimlikleri korunur.

## Bağlayıcı kullanıcı kararı — GPU değerlendirme (V6-ADR-0005 / V6-CHG-0002)
Her görevde ve repo/model değerlendirmesinde CPU, GPU/CUDA ve ücretsiz bulut uygunluğu gerekçelendirilir; fayda beklenen GPU hızlandırmalı alternatifler ihmal edilmez. Ağır GPU adayları da incelenir; ölçülmüş ve onaylanmış yerel sınıf ile mevcut kaynak bütçeleri içinde kullanılır. Yeni yerel çalışma sınıfı/limit değişikliği ayrı onay; ağır cloud işin otomatik yerel fallback'i yok. CPU parite, kaynak/latency ölçümü, iki bot ortak lease, CPU fallback ve aktivasyon kapıları DONANIM.md/AGENTS.md gereğince korunur. CLD, VAL, FAC, BQT, UQT, OPR, OQT, NWS, PRB, LRN, OPS ve ilgili görevlerde raporlanır. 24 faz, 146 görev, 56 repo, 100 deney ve önceki kabul kanıtları değişmez.

## Bulut backtest ve GPU koordinasyonu (V6-ADR-0006 / V6-CHG-0003)
[CLOUD_BACKTEST_PROTOCOL.md](CLOUD_BACKTEST_PROTOCOL.md) bağlayıcı kabul açıklaması: hosted job 6 saat hard limit, 60–120 dk hedef, gerçek kapasite preflight, bounded partition/checkpoint/resume, tek-parça parite, incomplete veto. CLD-001/004/005/006/007, VAL-001/002, LRN-003/004, UIX-004, REP-002, OPS-001/002/003, REL-002 görevlerinde uygulanır. GPU ADR-0005 korunur; dinamik VRAM yalnız OPS-002 fizibilite adayı, ayrı onay. Görev sayısı, bütçeler ve izinler değişmez.

## Notion coordination — V6-ADR-0012 / V6-CHG-0004
[NOTION_TRACKING_PROTOCOL.md](NOTION_TRACKING_PROTOCOL.md) is mandatory: read existing Notion records before every task; sync existing task/phase/dashboard on every status and CI change; GitHub verified registers prevail. Preserve blocked/unknown status and log failed sync in checkpoint/handoff. Every future START, CLOSE, HANDOFF and generated chat prompt carries this rule. No private trade, credentials, account or licensed raw data transfer.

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
