# PHASE-10-HANDOFF — UQT

BQT 6/6 technical DONE, 67/146 (45.89%), 11/24 phases (45.83%). See PHASE-10-CLOSE.md. Last accepted implementation 23f4d060b9b2a1ed4937ae35f8f2822b573e00fc; CI 50878314928, job 157042979789 SUCCESS. Acceptance/phase closure record CI must be checked after push; do not assume its own SHA/run in advance. UQT-001 PLANNED until closure verified. Main/V5 protected.

## Yeni sohbet başlangıç promptu

MemoBot Hisse V6 Quant Master Plan V1.1 — FAZ 11 UQT (ABD hisse bağımsız Quant motoru). Repo wolcady/Memobot-Hisse, branch v6-foundation, kullanıcı Mehmet nihai karar mercii, Paper Only, 0 TL, Main/V5 dokunulmaz. GitHub gerçek HEAD/Main/son closure CI/job/steps doğrulanmadan geliştirmeye başlama. AGENTS.md, DONANIM.md, RESOURCE_BASELINE.md, MASTER_PLAN.md, PLAN_SCOPE.json, CHECKPOINT.json, PHASE-10-CLOSE.md, PHASE-10-HANDOFF.md, PHASE-09-CLOSE/HANDOFF, UDA/VAL/FAC ilgili belgeleri, REPO_REGISTER.json, REPO-INTEGRATION-TRACKING.md, NOTION_TRACKING_PROTOCOL.md, risk/karar/CI/cross-phase/borç/erteleme/deney sicillerini ve Notion mevcut faz/görev kayıtlarını oku. Aynı iş/benchmark gereksiz tekrar yok.

UQT görev sırası:
1. UQT-001: NYSE/Nasdaq/ETF evreni, breadth, SPY/QQQ/IWM, sektör rotasyonu, VIX ve makro rejim; veri yoksa UNKNOWN; feed-aware PIT.
2. UQT-002: Qlib faktör araştırması, SEC PIT value/quality/profitability, momentum/reversal/earnings drift; V5 baseline.
3. UQT-003: Ridge/ElasticNet, LightGBM/XGBoost/basit ensemble; horizon, likidite, IC/turnover/maliyet; güvenlik ve önceki scoped kararlar.
4. UQT-004: StatArb Engle-Granger/Johansen, Kalman/OLS hedge, PCA residual; short/borrow/iki bacak riskinde araştırma only.
5. UQT-005: Portföy adayları stop/TP, MFE/MAE, limit/slippage; hisse ve opsiyon kararları bağımsız.
6. UQT-006: ABD hisse PAPER/sanal arşiv, rejected/no-trigger/late/missing ve ileri izleme ayrı; XPH-0009. Gerçek emir veya broker entegrasyonu otomatik değil.

BQT'nin BQT-001/002 faktör ve piyasa modelini olduğu gibi ABD'ye kopyalama, ortak FAC/VAL altyapısını feed-aware PIT uyarlayarak yeniden kullan. BQT-003 native ranking ile R16 matematiksel oracle kanıtı mevcut; LightGBM R20 güvenlik CVE-2026-92786 nedeniyle scoped REJECT, verified patched release olmadan install yok; Qlib R08 INTEGRATE_LATER seçili faktörler, 0.9.7 Linux kanıtını tekrar etme. DuckDB geçmiş 100k/1m tekrar yok. VectorBT VAL-001 oracle ve BQT scoped REJECT, sklearn scoped REJECT native retained; R14 statsmodels conditional later formal UQT-004 gereksinimi varsa independent compare; R03 conditional calendar oracle UQT-001 XNYS/XNAS kanıtı bağımsız. R24/R25/R51 ve diğer scoped retler korunur, R21 XGBoost ve UQT Master Plan adayları ilgili görevde değerlendir. Pin/hash, security/license, Windows/Python3.12, CPU/GPU/RAM/disk/süre, bakım ve measured benefit; izole install ve production ayrı açık kullanıcı onayı. Önceki kabul edilmiş benchmark kanıtlarını yeniden kullan.
BQT-006 96 sentetik decision IDs, 64 closed/8 no entry/24 unknown, immutable hash journals, separate BIST virtual model/rule books and no auto learning; ABD feed/sim/PAPER/broker fill ayrı, BIST öğrenme namespace karıştırma. XPH-0007 BQT target CLOSED; PRB-006 XPH-0035 mandatory downstream retest OPEN; XPH-0009 UQT-006 incoming OPEN; XPH-0008 LRN-004 actual-data scientific validation, full trial family, multiple testing and single-use locked OOS açık; XPH-0001 OPS/REL actual host gates açık. Gerçek feed/source rights, completeness and operational measurements not assumed. Local activation only after real host measurement; existing worker/VRAM budgets and other bots unchanged. CPU/GPU suitability and cloud durability gates maintained.

Çalışma modeli: Instant varsayılan ve aktif yürütücü; yalnız gerçekten karmaşık işte Luna Medium, model geçişini Mehmet yapar. Sol Medium/Astra isteme. Kullanıcı devam dediğinde sıradaki somut işi gerçekleştir, aynı plan/özet tekrarı yok. Görevler sırayla; tek normal fast-forward commit/CI, aktif CI sırasında push yok, acceptance ve closure CI gerçek job/steps kanıtıyla doğrula. Her görevde GitHub/Notion mutabakatı, merkezi repo/risks/decisions/checkpoint/cross-phase/CI kayıtları, sonuç ve ilerleme. UQT 0/6 PLANNED; ilk UQT-001.


## Closure record correction

Closure record CI 50879058506/job 157045582367 FAILURE at governance: related cross-phase target must share original root source task (V6-AUD-005). Corrected XPH-0035 source to V6-AUD-005, keeping BQT-006 technical evidence and PRB-006 mandatory retest. Implementation acceptance CI 50878314928 remains SUCCESS; no code/validator change. Corrective closure CI pending.
