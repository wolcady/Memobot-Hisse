// UXF-006 diagnostic: existing Chromium via native Node 22 CDP, no new packages.
// Run only in existing CI when UXF-006 pending, or explicitly --run on an isolated test host.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { buildCandidate } from './v6-uxf-build-candidate.mjs';
const root=resolve(import.meta.dirname,'..');
const candidateMode=process.argv.includes('--candidate');
const logPrefix=candidateMode?'V6 UXF-006 V0.32':'V6 UXF-006';
const json=p=>JSON.parse(readFileSync(join(root,p),'utf8'));
const task=json('docs/v6/TASK_REGISTER.json').records.find(x=>x.id==='V6-UXF-006');
if (!process.argv.includes('--run') && !(process.env.GITHUB_ACTIONS==='true'&&['CI_PENDING','VALIDATING','IN_PROGRESS'].includes(task.status))) {
  console.log(logPrefix+' browser diagnostic NOT RUN (explicit test scope); no acceptance claim.');
  process.exit(0);
}
const manifest=json('design/v6/v0.31/MANIFEST.json');
const tokens=json('docs/v6/UXF-002-TOKENS.json');
const original=execFileSync('git',['show','HEAD:design/v6/v0.31/prototype.html'],{cwd:root,maxBuffer:2*1024*1024});
const hash=b=>createHash('sha256').update(b).digest('hex');
if (hash(original)!==manifest.source.sha256 || original.length!==manifest.source.bytes) throw Error('immutable V0.31 blob differs from approved manifest');
const bytes=candidateMode?buildCandidate(original):original;
const expectedSha=hash(bytes);
const browserPaths=process.platform==='win32' ? [
  ...[process.env['ProgramFiles'],process.env['ProgramFiles(x86)']].filter(Boolean).flatMap(p=>[
    join(p,'Google','Chrome','Application','chrome.exe'),join(p,'Microsoft','Edge','Application','msedge.exe')
  ])
] : ['/usr/bin/chromium','/usr/bin/google-chrome','/usr/bin/chromium-browser'];
const browser=browserPaths.find(existsSync);
if(!browser) throw Error('No preinstalled supported Chromium browser; no installation authorized');
const profile=mkdtempSync(join(tmpdir(),'memobot-uxf006-'));
const documentHeaders={'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
  'Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'"};
// Keep the loopback-only source endpoint as a verified origin, and deliver the exact
// bytes through CDP Fetch interception to avoid browser resolver/proxy differences.
const server=createServer((req,res)=>{
  if(req.method!=='GET'||req.url!=='/prototype.html'){res.writeHead(404);res.end();return}
  res.writeHead(200,documentHeaders);res.end(bytes);
});
let proc,ws,requestId=0;
const pending=new Map(), runtimeErrors=[];
const findings=[], matrix=[], screenshots=[], contrastTokens=[], coverage=new Set(), stateChecks=[];
const finding=(id,detail)=>findings.push({id,detail});
const status=(id,pass,detail)=>{stateChecks.push({id,status:pass?'PASS':'REVIEW',detail});if(!pass)finding(id,detail)};
function cdp(method,params={}){
  return new Promise((resolve,reject)=>{
    const id=++requestId;
    const timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout '+method))},15000);
    pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));
  });
}
async function evaluate(expression){
  const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
  if(r.exceptionDetails) throw Error('Browser evaluation failed: '+(r.exceptionDetails.exception?.description||r.exceptionDetails.text));
  return r.result.value;
}
const invoke=(fn,args)=>evaluate('('+fn.toString()+')('+JSON.stringify(args)+')');
const press=async(key,code,vk)=>{for(const type of ['keyDown','keyUp'])await cdp('Input.dispatchKeyEvent',{type,key,code,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk})};
const viewport=(width,height=900)=>cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
async function screenshot(theme,width,screen){
  const r=await cdp('Page.captureScreenshot',{format:'png',captureBeyondViewport:false,fromSurface:true});
  const b=Buffer.from(r.data,'base64');
  if(b.length<100||b.toString('hex',0,8)!=='89504e470d0a1a0a')throw Error('invalid screenshot');
  screenshots.push({theme,width,screen,sha256:hash(b),pixels:[b.readUInt32BE(16),b.readUInt32BE(20)]});
  // Small actual browser review samples in existing CI logs, not a golden baseline.
  // Only the approved synthetic prototype, never a live screen, is loaded.
  if(screen==='dashboard'&&(width===1440||(width===390&&['slate','light'].includes(theme)))){
    const jpg=await cdp('Page.captureScreenshot',{format:'jpeg',quality:50,captureBeyondViewport:false,fromSurface:true});
    const raw=Buffer.from(jpg.data,'base64');
    if(raw.length<100||raw[0]!==255||raw[1]!==216)throw Error('invalid review JPEG');
    const parts=jpg.data.match(/.{1,12000}/g);
    parts.forEach((data,index)=>console.log(logPrefix+' REVIEW FRAME '+JSON.stringify({theme,width,screen,sha256:hash(raw),index,total:parts.length,data})));
  }

}
const screens=[
 ['Ana Sayfa','dashboardScreen'],['Takvim','calendarScreen'],['Trade Journal','journalScreen'],['Weekly Report','weeklyScreen'],
 ['Temel Stratejiler','fundamentalScreen'],['Teknik Stratejiler','fundamentalScreen'],['Model Portföy','modelScreen'],
 ['İzleme Listem','personalWatchScreen'],['News','newsScreen'],['İstatistik Kütüphanesi','statLibScreen'],
 ['Backtest Dashboard','backtestScreen'],['Manuel Backtest','manualBTScreen'],['Otomatik Backtest','autoBTScreen'],
 ['Import','importScreen'],['Rapor Merkezi','reportsScreen'],['Add Trade','addTradeScreen'],
 ['Risk','riskScreen'],['Kontrol','controlScreen'],['Bildirimler','notifyScreen'],['Ayarlar','settingsScreen'],
 ['Genel Bakış','quantScreen','overview'],['Faktörler','quantScreen','factors'],['Optimizasyon','quantScreen','optimize'],
 ['Doğrulama','quantScreen','validate'],['Öğrenme','quantScreen','learn'],['Model Registry','quantScreen','registry']
];
const selectors=tokens.components.map(x=>[x.id,x.selector]);
const allViews=manifest.main_views;
function scan({theme,width,screens,selectors,allViews,pairs}){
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
try {
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
  const port=server.address().port;
  const sourceUrl='http://127.0.0.1:'+port+'/prototype.html';
  const localResponse=await fetch(sourceUrl,{signal:AbortSignal.timeout(5000)});
  const localBytes=Buffer.from(await localResponse.arrayBuffer());
  if(!localResponse.ok||hash(localBytes)!==expectedSha)throw Error('loopback source delivery verification failed');
  let fulfilled=0,deliveryError=null;
  const blockedRequests=[];
  proc=spawn(browser,['--headless=new','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1',
    '--user-data-dir='+profile,'--disable-gpu','--disable-background-networking','--disable-component-update','--disable-sync',
    '--disable-extensions','--disable-default-apps','--no-first-run','--no-default-browser-check','--no-proxy-server',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1','about:blank'],{stdio:'ignore',windowsHide:true});
  let spawnError;proc.on('error',e=>{spawnError=e});
  let endpoint;
  for(let i=0;i<100;i++){
    if(spawnError)throw spawnError;
    try{
      const file=join(profile,'DevToolsActivePort');
      if(existsSync(file)){
        const debugPort=Number(readFileSync(file,'utf8').split(/\r?\n/)[0]);
        const pages=await (await fetch('http://127.0.0.1:'+debugPort+'/json/list',{signal:AbortSignal.timeout(1500)})).json();
        endpoint=pages.find(x=>x.type==='page')?.webSocketDebuggerUrl;
        if(endpoint)break;
      }
    }catch{}
    await delay(200);
  }
  if(!endpoint)throw Error('preinstalled browser DevTools endpoint unavailable');
  ws=new WebSocket(endpoint);
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('CDP socket open timeout')),10000);ws.addEventListener('open',()=>{clearTimeout(timer);resolve()},{once:true});ws.addEventListener('error',()=>{clearTimeout(timer);reject(Error('CDP socket error'))},{once:true})});
  ws.addEventListener('message',e=>{
    const msg=JSON.parse(e.data);
    if(msg.id&&pending.has(msg.id)){const p=pending.get(msg.id);pending.delete(msg.id);clearTimeout(p.timer);msg.error?p.reject(Error(JSON.stringify(msg.error))):p.resolve(msg.result)}
    if(msg.method==='Runtime.exceptionThrown')runtimeErrors.push(msg.params.exceptionDetails.text);
    if(msg.method==='Fetch.requestPaused'){
      const {requestId,request,resourceType}=msg.params;
      const allowed=request.url===sourceUrl&&request.method==='GET'&&resourceType==='Document';
      const reply=allowed
        ? cdp('Fetch.fulfillRequest',{requestId,responseCode:200,responseHeaders:Object.entries(documentHeaders).map(([name,value])=>({name,value})),body:bytes.toString('base64')}).then(()=>{fulfilled++})
        : cdp('Fetch.failRequest',{requestId,errorReason:'BlockedByClient'}).then(()=>{blockedRequests.push({type:resourceType,local:request.url.startsWith('http://127.0.0.1:')})});
      reply.catch(error=>{deliveryError=String(error)});
    }
  });
  await cdp('Runtime.enable');await cdp('Page.enable');
  const version=await cdp('Browser.getVersion');
  await viewport(1440);
  await cdp('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]});
  const navigation=await cdp('Page.navigate',{url:sourceUrl});
  console.log(logPrefix+' navigation '+JSON.stringify({errorText:navigation.errorText??null,frameId:navigation.frameId,loaderId:navigation.loaderId}));
  if(navigation.errorText)throw Error('prototype navigation failed: '+navigation.errorText);
  // A freshly initialized prototype has its lock overlay HIDDEN, not visible.
  const bootReady=state=>state?.navCount>0&&state.lockHidden===true&&state.shellInert===false&&state.bootError===null;
  for(const [state,expected] of [
    [{navCount:1,lockHidden:true,shellInert:false,bootError:null},true],
    [{navCount:1,lockHidden:false,shellInert:true,bootError:null},false],
    [{navCount:0,lockHidden:true,shellInert:false,bootError:null},false],
    [{navCount:1,lockHidden:null,shellInert:false,bootError:null},false],
    [{navCount:1,lockHidden:true,shellInert:true,bootError:null},false],
    [{navCount:1,lockHidden:true,shellInert:false,bootError:'synthetic boot error'},false]
  ])if(bootReady(state)!==expected)throw Error('boot readiness predicate regression');
  console.log(logPrefix+' boot predicate PASS: unlocked, locked, missing nav/overlay, inert shell, boot error');
  let ready=false,bootState=null,lastEvaluationError=null;
  for(let i=0;i<100;i++){
    try{
      bootState=await evaluate("(()=>{const lock=document.querySelector('#stLockOverlay'),shell=document.querySelector('#stAppShell'),err=document.querySelector('#previewBootError');return {navCount:document.querySelectorAll('#nav .navitem').length,lockHidden:lock?.hidden??null,shellInert:shell?.inert??null,bootError:err&&!err.hidden?err.textContent:null,documentState:document.readyState,url:location.href,title:document.title,previewPresent:!!document.querySelector('#preview')}})()");
      lastEvaluationError=null;
    }catch(e){lastEvaluationError=String(e);await delay(100);continue}
    if(deliveryError)throw Error('CDP document delivery failed: '+deliveryError);
    if(bootState?.bootError)throw Error('prototype reported boot failure: '+JSON.stringify(bootState));
    ready=bootReady(bootState)&&bootState.url===sourceUrl&&bootState.title===(candidateMode?'MemoBot Design Studio — V0.32':'MemoBot Design Studio — V0.31')&&bootState.previewPresent&&fulfilled===1;
    if(ready)break;
    await delay(100);
  }
  if(!ready)throw Error('prototype did not initialize unlocked: '+JSON.stringify({bootState,lastEvaluationError,runtimeErrors,fulfilled,deliveryError,blockedRequests}));
  console.log(logPrefix+' verified source delivery '+JSON.stringify({sha256:hash(localBytes),bytes:localBytes.length,fulfilled,bootState}));
  // Keep the Fetch allowlist active throughout the entire browser diagnostic.
  for(const theme of Object.keys(tokens.theme_names)){
    for(const width of [320,390,820,1440]){
      await viewport(width);
      const r=await invoke(scan,{theme,width,screens,selectors,allViews,pairs:tokens.contrast_pairs.map(p=>candidateMode?({...p,fg:({focus_on_canvas:'--ux32-focus',quant_good_on_panel:'--ux32-good',quant_warn_on_panel:'--ux32-warn',quant_bad_on_panel:'--ux32-bad'})[p.id]??p.fg}):p)});
      for(const id of r.seen)coverage.add(id);
      for(const v of r.result){
        if(v.visible.length!==1||v.visible[0]!==v.expected||!v.tabOK)finding('navigation',{theme,width,name:v.name,visible:v.visible,tabOK:v.tabOK});
        if(v.scroll.document>width+1||v.scroll.screen>v.scroll.client+1)finding('overflow',{theme,width,name:v.name,...v.scroll});
      }
      const shellFailed=r.shellEvidence.filter(x=>x.ratio===null||x.ratio<x.minimum);
      const regimes=new Set(r.shellEvidence.filter(x=>x.scenario.startsWith('regime_')).map(x=>x.classes));
      status('shared_chrome_'+theme+'_'+width,shellFailed.length===0&&regimes.size===3,{theme,width,regimes:[...regimes],samples:r.shellEvidence.length,failed:shellFailed});
      if(r.contrastFailures)finding('rendered_contrast',{theme,width,count:r.contrastFailures,worst:r.worst});
      if(width===1440)contrastTokens.push(...r.tokenResult);
      matrix.push({theme,width,views:r.result.length,domSwitchMs:r.result.map(v=>v.ms),samples:r.samples,excluded:r.excluded,contrastFailures:r.contrastFailures});
      if(candidateMode){
        const stateEvidence=await evaluate("(()=>{document.querySelector('button[data-page=\"Genel Bakış\"]').click();const d=document.querySelector('.ux32-state-demo');if(!d)return {ok:false,reason:'missing specimen'};d.open=true;const p=d.querySelector('.ux32-state-panel'),rows=[];for(const key of ['loading','empty','stale','error','unknown']){const b=d.querySelector('[data-ux32state=\"'+key+'\"]');b.click();rows.push({key,ok:p.dataset.state===key&&p.getAttribute('role')==='status'&&p.getAttribute('aria-live')==='polite'&&p.getAttribute('aria-busy')===String(key==='loading')&&b.getAttribute('aria-pressed')==='true'&&d.querySelectorAll('[aria-pressed=true]').length===1&&p.innerText.includes('ÖRNEK:')&&p.scrollWidth<=p.clientWidth+1})}d.open=false;document.querySelector('button[data-page=\"Model Registry\"]').click();return {ok:rows.length===5&&rows.every(x=>x.ok),rows}})()");
        status('synthetic_ui_states_'+theme+'_'+width,stateEvidence.ok,{theme,width,...stateEvidence});
      }
      await screenshot(theme,width,'quant_registry');
      await evaluate("document.querySelector('button[data-page=\"Ana Sayfa\"]').click()");
      await screenshot(theme,width,'dashboard');
    }
  }
  // Real keyboard events; programmatic opening explicitly distinguished from physical pointer coverage.
  await viewport(1440);
  await evaluate("document.querySelector('button[data-page=\"Ana Sayfa\"]').click();document.querySelector('[data-action=\"search\"]').focus();document.querySelector('[data-action=\"search\"]').click()");
  const modalInitial=await evaluate("!document.querySelector('#dialog').hidden&&document.activeElement.id==='searchInput'");
  if(modalInitial)coverage.add('modal');
  let modalEscapes=0;
  for(let i=0;i<36;i++){await press('Tab','Tab',9);if(!await evaluate("document.querySelector('#dialog').contains(document.activeElement)"))modalEscapes++}
  await press('Escape','Escape',27);
  const modalClosed=await evaluate("document.querySelector('#dialog').hidden&&document.activeElement.matches('[data-action=\"search\"]')");
  status('modal_focus_trap_restore',modalInitial&&modalEscapes===0&&modalClosed,{initial:modalInitial,escapes:modalEscapes,restored:modalClosed});
  await evaluate("if(!document.querySelector('#dialog').hidden)document.querySelector('#closeDialog').click()");
  await viewport(390);
  const drawerStart=await evaluate("document.querySelector('#mobilemenu').focus();document.querySelector('#mobilemenu').click();document.querySelector('#preview').classList.contains('drawer-open')");
  if(drawerStart)coverage.add('drawer');
  let drawerEscapes=0;
  for(let i=0;i<40;i++){await press('Tab','Tab',9);if(!await evaluate("document.querySelector('#sidebar').contains(document.activeElement)||document.activeElement.id==='drawerback'"))drawerEscapes++}
  await press('Escape','Escape',27);
  const drawerClosed=await evaluate("!document.querySelector('#preview').classList.contains('drawer-open')&&document.activeElement.id==='mobilemenu'");
  status('drawer_focus_trap_restore',drawerStart&&drawerEscapes===0&&drawerClosed,{initial:drawerStart,escapes:drawerEscapes,restored:drawerClosed});
  await evaluate("if(document.querySelector('#preview').classList.contains('drawer-open'))document.querySelector('#drawerback').click()");
  await viewport(1440);
  await evaluate("document.querySelector('button[data-page=\"Kontrol\"]').click();document.querySelector('[data-cmscenario=\"incident\"]').click()");
  const incident=await evaluate("document.querySelector('#controlScreen').innerText.includes('ÖRNEK SENARYO')");
  status('demo_incident_label',incident,{synthetic:true});
  await cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  const motion=await evaluate("({match:matchMedia('(prefers-reduced-motion: reduce)').matches,animated:[...document.querySelectorAll('#controlScreen .cm-edge')].filter(e=>getComputedStyle(e).animationName!=='none'&&parseFloat(getComputedStyle(e).animationDuration)>0).length})");
  status('reduced_motion',motion.match&&motion.animated===0,motion);
  await evaluate("document.querySelector('[data-cmscenario=\"offline\"]').click();document.querySelector('button[data-page=\"Faktörler\"]').click()");
  const empty=await evaluate("(()=>{const e=document.querySelector('#qlSearch');if(!e)return false;e.value='NO_MATCH_UXF_006';e.dispatchEvent(new Event('input',{bubbles:true}));return document.querySelector('#quantScreen').innerText.includes('Eşleşen faktör yok')})()");
  status('explicit_empty_filter',empty,{syntheticFilter:true});
  if(empty&&await evaluate("Boolean(document.querySelector('#quantScreen .ql-empty')?.getClientRects().length)"))coverage.add('empty');
  await evaluate("document.querySelector('button[data-page=\"Ana Sayfa\"]').click();document.querySelector('[data-action=\"refresh\"]').click()");
  if(await evaluate("!document.querySelector('#toast').hidden"))coverage.add('toast');
  if(candidateMode){
    await evaluate("document.querySelector('button[data-page=\"Trade Journal\"]').click()");
    const found=await evaluate("(()=>{const rows=[...document.querySelectorAll('#journalScreen [data-jtrade]')].map(x=>x.dataset.jtrade);for(const id of rows){const row=[...document.querySelectorAll('#journalScreen [data-jtrade]')].find(x=>x.dataset.jtrade===id);if(!row)continue;row.click();document.querySelector('#journalScreen .jd-tabs [data-jtab=\"chart\"]')?.click();if(document.querySelector('#priceChartSvg'))return true;document.querySelector('#journalScreen [data-jclose]')?.click()}return false})()");
    if(found){
      await evaluate("document.querySelector('#priceChartSvg').focus()");
      await press('Home','Home',36);
      const first=await evaluate("document.querySelector('.ux32-chart-cursor')?.textContent.includes('Mum 1 / 40')===true");
      await press('ArrowRight','ArrowRight',39);
      const second=await evaluate("document.querySelector('.ux32-chart-cursor')?.textContent.includes('Mum 2 / 40')===true");
      await press('End','End',35);
      const last=await evaluate("document.querySelector('.ux32-chart-cursor')?.textContent.includes('Mum 40 / 40')===true");
      await press('Escape','Escape',27);
      const reset=await evaluate("document.querySelector('#crosshair')?.getAttribute('visibility')==='hidden'");
      const table=await evaluate("document.querySelectorAll('.ux32-chart-data tbody tr').length===40&&document.querySelector('.ux32-chart-data table')?.getAttribute('aria-label').includes('gerçek fiyat değil')");
      status('synthetic_chart_keyboard_table',first&&second&&last&&reset&&table,{first,second,last,reset,table});
    }else status('synthetic_chart_keyboard_table',false,{reason:'synthetic chart not found'});
  }
  for(const id of selectors.map(x=>x[0]))if(!coverage.has(id))finding('component_not_observed',id);
  // Live loading/stale/error data sources not implemented in V0.31: don't claim integration.
  finding('actual_loading_stale_error','NOT_PROVEN: real integration UIX-007; V0.32 synthetic specimen tested separately');
  finding('visual_reference','Screenshots captured and hashed; synthetic dashboard JPEG review samples logged; no reviewed golden image set or image-diff approval');
  finding('playwright','R43 remains CANDIDATE; native CDP diagnostic, not Playwright acceptance');
  if(deliveryError)throw Error('CDP request isolation failed: '+deliveryError);
  if(fulfilled!==1)throw Error('unexpected prototype document delivery count: '+fulfilled);
  for(const e of runtimeErrors)finding('runtime_exception',e);
  const times=matrix.flatMap(x=>x.domSwitchMs).sort((a,b)=>a-b);
  const summary={version:candidateMode?'0.32':'0.31',sourceSha256:hash(bytes),baseSha256:hash(original),browser:version.product,protocol:version.protocolVersion,renderCases:times.length,viewports:[320,390,820,1440],themes:Object.keys(tokens.theme_names),screenshots:screenshots.length,
    domSwitchP50Ms:times[Math.floor(times.length*.5)],domSwitchP95Ms:times[Math.floor(times.length*.95)],host:'UNKNOWN',coverage:[...coverage].sort(),findingCount:findings.length,acceptance:'NOT_ACCEPTED'};
  // Frozen, proposed V0.32 golden hashes: identical bytes in two independent CI runs.
  // No automatic rebaseline, tolerance, screenshot approval, or browser-version bypass.
  if(candidateMode){
    const g=json('docs/v6/UXF-006-V032-GOLDEN-CANDIDATE.json');
    const key=x=>[x.theme,x.width,x.screen].join(':');
    const compare=(expected,actual)=>{
      const a=new Map(expected.map(x=>[key(x),x])),b=new Map(actual.map(x=>[key(x),x]));
      if(a.size!==expected.length||b.size!==actual.length)throw Error('duplicate golden case');
      return [...new Set([...a.keys(),...b.keys()])].filter(k=>{
        const x=a.get(k),y=b.get(k);
        return !x||!y||x.sha256!==y.sha256||JSON.stringify(x.pixels)!==JSON.stringify(y.pixels);
      });
    };
    if(g.screenshots.length!==40||screenshots.length!==40)throw Error('golden matrix size');
    // Negative checks exercise the same matcher; no silent missing/extra case or modified image.
    const first=g.screenshots[0],modified={...first,sha256:'0'.repeat(64)};
    if(compare([first],[first]).length!==0||compare([first],[modified]).length!==1||
       compare([first],[]).length!==1||compare([],[first]).length!==1)throw Error('golden matcher self-test');
    const identity=g.source_sha256===summary.sourceSha256&&g.base_sha256===summary.baseSha256&&
      g.browser===summary.browser&&g.protocol===summary.protocol&&g.viewport_height===900&&g.device_scale_factor===1;
    const mismatches=compare(g.screenshots,screenshots);
    console.log(logPrefix+' GOLDEN CANDIDATE '+JSON.stringify({identity,matched:40-mismatches.length,total:40,mismatches,approved:false,method:'exact PNG SHA-256',negativeChecks:3}));
    if(!identity||mismatches.length)throw Error('golden candidate changed; explicit review and controlled rebaseline required');
  }
  console.log(logPrefix+' BROWSER SUMMARY '+JSON.stringify(summary));
  console.log(logPrefix+' TOKEN REVIEW '+JSON.stringify(contrastTokens.filter(x=>x.ratio<x.minimum)));
  console.log(logPrefix+' STATE CHECKS '+JSON.stringify(stateChecks));
  for(const m of matrix)console.log(logPrefix+' MATRIX '+JSON.stringify({...m,domSwitchMs:undefined}));
  for(const s of screenshots)console.log(logPrefix+' SCREENSHOT '+JSON.stringify(s));
  for(const f of findings)console.log(logPrefix+' FINDING '+JSON.stringify(f));
  console.log(logPrefix+' diagnostic execution complete; findings require review, no DONE or WCAG claim.');
} finally {
  if(ws?.readyState===WebSocket.OPEN){try{await cdp('Browser.close')}catch{}ws.close()}
  if(proc&&!proc.killed)proc.kill();
  server.closeAllConnections();await new Promise(r=>server.close(r));
  for(let i=0;i<5;i++){try{rmSync(profile,{recursive:true,force:true});break}catch{await delay(200)}}
}
