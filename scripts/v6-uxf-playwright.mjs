// V6-UXF-006: actual Playwright browser/API acceptance, existing Chrome, PNG only.
// This test never installs a package, downloads a browser, contacts a live API, or uses WebP.
import { readFileSync, existsSync } from 'node:fs';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { buildCandidate } from './v6-uxf-build-candidate.mjs';
import { screens, scan } from './v6-uxf-scan.mjs';
import { referenceTime, freezeReferenceClock } from './v6-uxf-clock.mjs';

const need=(v,m)=>{if(!v)throw Error(m)};
const root=resolve(import.meta.dirname,'..'), pkgRoot=process.argv[2];
need(process.env.GITHUB_ACTIONS==='true'&&pkgRoot,'isolated CI only');
// Node's own Undici HTTP parser uses bundled llhttp WASM. Preserve the trusted
// CI Node runtime; exclude and guard the unverified Playwright WebP codec only.
need(typeof WebAssembly==='object','Node built-in HTTP parser runtime unavailable');
need(!existsSync(join(pkgRoot,'lib/webp_codec.wasm')),'excluded native artifact present');
let codecRead=0;
const originalRead=fs.readFileSync;
fs.readFileSync=function(path,...args){
  if(String(path).toLowerCase().includes('webp_codec.wasm')){codecRead++;throw Error('native codec is prohibited')}
  return originalRead.call(this,path,...args);
};
syncBuiltinESMExports();
const { chromium }=await import(pathToFileURL(join(pkgRoot,'index.mjs')).href);
const hash=b=>createHash('sha256').update(b).digest('hex');
const json=p=>JSON.parse(readFileSync(join(root,p),'utf8'));
const gold=json('docs/v6/UXF-006-V032-GOLDEN-CANDIDATE.json');
const manifest=json('design/v6/v0.31/MANIFEST.json'),tokens=json('docs/v6/UXF-002-TOKENS.json');
const original=execFileSync('git',['show','HEAD:design/v6/v0.31/prototype.html'],{cwd:root,maxBuffer:2*1024*1024});
need(hash(original)===gold.base_sha256,'approved source hash');
const bytes=buildCandidate(original);
need(hash(bytes)===gold.source_sha256,'candidate source hash');
const paths=process.platform==='win32'?[...[process.env.ProgramFiles,process.env['ProgramFiles(x86)']].filter(Boolean).flatMap(p=>[join(p,'Google','Chrome','Application','chrome.exe'),join(p,'Microsoft','Edge','Application','msedge.exe')])]:['/usr/bin/chromium','/usr/bin/google-chrome'];
const executablePath=paths.find(existsSync);need(executablePath,'preinstalled Chrome required');
const sourceUrl='http://127.0.0.1:12777/prototype.html';
const headers={'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'"};
const states=[],matrix=[],images=[],coverage=new Set(),times=[],errors=[];
const state=(id,ok)=>{states.push({id,ok:!!ok});need(ok,'Playwright state failed: '+id)};
const browser=await chromium.launch({executablePath,headless:true,args:['--disable-gpu','--disable-background-networking','--disable-component-update','--disable-sync','--disable-extensions','--disable-default-apps','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1']});
let fulfilled=0,blocked=0;
try{
  const context=await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:1,serviceWorkers:'block'});
  await context.addInitScript(freezeReferenceClock,referenceTime);
  await context.route('**/*',async route=>{
    const r=route.request();
    if(r.url()===sourceUrl&&r.method()==='GET'&&r.resourceType()==='document'){
      await route.fulfill({status:200,headers,body:bytes});fulfilled++;
    }else{blocked++;await route.abort('blockedbyclient')}
  });
  const page=await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.message.slice(0,180)));
  await page.goto(sourceUrl,{waitUntil:'load'});
  need(await page.evaluate(()=>new Date().toISOString())===referenceTime,'reference clock not applied');
  await page.waitForFunction(()=>document.querySelectorAll('#nav .navitem').length>0&&document.querySelector('#stLockOverlay')?.hidden===true&&document.querySelector('#stAppShell')?.inert===false&&!!document.querySelector('#preview')&&!document.querySelector('#previewBootError:not([hidden])'));
  need(await page.title()==='MemoBot Design Studio — V0.32'&&fulfilled===1,'verified prototype delivery');
  const pairs=tokens.contrast_pairs.map(p=>({...p,fg:({focus_on_canvas:'--ux32-focus',quant_good_on_panel:'--ux32-good',quant_warn_on_panel:'--ux32-warn',quant_bad_on_panel:'--ux32-bad'})[p.id]??p.fg}));
  const selectors=tokens.components.map(x=>[x.id,x.selector]);
  for(const theme of Object.keys(tokens.theme_names)){
    for(const width of [320,390,820,1440]){
      await page.setViewportSize({width,height:900});
      const r=await page.evaluate(scan,{theme,width,screens,selectors,allViews:manifest.main_views,pairs});
      for(const id of r.seen)coverage.add(id);
      for(const v of r.result){
        need(v.visible.length===1&&v.visible[0]===v.expected&&v.tabOK,'navigation '+theme+'/'+width+'/'+v.name);
        need(v.scroll.document<=width+1&&v.scroll.screen<=v.scroll.client+1,'overflow '+theme+'/'+width+'/'+v.name);
        times.push(v.ms);
      }
      need(r.result.length===26&&r.contrastFailures===0,'computed contrast '+theme+'/'+width);
      need(r.tokenResult.length===9&&r.tokenResult.every(x=>x.ratio>=x.minimum),'token contrast '+theme);
      need(r.shellEvidence.every(x=>x.ratio!==null&&x.ratio>=x.minimum)&&new Set(r.shellEvidence.filter(x=>x.scenario.startsWith('regime_')).map(x=>x.classes)).size===3,'persistent chrome '+theme+'/'+width);
      const ok=await page.evaluate(()=>{
        document.querySelector('button[data-page="Genel Bakış"]').click();
        const d=document.querySelector('.ux32-state-demo');if(!d)return false;
        d.open=true;const p=d.querySelector('.ux32-state-panel');
        const result=['loading','empty','stale','error','unknown'].every(k=>{
          const b=d.querySelector('[data-ux32state="'+k+'"]');b.click();
          return p.dataset.state===k&&p.getAttribute('role')==='status'&&p.getAttribute('aria-live')==='polite'&&p.getAttribute('aria-busy')===String(k==='loading')&&b.getAttribute('aria-pressed')==='true'&&d.querySelectorAll('[aria-pressed=true]').length===1&&p.innerText.includes('ÖRNEK:')&&p.scrollWidth<=p.clientWidth+1;
        });
        d.open=false;document.querySelector('button[data-page="Model Registry"]').click();return result;
      });
      state('synthetic_states_'+theme+'_'+width,ok);
      matrix.push({theme,width,views:r.result.length,measuredContrastPairs:r.samples,excluded:r.excluded,failures:r.contrastFailures});
      for(const screen of ['quant_registry','dashboard']){
        if(screen==='dashboard')await page.evaluate(()=>document.querySelector('button[data-page="Ana Sayfa"]').click());
        const b=await page.screenshot({type:'png',fullPage:false});
        need(b.toString('hex',0,8)==='89504e470d0a1a0a'&&b.readUInt32BE(16)===width&&b.readUInt32BE(20)===900,'PNG dimensions');
        images.push({theme,width,screen,sha256:hash(b)});
      }
    }
  }
  await page.setViewportSize({width:1440,height:900});
  await page.evaluate(()=>{document.querySelector('button[data-page="Ana Sayfa"]').click();document.querySelector('[data-action="search"]').focus();});
  await page.locator('[data-action="search"]').click();
  state('modal_open',await page.evaluate(()=>!document.querySelector('#dialog').hidden&&document.activeElement.id==='searchInput'));
  let modalEscapes=0;for(let i=0;i<36;i++){await page.keyboard.press('Tab');if(!await page.evaluate(()=>document.querySelector('#dialog').contains(document.activeElement)))modalEscapes++}
  await page.keyboard.press('Escape');
  state('modal_keyboard',modalEscapes===0&&await page.evaluate(()=>document.querySelector('#dialog').hidden&&document.activeElement.matches('[data-action="search"]')));
  await page.setViewportSize({width:390,height:900});
  await page.locator('#mobilemenu').focus();await page.locator('#mobilemenu').click();
  state('drawer_open',await page.evaluate(()=>document.querySelector('#preview').classList.contains('drawer-open')));
  let drawerEscapes=0;for(let i=0;i<40;i++){await page.keyboard.press('Tab');if(!await page.evaluate(()=>document.querySelector('#sidebar').contains(document.activeElement)||document.activeElement.id==='drawerback'))drawerEscapes++}
  await page.keyboard.press('Escape');
  state('drawer_keyboard',drawerEscapes===0&&await page.evaluate(()=>!document.querySelector('#preview').classList.contains('drawer-open')&&document.activeElement.id==='mobilemenu'));
  await page.setViewportSize({width:1440,height:900});
  await page.evaluate(()=>{document.querySelector('button[data-page="Kontrol"]').click();document.querySelector('[data-cmscenario="incident"]').click()});
  state('demo_incident',await page.evaluate(()=>document.querySelector('#controlScreen').innerText.includes('ÖRNEK SENARYO')));
  await page.emulateMedia({reducedMotion:'reduce'});
  state('reduced_motion',await page.evaluate(()=>matchMedia('(prefers-reduced-motion: reduce)').matches&&[...document.querySelectorAll('#controlScreen .cm-edge')].every(e=>getComputedStyle(e).animationName==='none'||parseFloat(getComputedStyle(e).animationDuration)===0)));
  await page.evaluate(()=>{document.querySelector('[data-cmscenario="offline"]').click();document.querySelector('button[data-page="Faktörler"]').click();const e=document.querySelector('#qlSearch');e.value='NO_MATCH_UXF_006';e.dispatchEvent(new Event('input',{bubbles:true}));});
  const empty=await page.evaluate(()=>document.querySelector('#quantScreen').innerText.includes('Eşleşen faktör yok')&&!!document.querySelector('#quantScreen .ql-empty')?.getClientRects().length);
  state('empty',empty);if(empty)coverage.add('empty');
  await page.evaluate(()=>{document.querySelector('button[data-page="Ana Sayfa"]').click();document.querySelector('[data-action="refresh"]').click()});
  if(await page.evaluate(()=>!document.querySelector('#toast').hidden))coverage.add('toast');
  coverage.add('modal');coverage.add('drawer');
  await page.evaluate(()=>document.querySelector('button[data-page="Trade Journal"]').click());
  const found=await page.evaluate(()=>{
    for(const id of [...document.querySelectorAll('#journalScreen [data-jtrade]')].map(x=>x.dataset.jtrade)){
      const row=[...document.querySelectorAll('#journalScreen [data-jtrade]')].find(x=>x.dataset.jtrade===id);if(!row)continue;
      row.click();document.querySelector('#journalScreen .jd-tabs [data-jtab="chart"]')?.click();
      if(document.querySelector('#priceChartSvg'))return true;
      document.querySelector('#journalScreen [data-jclose]')?.click();
    }return false;
  });
  need(found,'chart fixture');
  await page.locator('#priceChartSvg').focus();
  await page.keyboard.press('Home');const first=await page.evaluate(()=>document.querySelector('.ux32-chart-cursor')?.textContent.includes('Mum 1 / 40')===true);
  await page.keyboard.press('ArrowRight');const second=await page.evaluate(()=>document.querySelector('.ux32-chart-cursor')?.textContent.includes('Mum 2 / 40')===true);
  await page.keyboard.press('End');const last=await page.evaluate(()=>document.querySelector('.ux32-chart-cursor')?.textContent.includes('Mum 40 / 40')===true);
  await page.keyboard.press('Escape');const reset=await page.evaluate(()=>document.querySelector('#crosshair')?.getAttribute('visibility')==='hidden');
  const table=await page.evaluate(()=>document.querySelectorAll('.ux32-chart-data tbody tr').length===40&&document.querySelector('.ux32-chart-data table')?.getAttribute('aria-label').includes('gerçek fiyat değil'));
  state('chart_keyboard_table',first&&second&&last&&reset&&table);
  need(selectors.every(([id])=>coverage.has(id)),'component coverage '+JSON.stringify([...coverage]));
  need(matrix.length===20&&times.length===520&&images.length===40&&fulfilled===1&&errors.length===0,'matrix, isolation or runtime errors '+JSON.stringify(errors));
  times.sort((a,b)=>a-b);
  await context.close();
  await browser.close();
  need(codecRead===0&&!existsSync(join(pkgRoot,'lib/webp_codec.wasm')),'excluded native codec attempted or present');
  console.log('R43 PLAYWRIGHT ACCEPTANCE '+JSON.stringify({status:'PASS_SCOPED_PROTOTYPE',version:'1.66.0',candidateSha256:hash(bytes),browser:browser.version(),renderCases:times.length,matrix,images,states,components:[...coverage].sort(),domSwitchP50Ms:times[Math.floor(times.length*.5)],domSwitchP95Ms:times[Math.floor(times.length*.95)],nativeCodecExecuted:false,nodeBuiltinWasmEnabled:true,codecRead,fulfilled,blocked,host:'UNKNOWN',ownerVisualApproval:'PENDING',runtime:'NOT_IMPLEMENTED'}));
}finally{await browser.close().catch(()=>{});}
