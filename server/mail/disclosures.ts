import { simpleParser } from 'mailparser'
import type { BrokerDisclosure, NewsImpact } from '../../shared/disclosure.ts'
import { iso } from '../bist/calendar.ts'
import { cleanText, fold, gmailSenderAuthenticated } from '../bulletins/extract.ts'

export const brokerSender = 'borsadirekt@osmanlimenkul.com.tr'

function result(impact: NewsImpact, category: string, reason: string, important = false) {
  return { impact, category, reason, important }
}

export function disclosureImpact(body: string) {
  const text = fold(body).replace(/\s+/g, ' ')
  const revision = /DUZELTME MI\s*\?\s*EVET/.test(text)
  if (/\b(?:BILDIRIM|ACIKLAMA)\b.{0,50}\b(?:IPTAL EDILMISTIR|IPTAL EDILDI|GERI CEKILMISTIR)\b/.test(text)) {
    return result('BELİRSİZ', 'Düzeltme ve iptal', 'Bir açıklama geri çekilmiş. Son geçerli bildirimle birlikte değerlendirilmesi gerekir.', true)
  }
  if (/\bISLEM SIRASI\b.{0,65}\b(?:YENIDEN ISLEME ACILMISTIR|YENIDEN ACILMISTIR|YENIDEN ACILDI)\b/.test(text)) {
    return { ...result('NÖTR', 'İşlem tedbiri', 'İşlem sırasının yeniden açıldığı bildirildi.', true), tradingStatus: 'RESUMED' as const }
  }
  if (/\bISLEM SIRASI\b.{0,65}\b(?:DURDURULMUSTUR|DURDURULDU)\b/.test(text) &&
      !/DURDURULMASINA GEREK OLMADIG|DUZELTME MI\s*\?\s*EVET/.test(text)) {
    return { ...result('NÖTR', 'İşlem tedbiri', 'İşlem sırasının durdurulduğu bildirildi.', true), tradingStatus: 'HALTED' as const }
  }
  if (/DEVRE KESICI/.test(text)) return result('NÖTR', 'İşlem tedbiri', 'Devre kesici kısa süreli bir işlem tedbiri. Şirketin temel görünümüne ilişkin yeni kanıt yok.', true)
  if (/\b(?:ISLEM SIRASI|FAALIYETLERI?)\b.{0,75}\b(?:DURDURULMUSTUR|DURDURULDU|DURDURULMASINA)\b/.test(text)
    && !/DURDURULMASINA GEREK OLMADIG/.test(text)) {
    return result('OLUMSUZ', 'İşlem veya faaliyet durması', 'İşlem sırası veya faaliyet durması bildiriliyor. Likidite ve faaliyet riski artabilir.', true)
  }
  if (/GOZALTI PAZARI|KONKORDATO (?:TALEBI|BASVURUSU|MUHLETI)|IFLASINA KARAR|TEMERRUDE DUS|OLUMSUZ DENETCI GORUSU|GORUS VERMEKTEN KACIN/.test(text)) {
    return result('OLUMSUZ', 'Finansal veya düzenleyici risk', 'Bildirimde ödeme, süreklilik, bağımsız denetim veya pazar statüsüne ilişkin risk bildiriliyor.', true)
  }
  if (/TAHVIL|BONO|FINANSMAN BONOSU|BORCLANMA ARACI|PAY DISINDA SERMAYE PIYASASI ARACI/.test(text)
    && !/ODEME YAPILAMADI|ODEME GERCEKLESMEDI/.test(text)) {
    return result('NÖTR', 'Borçlanma bildirimi', 'Borçlanma, izin, ihraç veya planlı ödeme bildirimi. Maliyet ve vade etkisi karşılaştırılmadan yön çıkarılamıyor.')
  }
  if (/PAYLARIN GERI ALINMASI|PAY GERI ALIM|GERI ALIM ISLEMI/.test(text)) {
    if (/GERI ALINAN PAYLARIN SATISI|GERI ALINAN PAYLAR.{0,70}SATIS|GERI ALIM PROGRAM.{0,70}IPTAL/.test(text))
      return result('KARMA', 'Geri alınan paylar', 'Geri alınan payların satışı veya program değişikliği bildiriliyor. Miktar ve koşullar izlenmeli.', true)
    if (/GUNLUK PAY GERI ALIM ISLEMLERI|GERI ALIM ISLEMI GERCEKLESTIRIL|PAY GERI ALIMI YAPILMISTIR/.test(text))
      return result('OLUMLU', 'Gerçekleşen pay geri alımı', 'Gerçekleşen geri alım paya talep desteği sağlayabilir. Tek başına şirket kârlılığı hakkında bilgi vermez.')
    return result('NÖTR', 'Pay geri alımı planı', 'Geri alım programı bildiriliyor. Fiili işlem ve büyüklük ayrıca takip edilmeli.')
  }
  if (/OZEL DURUM ACIKLAMASI.{0,60}GENEL|FINANSAL RAPOR|FINANSAL TABLO|DONEM NET KAR|DONEM NET ZARAR/.test(text)) {
    const profitUp = /(?:NET KAR|NET KARLILIK).{0,70}(?:ARTTI|ARTIS GOSTERDI|YUKSELDI)|ZARARDAN KARA/.test(text)
    const profitDown = /(?:NET KAR|NET KARLILIK|HASILAT).{0,70}(?:AZALDI|DUSTU|GERILEDI)|KARDAN ZARARA|NET ZARAR.{0,45}(?:ARTTI|YUKSELDI)/.test(text)
    if (profitUp && profitDown) return result('KARMA', 'Mali tablo', 'E-postada olumlu ve olumsuz mali değişimler birlikte yer alıyor.', true)
    if (profitUp) return result('OLUMLU', 'Mali tablo', 'Metin net kâr artışı veya zarardan kâra geçiş bildiriyor.', true)
    if (profitDown) return result('OLUMSUZ', 'Mali tablo', 'Metin kâr/hasılat düşüşü veya zarar artışı bildiriyor.', true)
    if (/FINANSAL RAPOR|FINANSAL TABLO/.test(text))
      return result('BELİRSİZ', 'Mali tablo', 'Mali sonuç yayımlandı. Karşılaştırılabilir dönem ve kalemler olmadan yön belirlenemiyor.', true)
  }
  if (/SOZLESME|IS ILISKISI|IHALE|SIPARIS/.test(text)) {
    if (/IMZALANMADI|KESINLESMEDI|SONUCLANMADI|GORUSMELER DEVAM|TEKLIF VERILDI|IHALEYE KATIL/.test(text))
      return result('BELİRSİZ', 'Sözleşme ve ihale', 'Süreç veya teklif duyurusu. Kesinleşmiş gelir etkisi görülmüyor.')
    if (/(?:SOZLESME|IHALE|SIPARIS).{0,115}(?:FESHEDILDI|FESHI|IPTAL EDILDI|IPTALINE|KAYBEDILDI)/.test(text))
      return result('OLUMSUZ', 'Sözleşme veya ihale kaybı', 'Fesih, iptal veya kayıp bildiriliyor. İlgili işin gelecekteki katkısı düşebilir.', true)
    if (/SOZLESME.{0,130}(?:IMZALANDI|IMZALANMISTIR|IMZALANMIS OLUP)|SIPARIS.{0,50}(?:ALINDI|ALINMISTIR)|IHALE.{0,75}(?:KAZANILDI|UHDEMIZDE KALDI)/.test(text))
      return result('OLUMLU', 'Kesinleşmiş iş ilişkisi', 'İmzalanan sözleşme, alınan sipariş veya kazanılan ihale bildiriliyor. Maliyet ve kâr marjı ayrıca incelenmeli.', true)
  }
  if (/BEDELLI SERMAYE ARTIRIMI|RUCHAN HAKKI/.test(text) && !/BEDELSIZ SERMAYE ARTIRIMI/.test(text))
    return result('KARMA', 'Bedelli sermaye artırımı', 'Finansman sağlanırken katılmayan ortaklar için pay seyrelmesi doğabilir.', true)
  if (/TEMETTU|KAR PAYI DAGITIMI/.test(text)) {
    if (/KAR PAYI.{0,85}(?:DAGITILMAMASINA|DAGITILMAYACAK|DAGITILMAMASI)|TEMETTU.{0,30}IPTAL/.test(text))
      return result('OLUMSUZ', 'Kâr dağıtımı', 'Dağıtım yapılmaması veya iptal bildiriliyor. Etki önceki beklentiye bağlıdır.', true)
    return result('KARMA', 'Kâr dağıtımı', 'Dağıtım bildirimi nakit getirisi ve payın temettü sonrası fiyat düzeltmesiyle birlikte değerlendirilir.')
  }
  if (revision) return result('BELİRSİZ', 'Düzeltme', 'Bir düzeltme yayımlandı. Eski sürümle karşılaştırma gerekiyor.', true)
  if (/GENEL KURUL|YONETIM KURULU UYE|BAGIMSIZ DENETIM KURULUSU SECIMI|BILDIRIM TARIHI DEGISTIR/.test(text))
    return result('NÖTR', 'Olağan kurumsal bildirim', 'Metinde doğrudan finansal veya operasyonel yön belirten yeni bilgi görülmedi.')
  return result('BELİRSİZ', 'Diğer KAP bildirimi', 'Metin bir bildirim içeriyor. Fiyat yönü çıkarmak için daha açık şirket etkisi gerekiyor.')
}

export async function parseBrokerMail(raw: Buffer, received: number, observed: number): Promise<BrokerDisclosure | null> {
  const mail = await simpleParser(raw, { skipTextToHtml: true, skipImageLinks: true, maxHtmlLengthToParse: 250_000 })
  const addresses = mail.from?.value
  if (addresses?.length !== 1 || addresses[0].address?.toLowerCase() !== brokerSender ||
    fold(addresses[0].name ?? '').replace(/\s+/g, '') !== 'BORSADIREKT' ||
    !/^(?:MAIL ALARM|BORSADIREKT(?:\b.*)?)$/.test(fold((mail.subject ?? '').trim())) ||
    !gmailSenderAuthenticated(mail, brokerSender)) return null
  if (!Number.isFinite(received) || received > observed) return null
  const plain = cleanText(mail.text ?? '').slice(0, 130_000)
  const folded = fold(plain).replace(/\s+/g, ' ')
  const symbol = /\b([A-Z][A-Z0-9]{1,15})(?:\.E)?\s+ICIN\s+\d{1,2}\.\d{1,2}\.\d{4}\s+TARIHINDE\s+HABER\s+YAYINLANDI\b/.exec(folded)?.[1]
  const source = /\bKAP\s*:\s*(.+)/s.exec(plain)?.[1]
  const links = [...new Set([plain, mail.html || ''].flatMap(text =>
    [...text.matchAll(/https:\/\/(?:www\.)?kap\.org\.tr\/(?:tr\/)?bildirim\/(\d{4,18})(?!\d)/gi)].map(match => match[1])))]
  if (!symbol || !source || links.length !== 1) return null
  const body = source.split(/Soru ve öner|destek@osmanlimenkul|Bilgilendirme amacıyla/iu)[0]
    .replace(/https?:\/\/[^\s<>"]+/ig, ' ')
  const id = links[0]
  return { id, symbol, url: 'https://www.kap.org.tr/tr/Bildirim/' + id,
    receivedAt: iso(received), observedAt: iso(observed), ...disclosureImpact(body) }
}
