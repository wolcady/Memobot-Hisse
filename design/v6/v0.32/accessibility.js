/* V0.32 candidate drawer accessibility; no broker/server actions. */
(()=>{
  'use strict';
  const preview=document.getElementById('preview'),sidebar=document.getElementById('sidebar'),
    opener=document.getElementById('mobilemenu'),backdrop=document.getElementById('drawerback'),
    main=preview.querySelector('.main');
  let active=false,previousInert=false;
  const visible=e=>!!e&&e.getClientRects().length>0&&getComputedStyle(e).visibility==='visible'&&!e.disabled;
  const items=()=>[...sidebar.querySelectorAll('button,a[href],input,select,textarea,[tabindex]:not([tabindex="-1"])'),backdrop].filter(visible);
  function sync(){
    const next=preview.classList.contains('drawer-open')&&preview.clientWidth<=730;
    if(next===active)return;
    if(next){
      previousInert=main.inert;main.inert=true;active=true;
      sidebar.setAttribute('role','dialog');sidebar.setAttribute('aria-modal','true');
      if(!sidebar.contains(document.activeElement))items()[0]?.focus();
    }else{
      active=false;main.inert=previousInert;sidebar.removeAttribute('role');sidebar.removeAttribute('aria-modal');
      if(visible(opener))opener.focus();
    }
  }
  function close(){
    preview.classList.remove('drawer-open');opener.setAttribute('aria-expanded','false');sync();
  }
  new MutationObserver(sync).observe(preview,{attributes:true,attributeFilter:['class']});
  new ResizeObserver(()=>{if(active&&preview.clientWidth>730)close();else sync()}).observe(preview);
  document.addEventListener('keydown',e=>{
    if(!active)return;
    if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();close();return}
    if(e.key!=='Tab')return;
    const list=items(),i=list.indexOf(document.activeElement);
    if(!list.length){e.preventDefault();return}
    if(i===-1||(!e.shiftKey&&i===list.length-1)||(e.shiftKey&&i===0)){
      e.preventDefault();e.stopImmediatePropagation();list[e.shiftKey?list.length-1:0].focus();
    }
  },true);
  document.addEventListener('focusin',e=>{
    if(active&&!sidebar.contains(e.target)&&e.target!==backdrop)items()[0]?.focus();
  });
  sync();
})();
