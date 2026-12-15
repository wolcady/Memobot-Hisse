// Deterministic, reviewed-source-derived V0.32 proposal. No original file writes.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
const root=resolve(import.meta.dirname,'..');
const digest=b=>createHash('sha256').update(b).digest('hex');
export function buildCandidate(original, readOverlay=path=>readFileSync(path,'utf8')){
  const manifest=JSON.parse(readFileSync(join(root,'design/v6/v0.32/MANIFEST.json'),'utf8'));
  if(digest(original)!==manifest.base_sha256||original.length!==manifest.base_bytes)throw Error('V0.31 source mismatch');
  const css=readOverlay(join(root,'design/v6/v0.32/accessibility.css'));
  const js=readOverlay(join(root,'design/v6/v0.32/accessibility.js'));
  if(/<\/style/i.test(css)||/<\/script/i.test(js))throw Error('unsafe embedded closing tag');
  let h=original.toString('utf8');
  const replace=(a,b)=>{if(h.split(a).length!==2)throw Error('unexpected source anchor '+a);h=h.replace(a,b)};
  replace('<title>MemoBot Design Studio — V0.31</title>','<title>MemoBot Design Studio — V0.32</title>');
  replace('V0.31 · DEMO işlemler · Canlı bağlantı yok','V0.32 · DEMO · erişilebilirlik önerisi');
  const chart=readOverlay(join(root,'design/v6/v0.32/chart-accessibility.js'));
  if(/<\/script/i.test(chart))throw Error('unsafe chart script');
  replace('function bindChart(t){',chart+'\nfunction bindChart(t){');
  replace('ohlc(a.at(-1));svg.addEventListener(\'pointermove\'', 'ohlc(a.at(-1));uxf032ChartAccessibility(svg,a,ohlc,snapY);svg.addEventListener(\'pointermove\'');
  const state=readOverlay(join(root,'design/v6/v0.32/state-accessibility.js'));
  if(/<\/script/i.test(state))throw Error('unsafe state script');
  replace('function renderQuantLab(){',state+'\nfunction renderQuantLab(){');
  replace('+render[qlTab]()}','+render[qlTab]();if(qlTab===\'overview\')uxf032States($(\'quantScreen\'))}');
  replace('GENEL BAKIŞ · V0.31','GENEL BAKIŞ · V0.32');
  replace('</style></head>','</style><style id="uxf032-a11y">'+css+'</style></head>');
  replace('</body></html>','<script id="uxf032-drawer">'+js+'</script></body></html>');
  return Buffer.from(h,'utf8');
}
if(process.argv.includes('--write-preview')){
  const i=process.argv.indexOf('--write-preview'),out=process.argv[i+1];
  if(!out||!resolve(out).endsWith('memobot-v0.32-preview.html'))throw Error('explicit isolated preview filename required');
  const base=readFileSync(join(root,'design/v6/v0.31/prototype.html'));
  const candidate=buildCandidate(base);writeFileSync(resolve(out),candidate,{flag:'wx'});
  console.log('V0.32 candidate '+digest(candidate));
}
