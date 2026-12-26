# AUD-001 — R57: @axe-core/playwright (devDependency, CI-only)

## 1. Amac / katki
XPH-0030/XPH-0031 (CROSS_PHASE_REGISTER, OPEN/HIGH/blocking, V6-REL-002) WCAG 2.2 A/AA
icin otomatiklestirilebilir kapsami genisletir: her rotada/temada axe-core kurallariyla
gercek DOM taramasi (kontrast, isimlendirme, ARIA kullanimi, form etiketleri, vb.).
Mevcut `ariaSnapshot` ornegi (V6-R43/XPH-0031) yalniz 4 rotada etkilesimli-isim
kontrolu yapiyor; axe-core cok daha genis bir otomatik WCAG kural kumesini (~90 kural)
tum 32 rotada calistirir. Manuel ekran okuyucu/klavye/odak degerlendirmesinin yerini
TUTMAZ — yalniz otomatik kismi genisletir.

## 2. Mevcut cozum / alternatifler
- Mevcut: ozel regex tabanli `ariaSnapshot` parser'i (dar kapsam, elle yazilmis).
- ALT-1: `axe-core` dogrudan (alt paket) — ayni motor ama Playwright entegrasyon
  yardimcisi (`page.evaluate` + script enjeksiyonu) elle yazilmali; `@axe-core/playwright`
  bunu resmi (Deque) olarak saglar.
- ALT-2: `axe-playwright` (3. parti sarmalayici) — degerlendirilmedi, resmi degil.
- Secim: `@axe-core/playwright`, Deque'in resmi Playwright entegrasyonu.

## 3. Versiyon / pin / lisans
- Guncel: `@axe-core/playwright@4.14.1`, tek bagimliligi `axe-core@~4.14.1` (ayni paket,
  Deque). Lisans: MPL-2.0 (ikisi de). Tam pin ile kurulacak (`--save-exact`).

## 4. Guvenlik / bakim
- Snyk: bilinen güvenlik açığı yok (0 C/H/M/L), saglik skoru 85/100, "Healthy" bakim,
  haftalik ~605K indirme. CVE taramasinda `@axe-core/playwright` veya `axe-core` icin
  acik bir CVE bulunamadi (bulunan CVE'ler ilgisiz paketlere ait: `@playwright/mcp`
  CVE-2025-9611, `playwright` CVE-2025-59288 — ikisi de bu paketi etkilemiyor).

## 5. Matematiksel/teknik dogruluk
N/A (kural motoru, hesaplama degil) — V6-R43'teki gibi skorlama formulune girmiyor.

## 6. CPU/RAM/GPU/disk
Paket kucuk (~49KB unpacked + axe-core ~500KB-1MB tipik). Calisma zamani maliyeti:
sayfa basina bir `page.evaluate` taramasi (CI'da saniyeler mertebesinde, mevcut
Playwright tarayici orneginin uzerine biner, ek tarayici/surec yok).

## 7. Yerel/bulut/Windows uyumlulugu
Saf JS, platform bagimsiz; CI (ubuntu-latest, mevcut `r43-playwright-e2e` job'u) icinde
calisacak, bu sandbox'ta kurulmaz (npm paketi kucuk oldugu icin `npm install` calisir,
ama fiili tarama Chromium gerektirir — V6-R43'teki ayni ag kisitlamasi gecerli, CDN'den
tarayici indirme burada yok zaten calismiyor, degisiklik yok). Windows host (port 3017)
ile hicbir etkilesimi yok — yalniz CI'daki statik build'e karsi.

## 8. Entegrasyon riski / geri alma
Risk: sifira yakin. Sadece `tests/e2e/*.test.ts` icinde devDependency olarak kullanilir,
mevcut r43-playwright-e2e CI job'una (zaten izole, prod'a dokunmuyor) yeni bir adim
eklenir. Geri alma: bagimliligi ve yeni test dosyasini/adimini kaldirmak yeterli.

## Skor / Karar
"Matematiksel/teknik dogruluk" N/A oldugundan 100 puanlik formul tam uygulanmiyor
(V6-R43 emsaliyle ayni). Guvenlik/bakim/lisans/risk tüm basliklarda temiz.
Karar: APPROVAL_PENDING.
