# V6-NWS-002 — Duygu modeli benchmarkı

Tarih: 22.12.2026  
Kapsam: Sentiment benchmark; uygulamaya model entegrasyonu yok.

## Karar özeti

- Türkçe finans metni için **FinTurkBERT** bu küçük sentetik sette en iyi dil-uyumlu adaydır: macro-F1 0.8737, doğruluk %87.50. Yalnızca benchmark adayıdır; runtime'a model veya bağımlılık eklenmedi.
- İngilizce finans metni için **ProsusAI/FinBERT** bu sette macro-F1 0.9582, doğruluk %95.83 verdi. Ağırlıkları CC BY-NC-SA 4.0 ile lisanslıdır; kullanım kapsamı bu lisansla sınırlıdır.
- **VADER** MIT lisanslı, hızlı bir İngilizce sosyal metin baseline'ıdır. Sentetik İngilizce finans cümlelerinde macro-F1 0.6274; Türkçe cümlelerde 0.1333 verdi. Türkçe finans için aday değildir.
- Mevcut `assessNews` kural tabanı duygu modeli değildir: 24 Türkçe örneğin yalnızca 3'ünde sınıflandırma yaptı (%12.5 kapsam); İngilizce örneklerde hiç sınıflandırma yapmadı. Belirsiz durumlarda abstain etmesi korunur.
- Sonuçlar sadece 48 elle yazılmış sentetik cümle üzerinde inference smoke-testidir. Gerçek KAP/SEC metni, model eğitimi, tarihsel piyasa sonucu, bağımsız test kümesi veya OOS performansı değildir.

## Benchmark seti ve yöntem

`docs/v6/fixtures/NWS-002-SYNTHETIC.json` içinde İngilizce ve Türkçe için ayrı ayrı 24 cümle vardır: 8 olumsuz, 8 nötr, 8 olumlu. İçerik elle oluşturulmuştur; KAP/SEC/şirket bildirimi kopyası yoktur. Etiket yatırımcı açısından beklenen cümle yönüdür. Fixture SHA-256: `f4837e5c47006d76179a9478a22d3ebc9f821ca593bc254242b21fa0acd01172`.

Modeller fine-tune edilmedi. Her biri kendi dilindeki 24 cümleye çalıştırıldı; VADER ayrıca Türkçe dış-alan tanı testi olarak çalıştırıldı. FinBERT/FinTurkBERT üç sınıf softmax argmax ile etiketlendi; VADER için compound eşikleri ±0.05 kullanıldı. `scripts/nws002-rules.mjs` mevcut uygulama kurallarının kapsamını ölçer. `scripts/nws002-benchmark.py` ölçümü sabit model revizyonlarıyla tekrarlar; `trust_remote_code` kullanmaz, model sonuçlarını veya metinleri kalıcı bir kaynağa göndermez.

## Sonuçlar

| Yöntem | Dil | n | Doğruluk | Macro-F1 | Ek ölçüm |
|---|---:|---:|---:|---:|---|
| FinTurkBERT | Türkçe | 24 | 0.8750 | 0.8737 | 24 cümle p50: 531.22 ms; batch 8 |
| FinBERT | İngilizce | 24 | 0.9583 | 0.9582 | 24 cümle p50: 536.40 ms; batch 8 |
| VADER 3.3.2 | İngilizce | 24 | 0.6250 | 0.6274 | Sosyal metin odaklı genel sözlük baseline'ı |
| VADER 3.3.2 | Türkçe | 24 | 0.2500 | 0.1333 | İngilizce dışındaki dil için tanı testi |
| Mevcut olay-fakt kuralı | Türkçe | 24 | 0.1250 | 0.2222 | Kapsam 3/24; kalan 21 abstain |
| Mevcut olay-fakt kuralı | İngilizce | 24 | 0.0000 | 0.0000 | Kapsam 0/24; 24 abstain |

Küçük ve sentetik setteki metrikler adayları ön elemek içindir. Bu sayılar farklı kaynaklarda ve farklı testlerde raporlanan model-card metrikleriyle doğrudan karşılaştırılamaz.

## Sabit model kimlikleri ve lisans

| Model | Model revizyonu | Ağırlık boyutu | Ağırlık SHA-256 | Model kartındaki lisans |
|---|---|---:|---|---|
| ff112/FinTurkBERT | `68f97fbdb0de043e7eb1f9a31b2f52d59eb64b2e` | 442,502,140 bayt | `93e77d86b1b7256fb001c3b95cb4f287c33cb95cd01fe29cb638835d16880ea7` | Apache-2.0 |
| ProsusAI/finbert | `0bc2ac10dda6929bcb1f77ccc43c7ec5c424f031` | 437,965,908 bayt | `e5897858ff819aad7629b96ce521ae5477952d03634ef5dd30ed2d76357a9f00` | CC BY-NC-SA 4.0 |
| VADER | PyPI `vaderSentiment==3.3.2` | Paket 125 kB | Benchmark aracıyla model ağırlığı yok | MIT |

FinTurkBERT kartı Türkçe finans cümleleri için sınıflandırıcı olduğunu ve kendi validation setinde %87.01 doğruluk / 0.8564 macro-F1 raporladığını söylüyor; bizim 24 cümlelik sonuç bu iddiayı bağımsız biçimde doğrulamaz. FinBERT kartı İngilizce finans cümleleri ve üç sınıfı belirtir; ağırlık lisansı ticari kullanımı kısıtlar. Model kartı ayrıca eğitim verisi kaynaklarının ayrı şartları olabileceğini belirtiyor.

## Aday ve alternatif incelemesi

### FinTurkBERT — Türkçe yeni model adayı

1. **Amaç ve katkı:** KAP başlıkları ve kısa Türkçe finans cümlelerinde yatırımcı etkisi yönünü sınıflandırmak.
2. **Mevcut çözüm ve alternatif:** Mevcut olay kuralları dar kapsamlı ve düşük coverage'lı. Bu fixture'da FinTurkBERT VADER'dan belirgin biçimde iyi; VADER Türkçe için uygun değil. `niyazioguz/tr-sentiment-mini` kartı genel Türkçe TF-IDF/LinearSVC modeli olduğunu bildiriyor fakat lisans metaverisi yok ve finans odaklı değil; çalıştırılmadı. `finansai/BIST-Financial-Qwen-7B` kartı Apache-2.0 gösteriyor, ancak ağırlık dosyası 4.28 GB; yerel VRAM bütçesi 3 GiB ve bu runner'da CUDA yok. Ücretsiz bulut inference kotası veya maliyetsiz/izinli hedef doğrulanmadığından çalıştırılmadı.
3. **Pin ve lisans:** Model revizyonu ve ağırlık SHA yukarıdaki tabloda sabit; kart lisansı Apache-2.0. Eğitim korpusunun tüm hakları ve upstream bakım geçmişi ayrıca doğrulanmadı.
4. **Güvenlik ve bakım:** Sabit revizyonla, `trust_remote_code` kapalı biçimde inference edildi. Model ve Transformers/Torch transitif bağımlılıkları için kapsamlı güvenlik/advisory taraması yapılmadı; upstream bakım/SLA UNKNOWN.
5. **Teknik doğruluk:** 24 örnek, macro-F1 0.8737; üç olumlu örnek doğru değil (karışıklık: bir olumsuz, bir nötr). Cümle seviyesinde sınıflandırma; uzun disclosure anlama, olay önemi, neden-sonuç ve fiyat tahmini kanıtlanmadı.
6. **Kaynak ve çalışma yeri:** Ağırlık dosyası 442.5 MB. Benchmark Python 3.12.16, CPU-only Linux ortamında 4 thread ile çalıştı; CUDA false. 24 cümlelik batch p50 531.22 ms. Süreç tepe RSS yaklaşık 828 MiB. Hedef Windows PC ve 3 GiB VRAM içinde gerçek kullanım ölçülmedi; ölçüm UNKNOWN. Ücretli API/kredi yok.
7. **Diğer bot/faz etkisi:** Runtime, diğer bot, ortak GPU lease veya schedule değişmedi. NWS-003'te event study'ye bağlamak için önce model entegrasyonu ve zaman/PIT testi gerekecek.
8. **Entegrasyon ve geri alma:** Hiçbir bağımlılık `package.json` veya çalışma servisine eklenmedi. Entegrasyon için repo/model onayı, Windows ve hedef PC kaynak ölçümü, model artifact güvenliği ve fail-closed/rollback testleri gerekir. Geri alma yolu mevcut kural tabanında kalmaktır.

Ağırlıklı toplam puan verilmedi: güvenlik/advisory kapsamı, Windows uyumu, gerçek hedef PC kaynak ölçümü ve bağımsız daha geniş test kümesi UNKNOWN. Bu benchmark entegrasyon onayı değildir.

### Diğer plan adayları

- **V6-R32 FinBERT:** İngilizce finans cümlelerinde benchmark edildi; model ağırlığı lisansı sınırlayıcı. Yalnız İngilizce araştırma adayı.
- **V6-R33 Transformers:** Yalnız geçici benchmark ortamında `4.57.3` olarak kullanıldı; uygulama bağımlılığı veya entegrasyon onayı yok.
- **V6-R34 VADER:** `3.3.2`, MIT; İngilizce baseline/benchmark aracı olarak yeterli, ana finans duygu modeli olarak yetersiz.
- **V6-R35 feedparser:** Kaynak ingest aracı; NWS-002'nin sınıflandırma sorusunu çözmüyor. NWS-001 kaynak incelemesinde kalır.
- **V6-R52 OpenBB:** UDA-005 kapsamında daha önce REJECT; NWS-002 sentiment benchmarkına dahil değil.

## Çalıştırma ve kaynak notu

Benchmark araçları yalnız geçici `/tmp` ortamına kuruldu: `torch==2.9.1+cpu`, `transformers==4.57.3`, `safetensors==0.7.0`, `vaderSentiment==3.3.2`; inference için sabit Hugging Face model revision'ları indirildi. Bunlar MemoBot runtime bağımlılığı değildir. Benchmark runner'ın kaynak etkisi CPU / küçük batch; GPU bu araştırma runner'ında yoktu. Kullanıcının hedef PC'sinde aktivasyon veya ölçüm yapılmadı. Main/V5, Paper Only, sıfır ücret ve mevcut donanım limitleri değişmedi.

## Kaynaklar

- FinTurkBERT model kartı: https://huggingface.co/ff112/FinTurkBERT
- ProsusAI FinBERT model kartı ve ağırlık lisansı: https://huggingface.co/ProsusAI/finbert
- VADER repository / MIT: https://github.com/cjhutto/vaderSentiment
- VADER makalesi: Hutto & Gilbert (2014), https://eegilbert.org/papers/icwsm14.vader.hutto.pdf
