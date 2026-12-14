// V0.32 candidate only: use the existing synthetic candle array, never create a second series.
function uxf032ChartAccessibility(svg,a,ohlc,snapY){
  if(!svg||!Array.isArray(a)||!a.length)return;
  svg.setAttribute('tabindex','0');
  svg.setAttribute('aria-label','Sentetik işlem grafiği; Home, End ve ok tuşları ile mum seçin; Escape ile sıfırlayın.');
  const panel=svg.closest('.trade-chart');
  if(!panel)return;
  const live=document.createElement('p');
  live.className='ux32-chart-cursor';live.setAttribute('role','status');live.setAttribute('aria-live','polite');
  const details=document.createElement('details');details.className='ux32-chart-data';
  const summary=document.createElement('summary');summary.textContent='Sentetik OHLC verileri (40 mum)';
  details.append(summary);
  const table=document.createElement('table');table.setAttribute('aria-label','Sentetik OHLC verileri, gerçek fiyat değil');
  const head=table.createTHead().insertRow();
  for(const name of ['Mum','Açılış','Yüksek','Düşük','Kapanış']){const th=document.createElement('th');th.scope='col';th.textContent=name;head.append(th)}
  const body=table.createTBody();
  a.forEach((v,i)=>{const row=body.insertRow();for(const value of [i+1,num(v.o),num(v.h),num(v.l),num(v.c)])row.insertCell().textContent=String(value)});
  details.append(table);panel.append(live,details);
  let index=a.length-1;
  function select(i,show=true){
    index=Math.max(0,Math.min(a.length-1,i));
    const v=a[index];ohlc(v);
    live.textContent='SENTETİK · Mum '+(index+1)+' / '+a.length+' · O '+num(v.o)+' · H '+num(v.h)+' · L '+num(v.l)+' · C '+num(v.c);
    const cross=svg.querySelector('#crosshair');if(cross)cross.setAttribute('visibility',show?'visible':'hidden');
    const x=svg.querySelector('#crossX'),y=svg.querySelector('#crossY');
    if(x)x.setAttribute('d','M'+(12+index*508/Math.max(1,a.length-1))+' 0V285');
    if(y)y.setAttribute('d','M0 '+snapY(v.c)+'H525');
  }
  svg.addEventListener('keydown',e=>{
    if(!['ArrowLeft','ArrowRight','Home','End','Escape'].includes(e.key))return;
    e.preventDefault();e.stopPropagation();
    if(e.key==='Home')select(0);
    else if(e.key==='End')select(a.length-1);
    else if(e.key==='Escape')select(a.length-1,false);
    else select(index+(e.key==='ArrowLeft'?-1:1));
  });
  select(index,false);
}
