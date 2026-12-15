// Derived design candidate only. V0.31/V0.32 and accepted golden remain immutable.
import { readFileSync,writeFileSync } from 'node:fs';
import { resolve,join } from 'node:path';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { execFileSync } from 'node:child_process';
import { buildCandidate } from './v6-uxf-build-candidate.mjs';
const root=resolve(import.meta.dirname,'..'),dir=join(root,'design/v6/v0.33');
const hash=b=>createHash('sha256').update(b).digest('hex');
const need=(ok,msg)=>{if(!ok)throw Error(msg)};
const manifest=JSON.parse(readFileSync(join(dir,'MANIFEST.json'),'utf8'));
// The accepted V0.32 CI source includes Windows CRLF in its overlays.
const readOverlay=path=>readFileSync(path,'utf8').replace(/\r?\n/g,'\r\n');
const js=readOverlay(join(dir,'superboard.js')),css=readOverlay(join(dir,'superboard.css'));
export function buildSuperboard(original){
  const base=buildCandidate(original,readOverlay);
  need(hash(base)===manifest.base_sha256,'approved V0.32 source mismatch');
  need(!/<\/script/i.test(js)&&!/<\/style/i.test(css),'unsafe closing tag');
  let h=base.toString('utf8');
  const replace=(a,b)=>{need(h.split(a).length===2,'source anchor '+a);h=h.replace(a,b)};
  replace('<title>MemoBot Design Studio — V0.32</title>','<title>MemoBot Design Studio — V0.33</title>');
  replace('V0.32 · DEMO · erişilebilirlik önerisi','V0.33 · DEMO · Superboard önerisi');
  replace('GENEL BAKIŞ · V0.32','GENEL BAKIŞ · V0.33');
  replace('function renderJournal(){',js+'\nfunction renderJournal(){');
  replace("['review','REVIEW & NOTES']","['review',uxf033Eligible(t)?'SUPERBOARD':'REVIEW & NOTES']");
  replace("journalTab==='chart'?tradeChartPanel(t):journalReview(t)","journalTab==='chart'?tradeChartPanel(t):uxf033Eligible(t)?uxf033Superboard(t):journalReview(t)");
  replace("openJournal(t.id,t.quoteUnknown?'overview':'chart',true)","openJournal(t.id,(uxf033Eligible(t)||t.quoteUnknown)?'overview':'chart',true)");
  replace("openJournal(current+'-open-'+d.open,'chart',true)","openJournal(current+'-open-'+d.open,current==='opt'?'chart':'overview',true)");
  replace('</style></head>','</style><style id="uxf033-superboard">'+css+'</style></head>');
  return Buffer.from(h,'utf8');
}
if(process.argv.includes('--check')||process.argv.includes('--write-preview')){
  // Read immutable git blob, not the Windows autocrlf checkout.
  const original=execFileSync('git',['show','HEAD:design/v6/v0.31/prototype.html'],{cwd:root,maxBuffer:2*1024*1024});
  const output=buildSuperboard(original);
  if(process.argv.includes('--check')){
    const archived=execFileSync('git',['show','HEAD:'+manifest.archive.path],{cwd:root,maxBuffer:2*1024*1024});
    need(archived.length===manifest.archive.bytes&&hash(archived)===manifest.archive.sha256&&archived.equals(output),'accepted V0.33 archive mismatch');
    console.log('V0.33 accepted archive byte equality PASS '+hash(archived));
    const escape=v=>String(v).replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
    const ctx={jEsc:escape,nativeCurrency:t=>t.k==='bist'?'₺':'$',num:(n,d)=>Number(n).toFixed(d),stopPrice:t=>t.planStop,targetPrice:t=>t.planTarget,jStrategy:()=> 'Demo Strategy',jdPreview:()=>'<button data-jtab="chart">Chart</button>',journalReview:()=>'<div>LEGACY REVIEW</div>',marketNames:{bist:'BIST',us:'US'},sideLabel:t=>t.side,atSource:()=> 'DEMO'};
    runInNewContext(js,ctx,{timeout:1000});
    const t={isOpen:true,k:'bist',source:'manual-confirmed-demo',ticker:'THYAO',side:'long',entry:300,last:312,planStop:290,planTarget:330,remaining:3};
    const us={...t,k:'us',source:'bot-demo',ticker:'MSFT',side:'short',entry:400,last:404,planStop:405,planTarget:385};
    const manual={...t,source:'manual-user',signalId:'demo-signal',quoteUnknown:true,strategy:'<script>fixture'};
    need(ctx.uxf033Eligible(t)&&ctx.uxf033Eligible(us)&&ctx.uxf033Eligible(manual),'eligible fixtures');
    for(const n of [{...t,isOpen:false},{...t,k:'opt'},{...t,source:'manual-user',signalId:null},{...t,source:'manual-user',signalId:' '},{...t,source:'unknown'}])need(!ctx.uxf033Eligible(n)&&ctx.uxf033Superboard(n)==='<div>LEGACY REVIEW</div>','scope / legacy');
    const a=ctx.uxf033Superboard(t),b=ctx.uxf033Superboard(us),c=ctx.uxf033Superboard(manual);
    need(a.includes('THYAO')&&a.includes('312.00 ₺')&&a.includes('3.00R')&&a.includes('LEGACY REVIEW')&&a.includes('VERİ YOK'),'BIST');
    need(b.includes('MSFT')&&!b.includes('THYAO')&&b.includes('3.00R'),'US short isolation');
    need(!c.includes('312.00 ₺')&&!c.includes('<script>fixture')&&c.includes('&lt;script&gt;fixture')&&c.includes('Fiyat geçmişi yok.'),'unknown quote / escape');
    need(!ctx.uxf033Superboard({...t,planStop:310}).includes('3.00R'),'invalid plan cannot show R/R');
    const html=output.toString('utf8');
    need(html.includes("uxf033Eligible(t)?'SUPERBOARD':'REVIEW & NOTES'")&&html.includes('id="uxf033-superboard"'),'integration');
    console.log('V0.33 Superboard build and scoped fixture checks PASS; source '+hash(output)+'; browser/runtime NOT VERIFIED');
  }
  if(process.argv.includes('--write-preview')){
    const out=process.argv[process.argv.indexOf('--write-preview')+1];
    need(out&&resolve(out).endsWith('memobot-v0.33-preview.html'),'explicit isolated preview filename required');
    writeFileSync(resolve(out),output,{flag:'wx'});
    console.log('V0.33 preview '+hash(output));
  }
}
