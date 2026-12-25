# V6 kaynak başlangıç kaydı — 08.12.2026 (donanım teyidi: 14.12.2026)

Durum: DEVELOPMENT_READY / RESOURCE_UNKNOWN. Kullanıcı eski laptopta denenen ölçümde null değerler gördüğünü, borsanın kapalı olduğunu bildirdi; ham rapor paylaşılmadı. 08.12.2026 kullanıcı kararıyla eski laptop ölçümü ve özel iki bot eş zamanlı yük testi zorunlu olmaktan çıkarıldı. Hedef donanım tasarım temelidir, performans ölçümü değildir. Eksik ölçümler geliştirmeyi bloke etmez; yeni yerel bileşenler hedef PC'de ölçülmeden etkinleştirilmez. CI runner değerleri gerçek PC ölçümü sayılmaz.

Nihai kullanıcı donanım bildirimi: i7-14700F (20C/28T), 32 GB DDR5, RTX 3060 Ti 8 GB, 223 GB sistem SSD, 464 GB aktif SATA SSD/DuckDB, 1,8 TB HDD arşiv, 931 GB USB 3.0 soğuk yedek. Ayrıntılar DONANIM.md. Önceki i5 planı geçersiz. Kaynak bütçeleri korunuyor; işlemci artışı ölçülmüş hız artışı veya otomatik işçi artırma yetkisi değildir.

| Ölçüt | Hedef | Mevcut ölçüm |
|---|---|---|
| Canlı RAM | <=4 GiB | UNKNOWN |
| Araştırma RAM | <=8 GiB | UNKNOWN |
| Toplam RAM | <=12 GiB | UNKNOWN |
| Ağır işçi/native thread | <=4 | UNKNOWN |
| CPU ortalama/P95/peak | ölç ve canlı gecikmeyi koru | UNKNOWN |
| GPU VRAM | <=3 GiB | UNKNOWN |
| Sıcak disk | <=150 GB | UNKNOWN |
| Canlı karar gecikmesi | referans korunacak | UNKNOWN |

## Koddan doğrulanmış, ölçüm olmayan bilgiler
- V5 main başlangıç commit: d787b3c9808a5fc55255213a3ca35bc1cecc2cf7.
- server/us/resource-scheduler.ts BIST/US strateji kuyruğunda varsayılan concurrency=1, izinli 1–4. Bu tüm botun CPU veya alt süreçlerini sınırlamaz.
- server/bist/borsapy.ts Python alt süreçleri açar; bu süreçler RAM/CPU ölçümüne dahil edilmeli.
- scripts/watchdog.mjs Python 3.12 bootstrap kontrolü ve iki ayrı Python ortamı hazırlıyor; gerçek kurulu sürüm yerelde doğrulanmalı.
- server/main.ts port 3000 varsayılanı; Bekçi 3017 varsayılanı; gerçek dinleme portu bilinmiyor.
- V5 için genel süreç ağacı RAM/CPU/GPU/disk ölçümü ve enforce edilen bütçe henüz kanıtlanmadı.

## Salt okunur ölçüm
Canlı repo klasöründe (checkout değiştirmeden) PowerShell:
```powershell
git fetch origin v6-foundation
git show origin/v6-foundation:scripts/measure-hisse-resources.ps1 | Set-Content -Encoding ASCII "$env:TEMP\measure-hisse-resources.ps1"
powershell -NoProfile -File "$env:TEMP\measure-hisse-resources.ps1" -RepoRoot "$PWD" -Port 3017 -DurationSeconds 120
```
Port gerçek Hisse portuyla değiştirilebilir. Script botu başlatmaz/durdurmaz, anahtar okumaz, repo branch değiştirmez. Rapor varsayılan olarak TEMP altında JSON; kullanıcı paylaşmadan hiçbir yere gönderilmez. Root veya süreç kapsamı bulunamazsa UNKNOWN. WDDM GPU süreç ölçümü bu sürümde yok. Disk sayımı dosya boyutlarını toplar; gerçek tahsis, hardlink ve açık WAL değişimi farklı olabilir. Windows'ta çalıştırma ve ölçüm henüz doğrulanmadı.

## Ölçüm kayıtları ve kapsam kararı
- BASE-LAPTOP-001: WAIVED_BY_USER; eski laptop ölçümü artık zorunlu değil. Null değerler ölçüm başarısı sayılmaz.
- BASE-DESKTOP-001: DEFERRED; hedef PC'de yeni yerel bileşenler için aktivasyon öncesi ölçüm.
- BASE-DESKTOP-002: WAIVED_BY_USER; özel eş zamanlı iki bot yük testi zorunlu değil.
- BASE-DESKTOP-003: DEFERRED; yeni yerel ağır işlerin izole kaynak/latency kabulü, aktivasyondan önce.
- BASE-DESKTOP-004: NORMAL_MONITORING; normal 7/24 pasif izleme, ayrı stres testi veya geliştirme ön koşulu değil.
Kısa örnek tanısaldır; hedef makine uygunluğu veya P95 SLA kanıtı değildir. WAIVED ölçümün başarılı olduğu anlamına gelmez.

## Donanım listesi teyitli, ölçüm açık (14.12.2026)
Kullanıcı kayıtlı tüm parçaları teyit etti, yalnız soğutucu Scythe Mugen 6 Dual Fan Black Edition (SCMG-6000DBE). Siparişler verildi; montaj ve gerçek kaynak ölçümü UNKNOWN. V6-XPH-0001 / V6-RISK-0011 OPS-001 ölçümü bekler; yeni yerel aktivasyon yok. Intel Default Settings altında CPU package power, sıcaklık, throttling, latency ve mevcut bütçeler doğrulanır.

## AUD-004 source audit (09.12.2026)
See AUD-004-RESOURCE-AUDIT.md for bottleneck hypotheses, worker/queue inventory, measurement fields and OPS retest. V6-XPH-0006 → OPS-002. R54 psutil approval pending (REPO-REVIEW-R54.md), PowerShell retained. Actual CPU/RSS/RAM/I/O/disk/VRAM/network/latency/429 UNKNOWN, no new target acceptance, no activation.

## GPU değerlendirme standardı (V6-ADR-0005)
Her görevde CPU/GPU/bulut uygunluğu gerekçelendirilir; uygun GPU işleri için CPU parite ve uçtan uca süre/throughput, peak VRAM/RAM/CPU, veri transferi, canlı gecikme ve diğer bot/ekran baskısı ölçümü. Gerçek ölçümler UNKNOWN, aktivasyon yok. DONANIM.md bütçeleri, ortak lease ve CPU fallback korunur; ağır GPU adayları değerlendirilir, mevcut çalışma sınıfı dışına geçiş ayrı onay ister.

## 18.12.2026 — İlk açılış tanı kontrolü (OPS-001 kabulü değil)
PC montajı, BIOS F18, Windows kurulumu ve aygıt sorunlarının çözümü kullanıcı teyitli; 20C/28T, 32 GB DDR5 XMP 6000, RTX 3060 Ti 8 GB algılandı. HWiNFO hafif kullanım CPU package 49°C, ortalama 43°C, max çekirdek 55°C, max package power yaklaşık 55 W, throttling yok; GPU 49.3°C, hotspot max 68.6°C, WHEA 0. Yük altında PCIe sayaçları tekrar izlenecek. Disklerin fiili harfleri C NVMe/F SATA/G HDD/H USB; F 240 GB olduğundan eski 464 GB aktif SATA kapasitesi varsayılmayacak. Gerçek C/F boş alan/kapasite ve kullanım hedefi mutabakatı bekleniyor. DONANIM.md ve PC-SETUP-HANDOFF.md. BASE-DESKTOP-001/003 ölçüm UNKNOWN; PASS veya aktivasyon yok; kaynak bütçeleri değişmedi.

## 24.12.2026 — F: tahsisi ve disk sağlığı kabulü (V6-ADR-0062, OPS-001 kabulü değil)
Kullanıcı teyidi: **F: sürücüsü yalnız Memobot Hisse'ye ayrılmıştır; F:'te başka bir bot, veri veya iş olmayacaktır.** Bu, 18.12.2026 kaydındaki "eski 464 GB aktif SATA kapasitesi varsayılmayacak" uyarısının kapsamını daraltır: 240 GB'lık Kingston A400 paylaşılmadığından 150 GB sıcak disk bütçesi kapasite olarak makul görünür. Repo fiilen `F:\Bots\Memobot-Hisse` altındadır; arşiv G: (2 TB HDD), harici soğuk yedek H: olarak kalır.

**Disk sağlığı — sahip onayıyla kapatıldı:** Kullanıcı 24.12.2026'da mevcut SMART okumasını (C: %69, F: %67 kalan ömür, arıza/uyarı yok; 17–18.12.2026 kaydı) yeterli kabul etmiş ve **SMART'ın yeniden ölçülmesini gerekli görmemiştir**. Kingston A400'ün DRAM'siz giriş seviyesi SATA SSD olması ve 7/24 SQLite WAL + DuckDB yazma yükü altındaki yazma dayanıklılığı, sahibin kabul ettiği **artık risk** olarak kaydedilir; bu konu için ayrı bir ölçüm kapısı tutulmaz. Sıcak veriyi bölme (aktif DB F:, cache/staging C:) bir seçenek olarak açık bırakılmıştır, zorunluluk değildir.

**Bu kayıt neyi kapatmaz:** F:'in gerçek boş alanı ve 150 GB sıcak veri + WAL büyümesi + staging/rollback toplamının 240 GB'a sığıp sığmadığı hâlâ ölçülmemiştir (`scripts/measure-host-baseline.ps1` bunu verir). Yük altında CPU/RAM/VRAM/worker ve canlı karar gecikmesi ölçümleri de yapılmamıştır. **V6-XPH-0001 IN_PROGRESS/blocking, V6-RISK-0011 OPEN, BASE-DESKTOP-001/003 UNKNOWN olarak devam eder; hiçbir bütçe değişmemiş, hiçbir bileşen aktive edilmemiştir.**

## 24.12.2026 — Hedef host temel ölçümü (OPS-001 kısmi; kabul değil)
`scripts/measure-host-baseline.ps1`, gerçek hedef hostta çalıştırıldı (source TARGET_HOST, assessment OBSERVATION_NOT_ACCEPTANCE). Rapor `%TEMP%` altında tutuldu, repoya ham çıktı alınmadı.

**Fiziksel specs (ölçüldü):** Intel Core i7-14700F, 20 fiziksel / 28 mantıksal; 2 x 16 GiB DDR5 @ **6000 MHz** (XMP çalışıyor), toplam 31,84 GiB; NVIDIA RTX 3060 Ti, **8 GiB VRAM**, sürücü 621.47; Windows 11 Pro build 26300.

**Disk rolleri — eski uyuşmazlık çözüldü:** Ölçülen kapasiteler plandaki rakamlarla birebir eşleşiyor, yalnız **roller terstir**:
| Plan | Gerçek sürücü | Ölçülen |
| --- | --- | --- |
| "223 GB sistem SSD" | **F:** Kingston SA400S37240G (SATA SSD) | 240,1 GB = **223,6 GiB**, 238,9 GB (222,5 GiB) boş, %99,5 |
| "464 GB aktif SATA SSD" | **C:** MLD M300 NVMe SSD | 499 GB = **464,7 GiB**, 332,5 GB boş, %66,6 |

Yani plandaki rakamlar GiB değerleridir ve eksik/küçük donanım yoktur; planın sistem diski saydığı 223'lük birim fiilen veri diski F:, aktif SATA saydığı 464'lük birim ise sistem diski C: (ve SATA değil NVMe). **18.12.2026 kaydındaki "eski 464 GB aktif SATA kapasitesi varsayılmayacak" uyarısı bu ölçümle kapanmıştır.** Arşiv G: WDC WD20EZRX 2000,4 GB (%100 boş), harici soğuk yedek H: WD Elements 1000,2 GB (%91,6). Dört fiziksel diskin dördü de `HealthStatus: Healthy`. 150 GB sıcak veri sınırı (= 139,7 GiB) F:'in 222,5 GiB boş alanına sığar ve ~83 GiB WAL/staging/rollback payı bırakır; **Hisse'nin fiilî sıcak disk kullanımı hâlâ UNKNOWN** (F: şu an boş).

**VRAM:** 8 GiB toplam, ölçüm anında 2,24 GiB kullanımda / 5,6 GiB boş, GPU 49°C, util %29. `nvidia-smi --query-compute-apps` **hiçbir compute süreci göstermedi (tümü [N/A])**; kullanımın tamamı masaüstü grafiğidir (explorer, Chrome, Edge, NVIDIA Overlay, Widgets, terminal ve masaüstü uygulamaları). Bu nedenle 2,24 GiB bir "ekran rezervi taban değeri" değil, **çok sayıda masaüstü uygulaması açıkken** ölçülmüş bir üst gözlemdir; 7/24 bot sunucusu modunda gerçek ekran payının belirgin biçimde altında kalması beklenir. Hisse 3 GiB / diğer bot 3 GiB / ekran-rezerv 2 GiB bütçeleri **değişmemiştir**; bu ölçüm bütçelerin aşıldığını göstermez, ancak ekran payının botlar çalışırken yeniden ölçülmesi OPS-002/OPS-006'da gereklidir.

**Ölçülemeyenler:** CPU package power/sıcaklık/throttling bu araçta **UNKNOWN** (OpenHardwareMonitor WMI sağlayıcısı yok, ACPI termal zone açık değil) — HWiNFO referans olmaya devam eder; 17–18.12.2026 hafif kullanım okuması geçerlidir. SMART predict-fail UNKNOWN (yönetici hakkı gerekir); disk sağlığı V6-ADR-0062 ile sahip onayıyla zaten kapatılmıştır. CPU örneklemesi makine geneli ve **boşta/masaüstü kullanımı** altındadır (mean %11,1, P95 %18, peak %22, 27 örnek) — yük altı ölçüm değildir.

**Durum:** Bu kayıt V6-XPH-0001'in "Fiziksel specs" ve disk/VRAM kapasitesi kısmını karşılar. **Yük altında CPU/RAM/VRAM/worker, süreç bazlı canlı/araştırma RAM ayrımı ve canlı karar gecikmesi hâlâ ölçülmemiştir** (bot çalışmasını gerektirir, `scripts/measure-hisse-resources.ps1`). **V6-XPH-0001 IN_PROGRESS/blocking, V6-RISK-0011 OPEN, BASE-DESKTOP-001/003 UNKNOWN devam eder; hiçbir bütçe değişmemiş, hiçbir bileşen aktive edilmemiştir.**

## 24.12.2026 — Termal ve throttling kapanışı (V6-ADR-0063)
Kullanıcı teyidi: **hedef host 5 gündür kesintisiz açık ve hiçbir sıcaklık problemi yaşanmadı**; termal/sıcaklık test maddeleri bu gözlemle kapatılmıştır. 5 günlük kesintisiz 7/24 çalışma, bu projenin alabileceği herhangi bir kısa okumadan daha güçlü bir sürdürülebilir termal kararlılık kanıtıdır; 17–18.12.2026 ön tanısı zaten throttling göstermiyordu ve geniş pay vardı (CPU package 43–49°C, çekirdek max 55°C, package power max ~55 W; PL1 65 W / PL2 219 W. GPU 49°C, hotspot max 68.6°C, WHEA 0).

Bunun sonucu olarak **HWiNFO artık bekleyen bir referans değildir** ve `measure-host-baseline.ps1`'in package power/sıcaklık alanlarını UNKNOWN döndürmesi (OpenHardwareMonitor WMI sağlayıcısı yok, ACPI termal zone açık değil) bir eksiklik sayılmaz.

**Kapsam — ne kapandı, ne kapanmadı:** Kapanan şey, hostun **mevcut yükü** altındaki sürdürülebilir termal kararlılıktır; bu yük masaüstü kullanımı + Kripto botudur. Hisse'nin kendi ağır yerel bileşenleri (backtest, Optuna, ML, GPU çıkarımı) bu hostta henüz yoktur, dolayısıyla o yük altındaki termal davranış ölçülmemiştir; bunlar ileride etkinleştirilirse DONANIM.md'nin pasif izleme ve geri basınç kuralları geçerlidir, yeni bir kapı açılmaz. **V6-XPH-0001 kalan parçaları için IN_PROGRESS/blocking devam eder: süreç bazlı canlı/araştırma RAM ayrımı, gerçek yük altında worker/native thread bütçesi ve canlı karar gecikmesi — üçü de Hisse botunun çalışmasını gerektirir.** Hiçbir bütçe değişmemiş, hiçbir bileşen aktive edilmemiştir.

## 24.12.2026 — Süreç ölçümü ve XPH-0001'in V6-REL-004'e taşınması (V6-ADR-0064)
`scripts/measure-hisse-resources.ps1 -DurationSeconds 180` hedef hostta çalıştırıldı: **34 örnek, 0 geçersiz**, port 3017, 28 mantıksal işlemci. Süreç ağacı başlangıçta **4,86 GiB private / 0,75 GiB working set / 20 süreç / 236 thread** gösterdi ve ölçüm boyunca **1,72 GiB private / 0,37 GiB working set / 8 süreç / ~100 thread**'e indi. Tepe değer kalıcı tüketim değildir: açılışta doğrulanan iki Python ortamının (BORSAPY 50 paket, MEMOBOT_US_RESEARCH 144 paket) süreçleri çıktıkça düşmüştür. Repo diski 1,07 GiB / 67.463 dosya (yalnız taranan kök). Sistem boş RAM ortalama 15,10 GiB. Script'in kendi hükmü: `OBSERVATION_ONLY_NOT_TARGET_ACCEPTANCE`.

**Ölçülemeyenler ve bir araç hatası:** `cpuLogicalEquivalent` ve `cpuMachinePercent` **tamamen 0** döndü. Bu boşta olmanın sonucu değildir — aynı gün host temel ölçümü makine genelinde mean %11,1 / P95 %18 okumuştu — dolayısıyla **makine geneli CPU sayacı çalışmamıştır ve düzeltilmeden CPU kabulü alınamaz**. `liveVsResearch=UNKNOWN_NOT_CLASSIFIED`, `heavyWorkerLimit=UNKNOWN_NOT_ENFORCED`, `gpuVram=UNKNOWN_WDDM_NOT_MEASURED` script tasarımı gereği ölçülmemiştir. Konsolda basılan özet tablosunun tüm alanları `null` görünür; bu bir yazdırma hatasıdır, JSON raporu doğru ve eksiksizdir.

**Asıl bulgu — ölçülecek yük yok:** V6-XPH-0001'in kabul şartı *"ilgili bileşenlerin **aktivasyon öncesi** kaynak ve latency kabul ölçümü PASS"* der. Doğrulandı: `shared/` altındaki **26 V6 contract modülünden runtime (`server/`, `src/`; test dışı) tarafından import edileni 0'dır**. Çalışan süreç `.env` bulunmayan V5 kabuğudur; hiçbir bağlantı kurmaz, hiçbir iş yapmaz. Bu nedenle bu gece alınan her ölçüm boşta bir kabuğun ölçümüdür ve bileşen bütçelerini doğrulamaz; kabul sayılsaydı kanıtsız bir PASS üretirdi (`assertNoActivationWithoutMeasurement`'ın engellemek için var olduğu durum). Engel sahibin müsaitliği değil, **aktivasyonun henüz gerçekleşmemiş olmasıdır**.

**Karar (V6-ADR-0064 / V6-CHG-0038):** V6-XPH-0001'in hedefi `V6-OPS-001` → **`V6-REL-004` (Host ve rollback)** olarak taşındı; `target_phase_id`, `owner` ve `due_phase_id` V6-REL'e güncellendi. **Kabul metni, severity (HIGH) ve `blocking=true` aynen korunmuştur** — bulgu bölünmemiş, hiçbir kapı gevşetilmemiştir. Projenin V6-XPH-0030/0031/0034'te kullandığı retarget kalıbı uygulanmış, kayıt evidence satırlarına yazılmıştır. `DEFERRED` statüsü bilinçli olarak **kullanılmamıştır**: faz kapanış gate'i yalnız OPEN/IN_PROGRESS/VALIDATING/REOPENED'ı blocking saydığı için DEFERRED, bulgunun V6-REL'i bloklamasını sessizce kaldırırdı.

**Sonuç:** V6-OPS-001'i hedefleyen bulgu kalmadı (`report --phase V6-OPS` → OPS-001 hedefli: 0), görev kabul edilebilir. V6-REL fazı bir HIGH blocking bulgu daha taşır; V6-REL-004'te aktivasyon öncesi CPU canlı/araştırma ayrımı, ağır worker ve native thread bütçesi, GPU VRAM atfı ve canlı karar gecikmesi ölçülmek zorundadır. **Hiçbir bütçe doğrulanmış sayılmıyor, `componentsActivated=0` değişmedi, hiçbir bileşen aktive edilmedi.**

## 24.12.2026 — Hosted runner gerçek kapasite ölçümü (V6-OPS-002, XPH-0016 kısmi)
CLD-007'nin zaten onaylı bounded opt-in Ubuntu job'ı yeniden çalıştırıldı (CI `51646354396`, job `159642046862`, SUCCESS; `[cld007-linux-diagnostic]` marker, 5 dk tavan, yeni workflow/bağımlılık yok, CPU-only, ücretsiz). Ölçülen gerçek değerler:

| Ölçüt | Ham | Okunabilir |
|---|---|---|
| `affinity_cpu_count` | 4 | 4 vCPU |
| `mem_total_bytes` | 16.759.398.400 | 15,61 GiB |
| `mem_available_bytes` | 15.353.102.336 | 14,30 GiB |
| `disk_free_bytes` | 92.178.411.520 | **85,85 GiB** |
| 16 × 256 KiB hash/I/O | wall 4.051.545 ns | 4,05 ms (süreç CPU 3,73 ms, peak RSS 31.852 KiB) |

**Referans ile karşılaştırma — bir sapma var:** CLOUD_BACKTEST_PROTOCOL.md'nin 09.12.2026 referansı public runner için 4 vCPU/16 GB RAM diyor; ölçüm bunu doğruluyor. Ancak aynı referans "her ikisi **14 GB SSD**" diyor, oysa ölçülen boş disk **85,85 GiB** — yani kayıtlı referans gerçek kapasiteyi ciddi biçimde eksik gösteriyor. Bu, `assertRunnerCapacityMeasured`'ın referansı ölçüm yerine saymayı neden reddettiğinin somut gerekçesidir: protokolün kendi kuralı ("Gerçek kullanılabilir CPU/RAM/disk ve image overhead her job başlangıcında ölçülür") bu sapma yüzünden vardır. Referans satırı güncellenmedi — protokol metni ayrı bir kayıt konusudur; burada yalnız ölçülen değer ve sapma kaydedilmiştir.

**Job'ın kendi beyanıyla ölçülmeyenler:** "No upload, real account quota, remote persistence, production lease or activation verified." Buna karşılık iki gerçek kanıt üretti: fiili child kesintisi + restart byte digest ve **iki bağımsız süreç yarışı + bayat rezervasyon vetosu** — yani atomik ortak lease'in sentetik ama gerçek koşan kanıtı.

**V6-XPH-0016 durumu:** Kabul dört kalem istiyor. Karşılanan: **gerçek hosted kapasite** (yukarıdaki ölçüm) ve **atomik ortak lease'in** süreç-yarışı kanıtı. Karşılanmayan: **quant throughput** (hash/I/O örneği quant yükü değildir), **ölçülmüş soft deadline/upload rezervi** (job açıkça upload doğrulamadı), **timeout/OOM/disk enforcement** ve **gerçek hesap kotası**. Bulgu HIGH/blocking, VALIDATING olarak açık kalmaya devam ediyor; V6-OPS-002 `CI_PASSED`, DONE değil.

## 24.12.2026 — OPS-002 runner bütçe ölçümü: quant throughput, guard enforcement, upload hazırlığı
Sahip onaylı yeni opt-in job `OPS-002 bounded runner budget diagnostic` (CI `51650534262`, job `159656054095`, SUCCESS; `[ops002-runner-budget]` marker, 10 dk job / 5 dk adım tavanı, ubuntu-latest, CPU-only, yalnız stdlib, **yeni bağımlılık ve yeni action yok** — workflow hâlâ sadece checkout/setup-node/setup-python pinliyor). Python 3.12.16, 4 vCPU, peak RSS 33.012 KiB.

| Ölçüm | Runner (gerçek) | Bu çalışma alanı (referans) |
|---|---|---|
| Quant float throughput | **1.336.960 örnek/sn** (120.000 örnek, wall 89,76 ms, süreç CPU 89,75 ms) | 2.313.113 örnek/sn (51,9 ms) |
| 4 MiB artifact yazma + sync | **4.674.241.827 ns ≈ 4,67 sn** | 85,2 ms toplam hazırlık |
| gzip sıkıştırma | 104.308.005 ns ≈ 104 ms | — |
| sha256 digest | 3.899.886 ns ≈ 3,9 ms | — |
| Yerel hazırlık toplamı | **4,78 sn** | 85,2 ms |

**En önemli bulgu — upload rezervi sanıldığından büyük:** 4 MiB'lık bir artifact'ı dayanıklı biçimde (write + `os.sync()`) diske yazmak hosted runner'da **4,67 saniye** sürüyor; bu çalışma alanında aynı iş 85 ms. Yaklaşık 55 kat fark. Bu, soft deadline'ın bırakması gereken upload payının küçük bir yuvarlama değil, ölçülmesi gereken gerçek bir kalem olduğunu gösteriyor: yalnız yerel hazırlık, 4 MiB için ~4,8 sn'dir ve artifact boyutuyla birlikte büyür. Sıkıştırma oranı 1,0'dır çünkü yük bilerek rastgele bayttır (`INCOMPRESSIBLE_WORST_CASE`) — rezerv için en kötü hâl, tipik artifact değil.

**Guard enforcement — üçü de gerçek çocuk süreçte, BEYAN değil UYGULAMA:**

| Guard | Mekanizma | Eşik | Sonuç |
|---|---|---|---|
| TIMEOUT | sonlanmayan çocuğa subprocess timeout | 2,0 sn | **ENFORCED** — gözlenen 2.003.117.241 ns, çocuk sonlandırıldı |
| OOM | `RLIMIT_AS` | 192 MiB | **ENFORCED** — `MEMORY_ERROR`, rc=7 |
| DISK | `RLIMIT_FSIZE` | 2 MiB | **ENFORCED** — rc=8, yazma başarısız |

Not: OOM kontrolü yalnız "sınırsız tahsis **tamamlanamaz**" şartını doğrular ve mekanizmayı sınıflandırır. Bu bilinçliydi — çalışma alanında mekanizma `INTERPRETER_ABORT` iken gerçek runner'da `MEMORY_ERROR` çıktı; ortama özgü bir sonuç koda gömülseydi test ya burada ya CI'da yanlış davranırdı.

**V6-XPH-0016 güncel durum:** Kabul/retest kalemlerinden **karşılananlar**: gerçek hosted CPU/RAM/disk kapasitesi (24.12 önceki ölçüm), **gerçek quant throughput**, **timeout/OOM/disk enforcement**, atomik ortak lease'in süreç-yarışı kanıtı (CLD-007), 60–120 dk hedef ve 6 saat hard limitin yapısal zorlanması. **Karşılanmayanlar**: (1) ağ üzerinden artifact upload süresi — `actions/upload-artifact` gerektiriyor, pinlenmiş commit SHA'sı bu oturumdan doğrulanamadığı için adım bilerek eklenmedi, doğrulanmamış SHA pinlenmedi; (2) gerçek hesap kotası/entitlement — repo **public** ve fork değil, dolayısıyla GitHub'ın belgelenmiş politikasına göre standart runner dakikası ücretsizdir, ama bu politika bilgisidir, API ile doğrulanmış kota değildir (billing endpoint'i oturum proxy'si tarafından kapatılmıştır). Bulgu HIGH/blocking **VALIDATING** olarak açık; V6-OPS-002 `CI_PASSED`, DONE değil.

## 24.12.2026 — Ölçülen artifact upload rezervi (XPH-0016 son kalem)
`actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02` (v4) adımı eklendi ve ölçüm yapıldı: CI `51652338452`, job `159663145493`, adım 6 **19:28:34Z → 19:28:36Z = ~2 saniye**, 4 MiB sıkıştırılamaz yük, `compression-level: 0`, `retention-days: 1`.

**SHA doğrulaması:** `git ls-remote https://github.com/actions/upload-artifact refs/tags/v4` → `ea165f8d65b6e75b540449e92b4886f43607fa02`, peeled ref yok, yani v4 lightweight tag ve bu değer doğrudan commit SHA'sı. Yöntem projenin kendi onaylı pinlerine karşı çapraz doğrulandı: aynı komut `actions/checkout` v4 için `11d5960a3267…` ve `actions/setup-python` v5 için `a26af69be951…` döndürdü — ikisi de `ci.yml`'de hâlihazırda pinli değerlerle birebir aynı.

**Ölçümün sınırı açıkça kaydedilir:** GitHub adım damgaları 1 saniye çözünürlüktedir, dolayısıyla 2 sn değeri ±1 sn hassasiyetindedir ve action'ın kendi başlatma süresini içerir. Bu bir alt sınır değil, kaba bir üst gözlemdir.

**Artifact'ı dışarı çıkarmanın toplam maliyeti (4 MiB, en kötü hâl):**

| Aşama | Süre |
|---|---|
| Yazma + `os.sync()` | 4,67 sn |
| gzip (oran 1,0; yük rastgele) | 0,10 sn |
| sha256 digest | 0,004 sn |
| **Yerel hazırlık toplamı** | **4,78 sn** |
| Ağ üzerinden upload | **~2 sn** (±1 sn) |
| **Toplam** | **~6,8 sn** |

Yani 4 MiB'lık bir artifact için soft deadline'ın bırakması gereken pay ~7 saniyedir ve artifact boyutuyla birlikte büyür. `assertSoftDeadlineLeavesUploadReserve`'ün ölçülmemiş rezervle işi kabul etmemesinin gerekçesi budur: pay, yuvarlama hatası mertebesinde değil.

## 24.12.2026 — OPS-003 checkpoint round-trip: gerçek kalıcı depolamadan bayt bütünlüğü
Yeni opt-in job `OPS-003 checkpoint round-trip through persistent storage` (CI `51658106883`, job `159681410055`, SUCCESS; `[ops003-checkpoint-roundtrip]` marker, 10 dk tavan, ubuntu-latest, yalnız stdlib, yeni npm/pip bağımlılığı yok).

**Akış:** 4 × 262.144 baytlık deterministik parça + manifest yazıldı → gerçek artifact deposuna yüklendi → **yerel kopya silindi** (kurtarma yalnız depodan okuyabilsin diye) → geri indirildi → manifeste karşı doğrulandı.

| Ölçüt | Sonuç |
|---|---|
| Doğrulanan parça | 4/4 |
| Doğrulanan bayt | **1.048.576**, bayt bayt aynı |
| Manifest bağlayıcı digest | `1ca891dc8b34a4f6…` — iki yanda birebir |
| Depolanan boyut | 1.049.842 B |
| GitHub'ın kendi digest'i | `sha256:763bf8edd872cae6…` |
| Retention | `expired=false`, `expires_at 2026-12-25T20:06:24Z` (yapılandırılan 1 gün) |

Doğrulama iki bağımsız tanığa dayanır: manifestteki digest ve baytların deterministik olarak yeniden üretilip karşılaştırılması. Kontrolün gerçekten ısırdığı yerelde kanıtlandı — tek bir parçada tek bayt çevrildiğinde `OPS-003 VERIFY FAIL: partition 2 digest changed in storage`, çıkış kodu 1.

**V6-XPH-0015 bilançosu:** OPS-003 maddesi "gerçek yetkili kalıcı depolama/retention, checkpoint kurtarma, baytlar ve özgün bütünlük/retest" istiyordu — beşi de yukarıdaki koşuda gerçek kanıt taşıyor. Kabul metninin dört maddesi (manifest, atomik checksum, idempotent resume, eksik/çift/uyumsuz partition reddi) `shared/interruption-fallback-contract.ts` ile yapısal hale getirildi ve 46 testle kanıtlandı. VAL-001/002 paritesine dokunulmadı.

**V6-XPH-0029 bilançosu:** Bu koşu onun "storage retention" kalemini karşılıyor (yukarıdaki `expires_at`). Karşılanmayan: **taze güvenilir hesap bütçesi ve kotası** — billing endpoint'i oturum proxy'si tarafından kapatıldığı için API ile doğrulanamıyor (`users/.../settings/billing/actions` → 403; `repos/.../actions/permissions` → 403). Repo public ve fork değil, dolayısıyla GitHub'ın belgelenmiş politikasına göre standart runner dakikası ücretsizdir, ancak bu politika bilgisidir, taze hesap kanıtı değildir. Bulgu HIGH/blocking açık kalıyor.

## 25.12.2026 — Hedef hostta ilk gerçek BIST tarama ölçümü (borsapy, kimlik bilgisiz)

Sahip botu kendi makinesinde çalıştırdı ve `POST /api/bist/opportunities` ile gerçek taramayı tetikledi.

- `GET /api/bist/borsapy?view=catalog` → `status: READY`, `listSource: borsapy` (fallback snapshot değil), `referenceDate: 2026-12-25`.
- Evren: `members` 100, `bist30` 30, **`all` 575**. `all` içinde olup `members` dışında kalan **475 sembol**; her `members` üyesi `all` içinde.
- Tarama sonucu: `status: PARTIAL`, `total: 100`, `checked: 100`. `sampledAt 2026-12-25T06:37:56.521Z` → `fetchedAt 2026-12-25T06:39:52.741Z` = **116 saniye**, yani **sembol başına ~1,16 sn**.
- `PARTIAL` beklenen durumdur: `server/bist/opportunities.ts:84` raporu ancak kapanış günü 18:30+03:00 sonrasında taze sayar; tarama saat 09:39'da tetiklendi.

Türetilen sınır (ölçümden, tahminden değil): batch timeout `server/bist/borsapy.ts:74` ile 240 sn. 1,16 sn/sembol hızında tek batch'e en çok ~207 sembol sığar; 575 sembollük tam evren tek parçada **timeout olur** (~667 sn ≈ 11,1 dk gerekir). Tam evren taraması parçalanmak zorundadır.

Kapsama ve sonuç: `periods.daily` için `missing` **0**, yani 100 sembolün tamamında veri geldi; `rows` **13**, çünkü `server/bist/opportunities.ts:54-56` yalnız en az bir sinyal eşleşen hisseyi listeye alır. Boru hattı uçtan uca çalıştı: veri çekildi, doğrulandı, sinyaller eşleşti ve rapor `runtime/firsatlar.sqlite` dosyasına yazıldı. Semboller buraya yazılmaz (ham runtime verisi repoya girmez); yalnız sayımlar kayda geçer.

Not: bu ölçüm BIST veri yolunun hiçbir kimlik bilgisi gerektirmediğini de doğrular — borsapy yalnız `BORSAPY_PYTHON` ister. `data-agent` sağlayıcı yolu ayrıdır ve `SOURCE_NOT_CONFIGURED` olarak kalmıştır.
