# V6 — Bulut backtest dayanıklılığı ve CPU/GPU koordinasyonu
09.12.2026 | V6-ADR-0006 / V6-CHG-0003 | Bağlayıcı plan açıklaması; uygulama PLANNED. V1.1 kimlikleri korunur.

## Runner kapasitesi ve süre bütçesi
- Standart GitHub-hosted x64 Linux runner referansı 09.12.2026: public 4 vCPU/16 GB RAM, private 2 vCPU/8 GB RAM, her ikisi 14 GB SSD; CPU-only. Gerçek kullanılabilir CPU/RAM/disk ve image overhead her job başlangıcında ölçülür. Ücretsiz kota/entitlement değişebilir; public geçiş ayrı SEC onayı. Kaynaklar: https://docs.github.com/en/actions/reference/limits ve https://docs.github.com/en/actions/reference/runners/github-hosted-runners .
- Hosted job en çok 6 saat; limite ulaşınca sonlandırılır ve başarısız olur. Yeni job yeni ortamdır; yerel disk kalıcı varsayılmaz. 6 saat hedef değil dış hard limit. V1.1 60–120 dk job timeout hedefi, tek ağır araştırma işi, sabit trial/seed ve ayrı CI concurrency korunur. Süre tahmini init/data/compute/checkpoint/upload dahil; güvenli soft deadline ve artifact yükleme payı ölçümle belirlenir. Uzun iş parçalarını küçült.
- CLD-005: sınırlı örnekle throughput, CPU, RAM, disk, süre ölç; belirsizlik payı, batch/worker/native thread, streaming/Parquet partition, artımlı veri ve yalnız gerekli kolonlar. Bütçe yetersizse parçala veya ertele; ücretli runner, otomatik ağır yerel fallback, kota aşma, yapay keepalive yok.

## Checkpoint ve bilimsel bütünlük
- CLD-004/006: engine, experiment/run ID, dataset/feed/as-of/hash, kod SHA, config hash, maliyet modeli, seed, partition ID/sınırları, expected part count/manifest, schema/model sürümü. Aynı deney sabit veri/parametre; tekrar idempotent, eksik/çift/hash uyumsuz parça reddedilir.
- Bağımsız parametre trial'ları, Monte Carlo path batch'leri ve gerçekten bağımsız fold'lar ayrı parça olabilir. Zaman bağımlı replay için nakit, pozisyon/lot, açık emir, stop/TP/trailing, indikatör/feature state/warmup, risk/ledger, RNG state, veri imleci taşınır. Warmup ikinci kez sayılmaz; fold/train/OOS sınırları korunur; gelecek veri veya sermaye reset yok.
- Tamamlanan parçayı atomik yaz, checksum ve manifest doğrula, izinli kalıcı artifact/özel saklamaya zamanında yükle. Cache tek doğruluk kaynağı değil; timeout anındaki finally/upload'a güvenme. Kesintide son doğrulanmış checkpoint'ten yeni job; eksik/expired/corrupt checkpoint varsa güvenli tekrar veya BLOCKED. Kota/izin yoksa ertele; özel işlem/hesap/ham lisanslı veri public log veya artifact'a girmez.
- VAL-001/002: tek-parça CPU referansıyla bölünmüş+resume işlem sırası, nakit, pozisyon, fill, equity, PnL, risk ve istatistik tolerans dahilinde aynı. Kesinti, tekrar, eksik/çift parça, hash bozulması, timeout, OOM/disk dolu, restart testleri. Sharpe/PF/MDD parça ortalaması değil; doğrulanmış birleşik seri ve uygun istatistikten hesaplanır. Tüm parçalar ve parite geçmeden final performans/model aday onayı yok. Partial/failed açık etiket.

## GPU ve çalışma yeri
V6-ADR-0005 geçerli. CLD-005 CPU/yerel CUDA/ücretsiz cloud seçimi; Hisse 3 GiB VRAM, 4 ağır worker/native thread, 4+8 GiB RAM, 150 GB SSD ve CPU fallback korunur. GPU boş varsayılmaz. CuPy, Numba-CUDA, PyTorch CUDA, XGBoost GPU, LightGBM GPU/CUDA, ONNX Runtime GPU araştırma adaylarıdır; repo onayı/pin/lisans/güvenlik/Windows Python 3.12 uyumu olmadan entegrasyon yok. CPU parite, peak VRAM/RAM, aktarım overhead, süre, canlı p95 ölçülür. Ağır yerel GPU sınıfı veya dinamik 3 GiB üstü VRAM ödünç alma yalnız OPS-002 fizibilite adayı; iki bot lease/rezerv/geri alma, iptal, gerçek ölçüm ve ayrı açık kullanıcı onayı olmadan uygulanmaz. Ağır cloud işin otomatik yerel fallback'i yok. Windows 11 Pro korunur.

## Görev bazlı kabul
| Görev | Ek kabul/inceleme |
|---|---|
| V6-CLD-001 | Üç motor bağımsız artımlı bounded workflow; CI önceliği. |
| V6-CLD-004 | Manifest, partition/checkpoint, idempotent resume. |
| V6-CLD-005 | Gerçek kapasite, süre/soft deadline, GPU seçimi, lease. |
| V6-CLD-006 | Kalıcı izinli checksum checkpoint/artifact, eksik sonuç vetosu. |
| V6-CLD-007 | 6 saat hard limit, ücretsiz kota/retention, güvenli erteleme. |
| V6-VAL-001 / V6-VAL-002 | Resume ve tek-parça parite; fold/PIT/OOS sızıntı testleri. |
| V6-LRN-003 / V6-LRN-004 | Bounded Optuna, yeniden başlatılabilir study; incomplete deney champion kıyasına girmez. |
| V6-UIX-004 / V6-REP-002 | Gerçek parça sayıları, checkpoint yaşı, kalan süre tahmin etiketi, runner profili, retry, incomplete/failed. |
| V6-OPS-001 / V6-OPS-002 / V6-OPS-003 | CPU/GPU/RAM/SSD/latency ölçümü, ortak lease, bounded queue, kesinti güvenliği; dinamik VRAM ayrı onay. |
| V6-REL-002 | Kesinti/resume/parite/incomplete veto regresyonu. |

Her ilgili fazda bu dosya ve incoming XPH okunur; gerçek test kanıtı olmadan DONE yok. SEC-001 scanner kanıtı eksikse önce SEC-001 çözülür. Donanım revizyonu PENDING_CONFIRMATION/XPH-0001 aktivasyon engeli korunur; laptop ve özel çift bot stres testi WAIVED. 24 faz, 146 görev, 56 başlangıç repo adayı, 100 deney değişmez. Main ve çalışan V5 korunur.
