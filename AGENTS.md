# MemoBot Hisse — çalışma kuralları

Her görev başlamadan önce kökteki [DONANIM.md](DONANIM.md) ve [kaynak ölçüm kaydı](docs/v6/RESOURCE_BASELINE.md) okunur. V6 master planı ve sicilleri zorunludur; bu donanım sözleşmesi eski bulut-only varsayımının yerine geçer.

- V5 main ve çalışan laptop dokunulmaz. V6 ayrı dallarda birikir; main/üretim ancak taşıma ve açık onayla.
- Eski laptop ölçümü ve özel eş zamanlı iki bot yük testi kullanıcı kararıyla kapsam dışıdır; V6 geliştirmesini bloke etmez. Hedef PC'de yeni yerel bileşenlerin aktivasyon öncesi kaynak ölçümü ve normal çalışma sırasında pasif izleme korunur.
- Görev raporunda kaynak etkisi, ölçüm kanıtı veya UNKNOWN, yerel/bulut seçimi ve gerekçesi, diğer botla çakışma, test/CI sonucu ve sonraki faz bağımlılıkları yer alır. Ölçülmeyen yerel bileşen etkinleştirilmez.
- 14.12.2026 kullanıcı teyitli nihai hedef: i7-14700F, 32 GB DDR5, RTX 3060 Ti, 223 GB sistem SSD + 464 GB aktif SATA SSD + 1,8 TB arşiv HDD + 931 GB harici soğuk yedek. Önceki i5 hedefi geçersiz; yeni kullanıcı onayı olmadan mevcut 4 işçi ve diğer kaynak bütçeleri artırılmaz. RAM/CPU/GPU/SSD bütçeleri, Python 3.12, sıfır ücret, canlı öncelik, ayrı süreçler/portlar ve güvenlik sözleşmesi bağlayıcıdır.
- Ham runtime verileri, anahtarlar, özel hesap veya işlem bilgileri repo/CI loglarına yazılmaz. Public görünürlük ve canlı emir izni ayrı onay ister.
- Faz sonu devir paketine DONANIM.md referansı ve açık kaynak ölçüm/performans blokları eklenir.

## V6 merkezi proje hafızası
Her görevden önce docs/v6/MASTER_PLAN.md, PLAN_SCOPE.json, PHASE_REGISTER.json, TASK_REGISTER.json, CROSS_PHASE_REGISTER.json, RISK_REGISTER.json, DECISION_LOG.json, CHECKPOINT.json, önceki CLOSE/HANDOFF ve ilgili siciller okunur. Gerçek SHA/main/CI yeniden doğrulanır. Issue #10 takip aynası; sicil otoritedir. Kapsam değişikliği kaydedilir. CI fail ise ilerleme yok. Faz kapanışı ve devir kanıtı repoya kaydedilir.

## Donanım revizyonu kontrolü
14.12.2026: kullanıcı tüm kayıtlı parçaları teyit etti; yalnız soğutucu Scythe Mugen 6 Dual Fan Black Edition oldu. 18.12.2026: fiziksel kurulum, ilk Windows ve aygıt kontrolü kullanıcı teyitli; gerçek yük ve kaynak ölçümü UNKNOWN. DONANIM.md son kayıt ve docs/v6/PC-SETUP-HANDOFF.md bağlayıcı devam referansı; disk rol/kapasite farkı açık. CHECKPOINT.json hardware alanı ve HANDOFF_PROTOCOL.md okunur; V6-XPH-0001 / V6-RISK-0011 OPS-001 gerçek host ölçümü PASS olmadan kapanmaz. Yeni yerel aktivasyon yok; bütçeler aynı, donanımdan bağımsız geliştirme sürer.

## GOV-005 yönetim sicilleri
GOVERNANCE_PROTOCOL.md, CHANGE_LOG.json, TECH_DEBT_REGISTER.json, DEFERRAL_REGISTER.json ve TASK_ID_LOCK.json zorunlu okuma. Hassas değişiklik ayrı açık onay; engelleyici/yüksek/kritik/belirsiz iş ertelenmez. Geçmiş ID ve kayıtlar silinmez. CI sicil tutarlılığıdır; kullanıcı onayı veya gerçek host kanıtı değildir.

## GOV-006 CI ve kabul disiplini
CI_PROTOCOL.md, CI_POLICY.json, CI_EVIDENCE.json zorunlu. Önce gerçek HEAD/main/run/job/aktif CI kontrolü; aktif CI sırasında yeni push yok. DONE için gerçek SHA/run/job/adım kanıtı; faz DONE ancak görevler ve incoming kapısı tamam. Tek normal fast-forward commit; force push, Main/deploy/public/risk/emir/model ve kaynak limit değişikliği ayrı onay. Progress sicilden hesaplanır.

## Repo değerlendirme ve onay kapısı (AUD-001)
Her fazda Master Plan repo adaylarının tamamını ve faydalı yeni alternatifleri araştır. docs/v6/REPO_REVIEW_PROTOCOL.md ve REPO_REGISTER.json zorunlu. Yeni repo önerisi sekiz başlıklı değerlendirme ve açık kullanıcı onayı olmadan entegre edilmez. Onaylı repo hedef görevde test edilir; kanıt, pin, lisans, kaynak etkisi ve ret gerekçesi sicile yazılır. Faz kapanış/devir promptu bu kuralı taşır.

## GPU kapasitesinden etkin yararlanma — 09.12.2026 (V6-ADR-0005 / V6-CHG-0002)
- Her görev ve repo/model değerlendirmesinde CPU, yerel GPU/CUDA ve izinli ücretsiz bulut seçeneklerini iş yüküne göre değerlendir. GPU kullanımından sırf önceki CPU alışkanlığı veya isteğe bağlı olması nedeniyle kaçınma; hesaplama faydası kanıtlanabilen işte GPU adayını mutlaka değerlendir. Veri çekme, I/O, küçük hesap ve güvenlik taraması gibi GPU faydası beklenmeyen işlerde CPU yeterlidir; gerekçeyi kısa kaydet.
- Özellikle uygun paralel Monte Carlo, matris/vektör işlemleri, ML eğitim/çıkarımı, NLP ve batch araştırmada CUDA destekli adayları incele. CPU referansıyla aynı veri, seed, hassasiyet/tolerans ve çıktı sözleşmesi üzerinden süre, throughput, peak VRAM/RAM, CPU, aktarım maliyeti ve canlı gecikme etkisini ölç; doğruluk/parite bozuluyorsa GPU yolunu kabul etme. GPU modeli veya bağımlılığı yeni ise repo onay protokolü geçerlidir.
- GPU için uygunluğu ölçülmüş, önceden sınıflandırılmış ve onaylı yerel işler kaynak sözleşmesi içinde çalışabilir. Ağır GPU adayı da değerlendirilir; mevcut yerel/bulut çalışma sınıfı veya kaynak sınırı dışına çıkması gerekiyorsa ayrı açık onay ve CLD/OPS kabulü gerekir. Ağır cloud işin otomatik yerel fallback'i yoktur. GPU boş kabul edilmez; gerçek kullanılabilir VRAM, ekran/Windows ve diğer bot kullanımı kontrol edilir. Hisse 3 GiB VRAM üst sınırı, diğer bot 3 GiB ve 2 GiB ortak ekran/rezerv, 4 ağır worker/native thread ve diğer bütçeler değişmez. Ortak lease, düşük öncelik, bounded batch, iptal/backpressure; GPU baskısında küçült, uygun CPU yoluna geç veya ertele. CPU fallback zorunlu; ücretsiz GitHub CI CPU-only kalır.
- Donanım revizyonu/gerçek ölçüm UNKNOWN ise aktivasyon yok. GPU kullanımı model, emir, risk, canlı dağıtım veya kaynak limiti onayı sayılmaz. Her görev raporunda GPU uygunluğu (YES/NO/UNKNOWN), tercih edilen çalışma yeri, gerekçe ve ölçüm/kanıt (veya UNKNOWN) belirtilir; faz devir promptuna taşınır.

## Bulut backtest dayanıklılığı — V6-ADR-0006 / V6-CHG-0003
[docs/v6/CLOUD_BACKTEST_PROTOCOL.md](docs/v6/CLOUD_BACKTEST_PROTOCOL.md) her görevde zorunlu referans. Hosted job 6 saat hard limit; mevcut 60–120 dk hedef, gerçek runner kapasitesi, güvenli parçalama, kalıcı checkpoint/resume, tek-parça parite ve incomplete sonuç vetosu. İlgili görev ve XPH kayıtlarını oku. GPU mevcut sınırları, CPU fallback, ağır yerel sınıf ve yeni repo onay kapıları değişmez. Dinamik VRAM sadece OPS-002 fizibilite adayı; ayrı onay gerekir. Sonraki faz promptuna aktar; uygulama/test olmadan DONE yok.

## Notion coordination — V6-ADR-0012 / V6-CHG-0004
[NOTION_TRACKING_PROTOCOL.md](docs/v6/NOTION_TRACKING_PROTOCOL.md) is mandatory: read existing Notion records before every task; sync existing task/phase/dashboard on every status and CI change; GitHub verified registers prevail. Preserve blocked/unknown status and log failed sync in checkpoint/handoff. Every future START, CLOSE, HANDOFF and generated chat prompt carries this rule. No private trade, credentials, account or licensed raw data transfer.

## 19.12.2026 — Kalıcı adaptif model kullanımı (V6-ADR-0019 / V6-CHG-0007)
- Tüm 24 faz ve 146 görev, gelecekteki tüm sohbetler ve devirlerde varsayılan GPT-6.2 Sol Instant (Instant). Rutin koordinasyon, kayıt/doküman düzenleme, standart kod ve test, GitHub/Notion eşitleme, CI kontrolü ve basit hata düzeltmelerinde Sol Medium kullanılmaz veya önerilmez.
- Yalnız gerçekten gerekli karmaşık mimari, kritik güvenlik/PIT/matematiksel doğrulama, belirsiz ve ciddi hata veya kalıcı test başarısızlığı gibi işlerde Instant yeterli değilse kısa gerekçe ile GPT-6.2 Sol Medium öner; kullanıcı gerektiğinde manuel geçiş yapar. Kritik iş bitince Instant'a dön. Otomatik model değiştirme yeteneği varsayılmaz; gereksiz yükseltme yok.
- Bu çalışma tercihi görev kalitesini, kaynak/CI, güvenlik, veri ve kabul kapılarını değiştirmez. Her yeni START/CLOSE/HANDOFF ve üretilen sohbet promptunda aktar; eski tarihli model önerileri bu açıklamaya tabidir.

## 19.12.2026 — Model geçiş komutu ve eylem disiplini (V6-ADR-0021 / V6-CHG-0009)
- Tüm 24 faz ve 146 görevde önceki Instant varsayılanı korunur. Gerçekten gerekli karmaşık/kritik işte Instant yeterli değilse kullanıcıya tek ve net bir model komutu ver: **Şimdi GPT-6.2 Sol — Medium.** Kritik iş bittiğinde: **Şimdi GPT-6.2 Sol — Instant.** Kullanıcı model menüsünden geçişi kendisi yapar. Otomatik geçiş varsayılmaz; gereksiz geçiş isteme.
- "Devam" talebi, mevcut yetki ve kabul kapıları içinde sıradaki somut işlemi yapmak anlamına gelir. Önce mevcut araçları kullan; aynı durum özetini, tekrarlanan özrü veya yapılmamış işi yapılmış gibi sunmayı bırak. Bir işlem gerçekten bloke ise tek seferde tam neden ve gerekli kullanıcı eylemini belirt. Başarılı testleri gerekçesiz tekrarlama. Tamamlanan işi kanıt/commit/CI ile bildir. Bu kural tüm yeni sohbet, START/CLOSE/HANDOFF ve üretilen promptlarda geçerlidir; kapsam, güvenlik ve kabul kapılarını değiştirmez.
