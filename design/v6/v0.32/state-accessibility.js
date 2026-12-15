// V0.32 explicit, isolated synthetic UI-state specimen. No telemetry or data mutation.
function uxf032States(root){
  if(!root||root.querySelector('.ux32-state-demo'))return;
  const samples={
    loading:['Yükleniyor','ÖRNEK: veri isteği bekleniyor. Gerçek ölçüm yok.'],
    empty:['Boş','ÖRNEK: eşleşen kayıt yok. Bu, sıfır getiri anlamına gelmez.'],
    stale:['Eski veri','ÖRNEK: son veri yaşı eşiği aşıldı. Güncel değer bilinmiyor.'],
    error:['Hata','ÖRNEK: kaynak isteği başarısız. Gerçek değer yok.'],
    unknown:['Bilinmiyor','ÖRNEK: kaynak veya zaman bilgisi doğrulanmadı.']
  };
  const details=document.createElement('details');details.className='card ux32-state-demo';
  const summary=document.createElement('summary');summary.textContent='DEMO · Veri durumları (erişilebilirlik örneği)';details.append(summary);
  const controls=document.createElement('div');controls.className='ux32-state-controls';controls.setAttribute('role','group');controls.setAttribute('aria-label','Sentetik veri durumu seçimi');
  const panel=document.createElement('div');panel.className='ux32-state-panel';panel.setAttribute('role','status');panel.setAttribute('aria-live','polite');panel.setAttribute('aria-atomic','true');
  function render(key){
    if(!Object.hasOwn(samples,key))return;
    panel.dataset.state=key;
    panel.setAttribute('aria-busy',String(key==='loading'));
    // Preserve readable status even while the synthetic data area is busy.
    panel.setAttribute('aria-label',samples[key][0]+' · DEMO');
    panel.replaceChildren();
    const status=document.createElement('strong');status.className='ux32-state-status';status.textContent=samples[key][0];
    const p=document.createElement('p');p.textContent=samples[key][1];
    panel.append(status,p);
    for(const b of controls.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.ux32state===key));
  }
  for(const [key,[label]] of Object.entries(samples)){
    const b=document.createElement('button');b.type='button';b.dataset.ux32state=key;b.textContent=label;b.addEventListener('click',()=>render(key));controls.append(b);
  }
  details.append(controls,panel);root.append(details);render('unknown');
}
