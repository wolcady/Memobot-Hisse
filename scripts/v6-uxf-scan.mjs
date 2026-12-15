// Shared, unchanged UXF-006 DOM acceptance checks for Chromium CDP and Playwright.
export const screens=[
 ['Ana Sayfa','dashboardScreen'],['Takvim','calendarScreen'],['Trade Journal','journalScreen'],['Weekly Report','weeklyScreen'],
 ['Temel Stratejiler','fundamentalScreen'],['Teknik Stratejiler','fundamentalScreen'],['Model Portföy','modelScreen'],
 ['İzleme Listem','personalWatchScreen'],['News','newsScreen'],['İstatistik Kütüphanesi','statLibScreen'],
 ['Backtest Dashboard','backtestScreen'],['Manuel Backtest','manualBTScreen'],['Otomatik Backtest','autoBTScreen'],
 ['Import','importScreen'],['Rapor Merkezi','reportsScreen'],['Add Trade','addTradeScreen'],
 ['Risk','riskScreen'],['Kontrol','controlScreen'],['Bildirimler','notifyScreen'],['Ayarlar','settingsScreen'],
 ['Genel Bakış','quantScreen','overview'],['Faktörler','quantScreen','factors'],['Optimizasyon','quantScreen','optimize'],
 ['Doğrulama','quantScreen','validate'],['Öğrenme','quantScreen','learn'],['Model Registry','quantScreen','registry']
];
export function scan({theme,width,screens,selectors,allViews,pairs}){
  const byPage=n=>[...document.querySelectorAll('button[data-page]')].find(b=>b.dataset.page===n&&!b.dataset.sub);
  const click=s=>{const b=document.querySelector(s);if(!b)throw Error('missing control '+s);b.click()};
  const shown=e=>!!e&&e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden'&&getComputedStyle(e).display!=='none';
  const parse=c=>{const m=c.match(/rgba?\(([^)]+)\)/);if(!m)return null;const a=m[1].split(/[, ]+/).map(Number);return a.length>=3&&a.every(Number.isFinite)?[a[0],a[1],a[2],a[3]??1]:null};
  const blend=(front,back)=>{const a=front[3]+back[3]*(1-front[3]);return a?[0,1,2].map(i=>(front[i]*front[3]+back[i]*back[3]*(1-front[3]))/a).concat(a):[0,0,0,0]};
  const lum=c=>c.slice(0,3).map(x=>{const z=x/255;return z<=.04045?z/12.92:((z+.055)/1.055)**2.4}).reduce((s,x,i)=>s+x*[.2126,.7152,.0722][i],0);
  const ratio=(a,b)=>(Math.max(lum(a),lum(b))+.05)/(Math.min(lum(a),lum(b))+.05);
  const hex=c=>'#'+c.slice(0,3).map(x=>Math.round(x).toString(16).padStart(2,'0')).join('');
  const color=x=>x.startsWith('#')?x:'#'+x;
  const fromHex=x=>[parseInt(x.slice(1,3),16),parseInt(x.slice(3,5),16),parseInt(x.slice(5,7),16),1];
  const preview=document.querySelector('#preview');
  byPage('Ayarlar').click();click('[data-stsection="appearance"]');click('[data-sttheme="'+theme+'"]');
  if(preview.dataset.stTheme!==theme)throw Error('theme selection did not apply');
  const actual=getComputedStyle(preview);
  const tokenResult=pairs.map(p=>{
    const resolved=k=>k.startsWith('--')?actual.getPropertyValue(k).trim():k.startsWith('#')?k:(actual.getPropertyValue('--stc-'+k).trim()||color(k));
    const fg=resolved(p.fg),bg=resolved(p.bg);
    return {theme,id:p.id,fg,bg,ratio:+ratio(fromHex(fg),fromHex(bg)).toFixed(4),minimum:p.min};
  });
  // Inspect persistent chrome separately; previous per-screen sampling did not include it.
  const shellEvidence=[];
  const shellColor=(el,scenario)=>{
    if(!shown(el))return;
    let bg=[0,0,0,0],valid=true;const fg=parse(getComputedStyle(el).color);
    for(let cur=el;cur&&bg[3]<.999;cur=cur.parentElement){
      const style=getComputedStyle(cur);
      if(style.backgroundImage!=='none'||Number(style.opacity)<.999||style.filter!=='none'){valid=false;break}
      const c=parse(style.backgroundColor);if(c)bg=blend(bg,c);
    }
    const computable=valid&&fg&&bg[3]>=.999;
    shellEvidence.push({scenario,text:el.textContent.trim(),tag:el.tagName,classes:String(el.className),fg:computable?hex(blend(fg,bg)):null,bg:computable?hex(bg):null,ratio:computable?+ratio(blend(fg,bg),bg).toFixed(3):null,minimum:4.5});
  };
  for(let i=0;i<3;i++){
    for(const el of document.querySelectorAll('.outlook span'))shellColor(el,'regime_'+i);
    click('#demoCycle');
  }
  for(const el of document.querySelectorAll('#teleBanner b,#teleBanner span,.outlook strong,.outlook b,.outlook button'))shellColor(el,'shared_chrome');
  const result=[], seen=new Set(), lowPairs=new Map();
  let demo=false, samples=0, excluded=0;
  for(const [name,expected,tab] of screens){
    const start=performance.now();
    if(name==='Import')click('[data-action="import"]');
    else if(name==='Add Trade')click('[data-action="record"]');
    else {const b=byPage(name);if(!b)throw Error('navigation missing '+name);b.click()}
    if(tab==='factors'&&!demo){click('[data-qldemo]');demo=true}
    const e=document.getElementById(expected),visible=allViews.filter(id=>shown(document.getElementById(id)));
    const tabOK=!tab||document.querySelector('[data-qltab="'+tab+'"][aria-pressed="true"]')!==null;
    const scroll={document:document.documentElement.scrollWidth,viewport:innerWidth,preview:preview.clientWidth,screen:e.scrollWidth,client:e.clientWidth};
    for(const [id,sel] of selectors)if([...document.querySelectorAll(sel)].some(shown))seen.add(id);
    const sampled=new Set();
    const elements=[...e.querySelectorAll('button,span,small,p,h1,h2,h3,h4,td,th,b,strong,label,div')];
    for(const el of elements){
      if(!shown(el)||!Array.from(el.childNodes).some(n=>n.nodeType===3&&n.textContent.trim()))continue;
      let bg=[0,0,0,0],valid=true;
      const fg=parse(getComputedStyle(el).color);
      if(!fg){excluded++;continue}
      for(let cur=el;cur&&bg[3]<.999;cur=cur.parentElement){
        const style=getComputedStyle(cur);
        if(style.backgroundImage!=='none'||Number(style.opacity)<.999||style.filter!=='none'){valid=false;break}
        const c=parse(style.backgroundColor);
        if(c)bg=blend(bg,c);
      }
      if(!valid||bg[3]<.999){excluded++;continue}
      const fs=getComputedStyle(el),large=parseFloat(fs.fontSize)>=24||parseFloat(fs.fontSize)>=18.667&&parseInt(fs.fontWeight)>=700;
      const fgSolid=blend(fg,bg), minimum=large?3:4.5, key=hex(fgSolid)+'/'+hex(bg)+'/'+minimum;
      if(sampled.has(key))continue;sampled.add(key);samples++;
      const value=ratio(fgSolid,bg);
      if(value<minimum){
        const k=name+'|'+key;
        if(!lowPairs.has(k))lowPairs.set(k,{screen:name,tag:el.tagName,classes:String(el.className).slice(0,100),fg:hex(fgSolid),bg:hex(bg),ratio:+value.toFixed(3),minimum});
      }
    }
    result.push({name,expected,visible,tabOK,scroll,ms:+(performance.now()-start).toFixed(1)});
  }
  if(demo)click('[data-qldemo]');
  return {result,seen:[...seen],tokenResult,samples,excluded,shellEvidence,contrastFailures:lowPairs.size,worst:[...lowPairs.values()].sort((a,b)=>a.ratio-b.ratio)};
}
