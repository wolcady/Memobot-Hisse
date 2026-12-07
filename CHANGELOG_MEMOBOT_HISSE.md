# MemoBot Hisse değişiklik günlüğü

## 3 Aralık 2026

- BIST Marj Bilgileri sabah ZIP dosyası bağlandı. Resmî baz fiyat, alt ve üst limit, fiyat uzaklığı ve temas bilgisi tarama ve hisse sayfasında.

Proje kökü D:/MemoBot Hisse/MemoBot-Hisse-v1.

| Alan | Dosyalar | Değişiklik |
|---|---|---|
| Araştırma | server/research/runtime.ts, storage.ts, technical.ts, model.ts, tracking.ts, study.ts, experiments.ts, postscript.ts, audit.ts | Veri arşivi, teknik göstergeler, tahmin, takip, kaynak ve deneyler |
| Grafik ve dışa aktarım | server/research/chart.ts, picture.ts, render.py, http.ts, Borsapy-Kur.cmd | PNG, XLSX, ayarlar ve yetkili yerel uç nokta |
| İzleme ve bildirim | server/monitor/delivery.ts, runtime.ts, telegram.ts, store.ts, screen.ts, ledger.ts, borsapy.ts, shared/monitor.ts, shared/research.ts | Ayrı teslim döngüsü, kalıcı kimlikler, önbellek ve endeksler |
| Günlük kaynak ve ekler | server/analysis/runtime.ts, server/analysis/market.ts, server/report/runtime.ts, server/report/content.ts, server/bist/borsapy.ts, server/bist/borsapy_reader.py | Artımlı günlük veri, S19 ve kapanış raporu |
| Portföy | shared/portfolio.ts, server/portfolio/runtime.ts, server/portfolio/analytics.ts, src/pages/Portfolio.tsx | Grup dağılımı ve ilk karar kaynağı |
| Arayüz ve başlangıç | src/pages/Research.tsx, src/pages/research.css, src/pages/StockDetail.tsx, src/pages/Overview.tsx, src/pages/Settings.tsx, src/components/Shell.tsx, src/main.tsx, server/main.ts, vite.config.ts | Araştırma ekranları, bağlantılar ve servis |
| Doğrulama | server/bist/research.test.ts, server/bist/monitor.test.ts | Kuyruk, görsel, takip, model, yeniden başlatma ve Excel örnekleri |
