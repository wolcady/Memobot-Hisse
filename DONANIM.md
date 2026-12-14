# DONANIM — MemoBot Hisse V6 kaynak ve dağıtım sözleşmesi

Durum: Zorunlu tasarım girdisi (08.12.2026; nihai donanım kullanıcı tarafından teyit edildi 14.12.2026; siparişler verildi). Ölçüm henüz yapılmadı. Kaynak limitleri hedef masaüstüne aittir; eski laptop için geçerli kapasite varsayılmaz. Önceki V6 planındaki tüm ağır işlerin yalnız bulutta çalışması yaklaşımı, aşağıdaki ölçüm kapılı yerel/bulut ayrımıyla güncellenmiştir.

## Hedef makine
- Intel Core i7-14700F, 20 çekirdek / 28 mantıksal iş parçacığı, 5,4 GHz'e kadar, 65 W işlemci temel gücü, 219 W Intel Maximum Turbo Power (gerçek sürdürülebilir tüketim ölçülür). Önceki i5-12400F planı geçersiz.
- Soğutucu: Scythe Mugen 6 Dual Fan Black Edition (SCMG-6000DBE), tek kule, 6 × 6 mm ısı borusu, 2 × 120 mm PWM fan, 154 mm yükseklik, LGA1700. Önceki Thermalright Peerless Assassin 120 Digital White yerine. Kasa 165 mm sınırına göre nominal 11 mm açıklık; montajda RAM/fan/yan panel uyumu kontrol edilir.
- Anakart: Gigabyte B760 Gaming X AX, LGA 1700, DDR5, ATX, Wi-Fi 6E, 2,5 GbE.
- 32 GB (2 × 16 GB) Kingston Fury Beast DDR5 6000 MHz CL40 (KF560C40-16); etkin bellek hızı kurulumda doğrulanır.
- NVIDIA GeForce RTX 3060 Ti, 8 GB GDDR6, CUDA; GPU zorunlu değildir.
- 223,0 GB SSD: Windows 11 Pro ve sistem (temiz kurulum planlanıyor).
- 464,0 GB SATA SSD: iki botun aktif çalışma alanları, sıcak veri, ayrı DuckDB ve diğer veritabanları.
- 1,8 TB HDD: tarihsel veri ve arşiv.
- 931,0 GB USB 3.0 harici disk: soğuk yedek ve taşınabilirlik.
- PSU: MSI MAG A750GL PCIE5, 750 W, 80+ Gold, tam modüler, ATX 3.0.
- Kasa: Antec NX416L White, ATX mid-tower mesh, 2 × 160 mm + 1 × 120 mm ARGB fan.
- Sessiz ve günlük kullanılan ev PC'si; iki bot aynı anda 7/24; Tailscale ile iPhone ve iş laptopu erişimi. Linux şimdilik yok.

## Ortak kaynak bütçesi
| Kaynak | Windows/günlük kullanım | Memobot Kripto | MemoBot Hisse | Rezerv |
|---|---|---|---|---|
| RAM | 5 GB | en çok 12 GB | en çok 12 GB; canlı 4 GB, yerel araştırma 8 GB | 3 GB |
| CPU (28 mantıksal iş parçacığı) | önceki plan 2 | ağır iş en çok 4 işçi | ağır iş en çok 4 işçi | aritmetik olarak 18; canlı botlar, OS ve günlük kullanım da bu kapasiteyi paylaşır; ayrılmış çekirdek garantisi değil |
| GPU | ekran | en çok 3 GB VRAM | en çok 3 GB VRAM | 2 GB, ekran da bu bütçeyi kullanabilir |
| SATA SSD | ortak disk | en çok 200 GB | en çok 150 GB sıcak veri ve kod | yaklaşık 114 GB diğer kullanım/rezerv; gerçek boş alan ölçülür |

RAM/VRAM ölçümü GiB (2^30 byte), disk hem GB (10^9) hem GiB; hedef disk kapasitesi işletim sisteminde gösterilen birimlerle karıştırılmaz. 4+8 toplam bütçedir; süreçler ayrı ölçülür, canlı+araştırma toplamı 12 GiB'yi aşamaz. 4 işçi sınırı yalnız süreç adedi değildir: BLAS/OpenMP, Numba, ML ve Python iç iş parçacıkları da bütçeye dahildir. 4 CPU çekirdeği garanti edilmez; CPU kullanımını mantıksal çekirdek eşdeğeri ve toplam makine yüzdesiyle raporla. GPU bütçesi grafik kullanımına göre daha da daraltılabilir. Yeni işlemci daha fazla paralellik potansiyeli sunar; kullanıcı yeni bir kaynak payı onaylamadığından 4 işçi sınırı ve mevcut RAM/VRAM/disk bütçeleri değişmez. P/E çekirdeği zamanlaması, sıcaklık, gerçek güç ve sessizlik normal kullanımda dikkate alınır; BIOS güç/voltaj değişiklikleri otomatik yapılmaz.

## Çalıştırma politikası
1. Canlı veri → karar → risk → izinli emir/izleme zinciri öncelikli; ağır iş canlı süreci, ortak kuyruk ve SQLite yazma kilitleri üzerinden bloke etmez. BIST öneri modu korunur; ABD hisse PAPER ve opsiyon PAPER yetkileri mevcut onay/safety kurallarına tabidir.
2. Yerel backtest/ML ayrı süreçte, Windows BELOW_NORMAL, en çok 4 işçi; kaynak sınırları ölçülerek açılır. Job Objects veya eşdeğer güvenli süreç ağacı kontrolü, native thread limitleri, iptal ve geri basınç uygulanmadan sınırlar uygulanıyor diye raporlanmaz.
3. Yerel aday: bütçeye sığan ve yaklaşık 30 dakikadan kısa tek backtest, küçük Optuna, GARCH/HMM, LightGBM, küçük GPU modelleri ve FinBERT çıkarımı. Bunlar otomatik olarak etkin değildir. Canlı gecikme/kaynak baskısı varsa küçült, durdur veya buluta yönlendir.
4. GitHub Actions (ücretsiz standart runner, kullanım şartları ve kota geçerli): saatler süren tarama, uzun walk-forward, büyük Monte Carlo, günlük optimizasyon. Maliyet 0 TL; ücretli runner/veri/LLM yok; kapasite yoksa ertelenir. Bulut CI CPU-only, GPU yok. Public repo güvenlik/lisans denetimi ve açık onay olmadan açılmaz; özel işlemler, hesap bilgisi, .env, ham lisanslı veri ve hassas loglar public edilmez.
5. CUDA isteğe bağlı, CPU fallback zorunlu; VRAM ölçümü yoksa GPU işini açma. İki botun GPU kullanımına ortak arbitraj; sınır garanti edilemiyorsa CPU/bulut. Python 3.12, her bot ayrı sanal ortam, pinli bağımlılıklar.
6. Memobot Kripto portu 8787. Hisse mevcut Bekçi varsayılanı 3017, doğrudan server varsayılanı 3000; gerçek port kurulumda doğrulanır. 8787 kullanılmaz. Ayrı repo, runtime/DB, cache, arşiv, yedek ve port; ortak writable DB yok. DuckDB dosyaları ve yazma sahipliği bot bazında ayrılır; araştırma ve canlı süreçler arasında açık veritabanını kontrolsüz paylaşmak yerine tek yazıcı/snapshot veya uygun salt okunur veri aktarımı tasarlanır. Mevcut SQLite işlevleri ve kayıtları migration kabulü olmadan kaldırılmaz. Tailscale mevcut yetkilendirme korunur.
7. Kripto sabit işleri: 01:17 UTC günlük bulut optimizasyonu (04:17 TR), 21:00 TR Telegram (18:00 UTC), 23:58–00:10 TR anlık görüntü (20:58–21:10 UTC). Hisse ağır görevleri bu pencerelere konmaz. UTC kayıt; Türkiye UTC+3; ABD işlem takvimi America/New_York (DST). Süre taşması için iki botun ortak ağır iş kilidi/lease tasarlanacak. Hisse kesin slotu CLD/OPS ölçümleriyle belirlenir; örn. 02:17 UTC yalnız aday, henüz zamanlanmadı.
8. 7/24: Windows uyku kapalı, BIOS/UEFI AC restore, otomatik başlatma/Bekçi, güvenli stop ve restart, veri bütünlüğü, SQLite uyumlu yedek ve geri yükleme provası; günlük kullanımın sessizlik ve güç gereksinimi göz önünde. BIOS/Windows ayarları kullanıcının onayıyla yapılır.
9. Sıcak veri 150 GB üst sınır; HDD'ye sadece kapatılmış/snapshot alınmış arşiv aktarılır, checksum ve geri okuma doğrulanır; açık DB taşınmaz. Harici disk ayrı yedek. SSD boş alan eşiği, WAL büyümesi, staging/rollback alanı dahil ölçülür; kapasite darsa ağır iş bloke edilir. Kullanıcı onayı olmadan kayıt silme yok.
10. Taşınana kadar V5 main/laptop değişmez. V6 ayrı dalda birikir. Main merge, Bekçi güncellemesi, repo public yapma ve üretim aktivasyonu ayrı açık onay ister. Model eğitimi veya ölçüm canlı emir göndermeye yetki vermez.

## Ölçüm ve kabul kapısı
- Kullanıcı kararı (08.12.2026): eski laptop başlangıç ölçümü ve özel iki bot eş zamanlı yük testi zorunlu değildir; V6 geliştirmesini bloke etmez. Hedef masaüstü donanımı planlama temeli olarak kabul edilir, ölçülmüş performans olarak kabul edilmez.
- Yeni yerel bileşenler hedef PC'de etkinleştirilmeden önce kendi kaynak ve gecikme bütçeleri bakımından ölçülür; ağır işler önce izole/gölge modda denenir. Normal 7/24 kullanım sırasında pasif kaynak izleme ve otomatik geri basınç sürer. Ayrı bir eş zamanlı stres testi istenmez; normal kullanımda baskı görülürse küçültme/buluta taşıma uygulanır.
- Süreç ağacı canlı/araştırma ayrımı; RAM working set, private bytes/commit, P95 ve peak, CPU ortalama/P95/peak, worker/thread sayısı, GPU süreç bazlı VRAM (WDDM'de bilinmiyorsa UNKNOWN), SSD kod/veri/cache/staging toplamı ve gerçek boş alan; canlı karar gecikmesi, kuyruk yaşı ve API hata oranı. Örnekleme kısa ömürlü süreçleri kaçırabilir, sistem toplamıyla çapraz kontrol edilir.
- Canlı peak <=4 GiB, araştırma peak <=8 GiB, toplam <=12 GiB; ağır iş <=4 işçi ve native thread bütçesi, GPU <=3 GiB, sıcak disk <=150 GB, OS rezervi korunur. CPU/latency başlangıç referansına göre anlamlı kötüleşme varsa kabul edilmez; kesin latency SLO denetimde belirlenir. Tek kısa örnek veya CI ölçümü hedef donanımı onaylamaz.
- Her yerel bileşen için görev kodu, commit, makine, profil, örneklem, RAM/CPU/VRAM/disk, süre, canlı gecikme, karar ve kanıt kaydedilir. PASS/FAIL/UNKNOWN; eksik ölçüm UNKNOWN ve aktivasyon bloklu. Özel ham raporlar runtime/ altında tutulur; Git'e yalnız temizlenmiş özet.
- Başlangıç aracı: scripts/measure-hisse-resources.ps1 (salt okunur, GitHub'a veri göndermez). Bkz. docs/v6/RESOURCE_BASELINE.md. Bu araç tek başına kısıt uygulamaz; gerçek yük testleri sonraki aşamalarda.

## GPU kapasitesinden etkin yararlanma — 09.12.2026 (V6-ADR-0005 / V6-CHG-0002)
- Her görev ve repo/model değerlendirmesinde CPU, yerel GPU/CUDA ve izinli ücretsiz bulut seçeneklerini iş yüküne göre değerlendir. GPU kullanımından sırf önceki CPU alışkanlığı veya isteğe bağlı olması nedeniyle kaçınma; hesaplama faydası kanıtlanabilen işte GPU adayını mutlaka değerlendir. Veri çekme, I/O, küçük hesap ve güvenlik taraması gibi GPU faydası beklenmeyen işlerde CPU yeterlidir; gerekçeyi kısa kaydet.
- Özellikle uygun paralel Monte Carlo, matris/vektör işlemleri, ML eğitim/çıkarımı, NLP ve batch araştırmada CUDA destekli adayları incele. CPU referansıyla aynı veri, seed, hassasiyet/tolerans ve çıktı sözleşmesi üzerinden süre, throughput, peak VRAM/RAM, CPU, aktarım maliyeti ve canlı gecikme etkisini ölç; doğruluk/parite bozuluyorsa GPU yolunu kabul etme. GPU modeli veya bağımlılığı yeni ise repo onay protokolü geçerlidir.
- GPU için uygunluğu ölçülmüş, önceden sınıflandırılmış ve onaylı yerel işler kaynak sözleşmesi içinde çalışabilir. Ağır GPU adayı da değerlendirilir; mevcut yerel/bulut çalışma sınıfı veya kaynak sınırı dışına çıkması gerekiyorsa ayrı açık onay ve CLD/OPS kabulü gerekir. Ağır cloud işin otomatik yerel fallback'i yoktur. GPU boş kabul edilmez; gerçek kullanılabilir VRAM, ekran/Windows ve diğer bot kullanımı kontrol edilir. Hisse 3 GiB VRAM üst sınırı, diğer bot 3 GiB ve 2 GiB ortak ekran/rezerv, 4 ağır worker/native thread ve diğer bütçeler değişmez. Ortak lease, düşük öncelik, bounded batch, iptal/backpressure; GPU baskısında küçült, uygun CPU yoluna geç veya ertele. CPU fallback zorunlu; ücretsiz GitHub CI CPU-only kalır.
- Donanım revizyonu/gerçek ölçüm UNKNOWN ise aktivasyon yok. GPU kullanımı model, emir, risk, canlı dağıtım veya kaynak limiti onayı sayılmaz. Her görev raporunda GPU uygunluğu (YES/NO/UNKNOWN), tercih edilen çalışma yeri, gerekçe ve ölçüm/kanıt (veya UNKNOWN) belirtilir; faz devir promptuna taşınır.

## 14.12.2026 satın alma teyidi
V6-ADR-0013 / V6-CHG-0001: Kullanıcı tüm diğer kayıtlı parçaların aynı olduğunu ve siparişlerin verildiğini, yalnız soğutucunun değiştiğini teyit etti. Kurulum ve gerçek host ölçümü henüz yok. Intel Default Settings, güncel uygun BIOS, doğru LGA1700 montajı, önden arkaya fan yönü; OPS-001 CPU package power, sıcaklık, throttling ve canlı latency ölçümü. Kaynak limitleri ve aktivasyon kapıları değişmez. Ürün referansları: https://www.scytheus.com/mugen6dbe ; https://antec.com/product/case/nx416L ; https://www.intel.com/content/www/us/en/products/sku/236854/intel-core-i7-processor-14700f-33m-cache-up-to-5-40-ghz/specifications.html .
