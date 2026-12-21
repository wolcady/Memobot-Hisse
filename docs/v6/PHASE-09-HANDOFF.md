# PHASE-09-HANDOFF — BQT başlangıcı

FAC 6/6 tamamlandı. Bkz. PHASE-09-CLOSE.md. FAC-006 accepted code SHA bb6f1ca893cfdac206dd5164b67e90eaf71787ab; task CI 50751019382 SUCCESS; acceptance-record HEAD 8cd6b7fbcf9649660bbf5ca54ac76a82a98911b0; closure CI 50751359151 SUCCESS. BQT başlamadan önce güncel GitHub HEAD ve bu kapanış CI durumunu doğrula.

## Yeni sohbet başlangıç promptu

MemoBot Hisse V6 Quant Master Plan V1.1 — FAZ 10 BQT (BIST bağımsız Quant motoru).

Repo: wolcady/Memobot-Hisse | Branch: v6-foundation | Main/V5 korunacak.
Genel: 61/146 görev (%41,78); 10/24 faz (%41,67). FAC 6/6 DONE. Son FAC-006 teknik kabul kodu bb6f1ca893cfdac206dd5164b67e90eaf71787ab, CI 50751019382 SUCCESS. Kapanış commit ve CI: 8cd6b7fbcf9649660bbf5ca54ac76a82a98911b0 / 50751359151 SUCCESS. Önce güncel branch HEAD/CI doğrula; başarısız veya çalışan CI varsa yeni işe/commit'e geçme.

Önce AGENTS.md, DONANIM.md, MASTER_PLAN.md, PLAN_SCOPE.json, CHECKPOINT.json, PHASE-09-CLOSE.md, PHASE-09-HANDOFF.md, PHASE-10-START.md (varsa), NOTION_TRACKING_PROTOCOL.md ve ilgili görev/risk/karar/repo/cross-phase sicilleri ile Notion mevcut BQT kaydını oku. İlgili BDA/UDA/VAL/FAC devir belgelerini yalnız BQT kapsamının gerektirdiği kadar oku. BQT repo adayları: R08, R09, R14, R20, R24, R25, R51; kullanım öncesi aday/alternatif, sürüm/lisans/güvenlik, veri ve bakım/performans kanıtını değerlendir; onaysız bağımlılık ekleme. Mevcut VAL-001 ve FAC testlerini tekrar etme.

Master Plan BQT kapsamını koru, üç motoru karıştırma:
- BQT-001 BIST100/BIST30 ve uygun geniş evren; TL/USD endeks yönü, göreli güç, sektör breadth/volume, enflasyon ve FX etkisi.
- BQT-002 mevcut temel/teknik skorlar baseline; value, quality, momentum, earnings revision (veri varsa), likidite ve rejim.
- BQT-003 eşit ağırlık, IC-weighted, Ridge/ElasticNet, LightGBM karşılaştırması; sektör/likidite nötr aday sıralaması.
- BQT-004 cross-sectional momentum, mean reversion, breakout, earnings drift; uygulanabilir short verisi yoksa long-only.
- BQT-005 beklenen getiri/horizon, belirsizlik, stop/TP, geçerlilik, gecikme ve maliyet; otomatik emir yok.
- BQT-006 ileri izleme, reddedilen sinyallerin karşı-olgusal sonucu ve BIST model portföyü/öğrenme kayıtlarının ayrımı.
Tek bir gerekli görev ve tek gerekli CI ile ilerle. Paper Only, 0 TL; Main/V5, runtime, mevcut AlphaTrend/SuperTrend/EMA/SMC ve diğer stratejiler korunacak; emir gönderimi yok. BIST ayrı motor; ABD hisse ve ABD opsiyon motorları ayrı. Haftalık kullanım disiplinini koru; Instant yeterliyse tekrar kontrol/özet işi açma, kalan karmaşık işte Luna Medium kullan.

## Kanıt sınırı

FAC kaynakları deterministik/sentetik teknik referanstır; gerçek veri, source rights, tahmin becerisi, rejim faydası veya kârlılık kanıtı değildir. V6-XPH-0008 IN_PROGRESS hedef LRN-004: gerçek veri ve bilimsel model doğrulaması, eksiksiz deneme ailesi/multiple-testing ve bir kez kullanılan kilitli OOS zorunlu. Bu kapıyı atlama veya sentetik sonuçları gerçek doğrulama diye sunma. XPH-0001 aktivasyon engeli ve OPS/REL kapıları değişmedi. Her görevde GitHub ve Notion görev/faz/dashboard kayıtlarını senkronla; başarısız sync'i sicile geçir.
