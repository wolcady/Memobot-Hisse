# V6 kaynak başlangıç kaydı — 08.12.2026

Durum: BLOCKED / UNKNOWN (gerçek Windows makinesine ölçüm erişimi yok). Hedef masaüstü henüz kurulmadı; eski laptop çalışıyor. CI runner değerleri gerçek PC ölçümü sayılmaz.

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

## Sonraki ölçüm kayıtları
- BASE-LAPTOP-001: mevcut V5, kısa pasif örnek, bekliyor.
- BASE-DESKTOP-001: hedef PC, tek bot canlı, bekliyor.
- BASE-DESKTOP-002: iki bot canlı, bekliyor.
- BASE-DESKTOP-003: onaylı yerel ağır iş + canlı, bekliyor.
- BASE-DESKTOP-004: 24 saat normal kullanım, bekliyor.
Kısa örnek tanısaldır; hedef makine uygunluğu veya P95 SLA kanıtı değildir.
