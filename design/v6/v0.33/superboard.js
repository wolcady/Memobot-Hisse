// V0.33 UI-only stock recommendation detail; no data collection or authority.
function uxf033Eligible(t){
  return !!(t&&t.isOpen===true&&['bist','us'].includes(t.k)&&
    (t.source==='bot-demo'||t.source==='manual-confirmed-demo'||
    (t.source==='manual-user'&&typeof t.signalId==='string'&&t.signalId.trim())));
}
function uxf033Superboard(t){
  if(!uxf033Eligible(t))return journalReview(t);
  const e=jEsc, currency=nativeCurrency(t), fin=v=>typeof v==='number'&&Number.isFinite(v);
  const price=v=>fin(v)?e(num(v,2)+' '+currency):'—';
  const pct=v=>fin(v)?e((v>=0?'+':'')+num(v,2)+'%'):'—';
  const last=!t.quoteUnknown&&fin(t.last)&&t.last>0?t.last:null, entry=fin(t.entry)&&t.entry>0?t.entry:null;
  const stop=stopPrice(t),target=targetPrice(t),sign=t.side==='short'?-1:1;
  const valid=entry!==null&&fin(stop)&&stop>0&&fin(target)&&target>0&&sign*(entry-stop)>0&&sign*(target-entry)>0;
  const rr=valid?sign*(target-entry)/(sign*(entry-stop)):null;
  const drift=last!==null&&entry!==null?100*(last-entry)/entry:null;
  const upside=last!==null&&valid?100*sign*(target-last)/last:null;
  const stopDistance=last!==null&&valid?100*sign*(last-stop)/last:null;
  const strategy=t.source==='manual-user'?e(t.strategy||'—'):jStrategy(t);
  const row=(name,value)=>'<div class="sb-row"><dt>'+e(name)+'</dt><dd>'+value+'</dd></div>';
  const card=(title,body,cls='')=>'<article class="card sb-card '+cls+'"><h3>'+e(title)+'</h3>'+body+'</article>';
  const unavailable=' <span class="sb-tag">VERİ YOK</span>';
  const levels='<dl>'+row('Öneri giriş',price(entry))+row('Planlanan hedef',price(target))+row('Planlanan stop',price(stop))+row('Hedefe mesafe (yön bazlı)',pct(upside))+row('Stopa mesafe (yön bazlı)',pct(stopDistance))+row('Planlanan ödül/risk',rr===null?'—':e(num(rr,2)+'R'))+'</dl>';
  const technical='<div class="sb-gauge" role="img" aria-label="Teknik karar: veri yok"><svg viewBox="0 0 180 90" aria-hidden="true"><path d="M 15 82 A 75 75 0 0 1 165 82" fill="none" stroke="currentColor" opacity=".22" stroke-width="10" stroke-linecap="round"/><path d="M 32 39 L 37 43 M 90 7 L 90 14 M 148 39 L 143 43" stroke="currentColor" stroke-width="2"/></svg><strong>—</strong><span>Teknik karar yok</span></div><div class="sb-timeframes" aria-label="Zaman dilimi değerlendirmeleri">'+['15m','1h','4h','1D','1W'].map(x=>'<div><b>'+x+'</b><span>—</span></div>').join('')+'</div><dl>'+['RSI (14)','MACD','ADX','EMA trend','Hacim / RVOL'].map(x=>row(x,'—')).join('')+'</dl>';
  const priceBody='<div class="sb-price">'+price(last)+'</div><div class="sb-muted">Örnek girişe göre '+pct(drift)+' · gerçek kotasyon bağlı değil</div>'+(last!==null?jdPreview(t):'<div class="sb-empty">Fiyat geçmişi yok.</div>');
  const analyst='<div class="sb-price">—</div><p class="sb-muted">12 aylık analist konsensüsü'+unavailable+'</p><dl>'+['Ortalama hedef','En yüksek hedef','En düşük hedef','Analist sayısı','Son güncelleme'].map(x=>row(x,'—')).join('')+'</dl><p class="sb-muted">Analist hedefi, bot işlem hedefinden ayrıdır.</p>';
  const valuations='<dl>'+['F/K','İleri F/K','PEG','FD/FAVÖK','F/S','PD/DD','Sektör medyanı','Temel skor'].map(x=>row(x,'—')).join('')+'</dl><p class="sb-muted">Finansal dönem, açıklanma tarihi ve kaynak bağlanınca gösterilir.</p>';
  const news='<p class="sb-empty">Doğrulanmış haber/KAP/SEC kaydı bağlı değil. Duyarlılık bilinmiyor.</p><dl>'+['Duyarlılık','Önemli katalizör','Son haber zamanı'].map(x=>row(x,'—')).join('')+'</dl>';
  const vp='<div class="sb-empty">Gerçek hacim-fiyat dağılımı yok. POC, VAH ve VAL hesaplanmadı.</div><dl>'+['VAH','POC','VAL','Fiyat / POC'].map(x=>row(x,'—')).join('')+'</dl>';
  const quant='<dl>'+row('Strateji',strategy)+['Temel puan','Teknik puan','Quant / faktör skoru','Güven / örneklem','Net EV (OOS)','Başarı oranı (OOS)'].map(x=>row(x,'—')).join('')+'</dl><p class="sb-muted">Strateji adı örnek kayıttır; doğrulanmış model sonucu değildir.</p>';
  const risks='<dl>'+row('Piyasa rejimi','—')+row('Volatilite / ATR','—')+row('Risk veto','—')+row('Geçersizlik seviyesi',price(stop))+row('Hedef süresi',t.remaining!=null&&fin(t.remaining)?e('~'+t.remaining+' seans · DEMO'):'—')+'</dl><p class="sb-muted">Stop ve hedef işlem planıdır, destek/direnç olarak yorumlanmaz.</p>';
  return '<section class="sb-board" aria-label="'+e(t.ticker)+' Superboard"><div class="sb-top"><div class="sb-eyebrow">MEMOBOT / SUPERBOARD</div><span class="sb-tag">DEMO · GERÇEK VERİ BAĞLI DEĞİL</span></div>'+
    '<header class="sb-hero"><h2>'+e(t.ticker)+' · '+e(marketNames[t.k])+' · Bot önerisi detayı</h2><div class="sb-chips"><span class="sb-tag">'+e(sideLabel(t))+'</span><span class="sb-tag">Güven: —</span><span class="sb-tag">'+e(t.source==='manual-user'?'Öneriye bağlı manuel kayıt':atSource(t))+'</span><span class="sb-tag">Veri zamanı: UNKNOWN</span></div><dl>'+row('Öneri planı',price(entry)+' giriş · '+price(target)+' hedef · '+price(stop)+' stop')+row('Strateji',strategy)+row('Karar gerekçesi','Gerçek sinyal, faktör ve piyasa kanıtı bağlı değil.')+row('Geçersizlik / risk',price(stop)+' · planlanan stop; güncel risk onayı yok.')+'</dl><p class="sb-muted">Bu ekran örnek kayıt üzerinden tasarım gösterimidir; canlı yatırım önerisi, yeni sinyal veya emir değildir.</p></header>'+
    '<div class="sb-grid">'+card('Teknik değerlendirme',technical,'sb-tall')+card('Fiyat ve trend',priceBody)+card('Analist hedefleri',analyst)+card('Temel analiz ve değerleme',valuations)+card('Haberler ve katalizörler',news)+card('Kritik seviyeler ve işlem planı',levels)+card('Volume Profile',vp)+card('Quant ve strateji kanıtı',quant)+card('Risk ve güncel değerlendirme',risks)+'</div>'+
    '<details class="card sb-review"><summary>İşlem değerlendirmesi ve notlar</summary>'+journalReview(t)+'</details><footer class="sb-muted">Kaynak: prototip örnek kaydı · piyasa, finansal, haber ve model veri bağlantısı yok · salt okunur analiz; mevcut kullanıcı değerlendirme işlevi korunur.</footer></section>';
}
