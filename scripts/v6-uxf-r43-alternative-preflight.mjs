// Read-only R43 alternative package inventory; never installs/extracts/executes the tarball.
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

const identity={name:'playwright-core',version:'1.61.1'};
const need=(ok,msg)=>{if(!ok)throw Error(msg)};
const fetchExact=async(url,opts={})=>{
  const r=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(30000),...opts});
  need(r.ok,'HTTP '+r.status);return r;
};
const sha256=b=>createHash('sha256').update(b).digest('hex');
const expected=new Map([['package/lib/serverRegistry.js.LICENSE',10],['package/lib/utilsBundle.js.LICENSE',80]]);
const identityPattern=/^((?:@[a-z0-9._-]+\/)?[a-z0-9._-]+)@(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)$/;
function parseNotice(content,path,min){
  const text=content.toString('utf8').replace(/\r\n/g,'\n');
  const header=text.split('\n%% ')[0];
  const keys=[...header.matchAll(/^- (\S+)(?: \([^\n]*\))?$/gm)].map(m=>m[1]);
  const begin=[...text.matchAll(/^%% (\S+) NOTICES AND INFORMATION BEGIN HERE$/gm)].map(m=>m[1]);
  const end=[...text.matchAll(/^END OF (\S+) NOTICES AND INFORMATION$/gm)].map(m=>m[1]);
  const count=Number(text.match(/^Total Packages: (\d+)$/m)?.[1]);
  need(Number.isSafeInteger(count)&&count>=min&&keys.length===count&&new Set(keys).size===count,'notice header/count mismatch: '+path);
  need(JSON.stringify(keys)===JSON.stringify(begin)&&JSON.stringify(keys)===JSON.stringify(end),'notice section coverage: '+path);
  const missingText=text.includes('(no license text found;');
  const identities=keys.map(k=>{const m=k.match(identityPattern);need(m,'non-exact npm identity in notice');return {name:m[1],version:m[2]}});
  return {path,sha256:sha256(content),bytes:content.length,count,missingText,identities};
}
try{
  const metadata=await (await fetchExact('https://registry.npmjs.org/playwright-core/1.61.1')).json();
  const verifyManifest=p=>{
    need(p?.name===identity.name&&p.version===identity.version&&p.license==='Apache-2.0','manifest identity/license');
    need(p.repository?.url?.includes('github.com/microsoft/playwright'),'upstream repository');
    for(const k of ['dependencies','optionalDependencies','peerDependencies','bundledDependencies','bundleDependencies'])need(!Object.keys(p[k]??{}).length,'unexpected dependency '+k);
    for(const k of ['preinstall','install','postinstall'])need(!p.scripts?.[k],'unexpected lifecycle '+k);
  };
  verifyManifest(metadata);
  const dist=metadata.dist;
  need(dist?.tarball==='https://registry.npmjs.org/playwright-core/-/playwright-core-1.61.1.tgz'&&/^sha512-[A-Za-z0-9+/=]+$/.test(dist.integrity),'registry artifact identity');
  const response=await fetchExact(dist.tarball), tgz=Buffer.from(await response.arrayBuffer());
  need(tgz.length>0&&tgz.length<=64*1024*1024,'tarball size');
  need('sha512-'+createHash('sha512').update(tgz).digest('base64')===dist.integrity,'registry SHA-512 mismatch');
  const tar=gunzipSync(tgz,{maxOutputLength:128*1024*1024});
  const seen=new Set(),native=[],sidecars=[];
  let pkg,license,notice,files=0;
  for(let pos=0;pos+512<=tar.length;){
    const h=tar.subarray(pos,pos+512);if(h.every(x=>x===0))break;
    const field=(a,b)=>h.subarray(a,b).toString('utf8').split('\0')[0];
    const path=field(345,500)?field(345,500)+'/'+field(0,100):field(0,100);
    const size=parseInt(field(124,136).trim(),8),type=field(156,157);
    need(Number.isSafeInteger(size)&&size>=0&&pos+512+size<=tar.length,'archive bounds');
    need(path.startsWith('package/')&&!path.includes('\\')&&!path.split('/').includes('..'),'archive path');
    need(['','0','5'].includes(type)&&!seen.has(path),'archive type/duplicate');
    seen.add(path);files++;
    const content=tar.subarray(pos+512,pos+512+size);
    if(path==='package/package.json')pkg=JSON.parse(content.toString('utf8'));
    if(path==='package/LICENSE')license=content.toString('utf8');
    if(path==='package/ThirdPartyNotices.txt')notice=content.toString('utf8');
    if(/(?:\.wasm|\.node|\.dll|\.exe|\.so|\.dylib)$/i.test(path)||/webp_codec/i.test(path))native.push({path,bytes:size,sha256:sha256(content)});
    if(/\/lib\/.*\.LICENSE$/i.test(path)){
      need(expected.has(path),'unexpected bundled license: '+path);
      sidecars.push(parseNotice(content,path,expected.get(path)));
    }
    pos+=512+Math.ceil(size/512)*512;
  }
  verifyManifest(pkg);
  need(license?.includes('Apache License')&&license.includes('Version 2.0'),'license text');
  need(notice?.includes('sidecar')&&notice.includes('npm package'),'third party notice');
  need(sidecars.length===expected.size&&[...expected.keys()].every(p=>sidecars.some(s=>s.path===p)),'sidecar set');
  const all=[identity,...sidecars.flatMap(s=>s.identities)];
  const unique=[...new Map(all.map(x=>[x.name+'@'+x.version,x])).values()];
  need(unique.length<=250,'unexpected public identity count');
  const queries=unique.map(x=>({package:{ecosystem:'npm',name:x.name},version:x.version}));
  const batch=await (await fetchExact('https://api.osv.dev/v1/querybatch',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({queries})})).json();
  need(Array.isArray(batch.results)&&batch.results.length===queries.length,'OSV response coverage');
  const hits=batch.results.flatMap((x,i)=>(x.vulns??[]).map(v=>({...unique[i],id:v.id})));
  console.log('R43 ALTERNATIVE INVENTORY '+JSON.stringify({...identity,integrity:dist.integrity,tarball:dist.tarball,bytes:tgz.length,files,license:pkg.license,sidecars,native,queries:unique.length,results:batch.results.length,hits,installed:false,executed:false,status:'REVIEW_REQUIRED'}));
  // This is a discovery check, not a trust root. Exact digest, native inventory,
  // license texts, advisories and explicit pin approval must be reviewed separately.
  console.log('R43 ALTERNATIVE PREFLIGHT '+JSON.stringify({status:hits.length||native.length||sidecars.some(s=>s.missingText)?'FINDINGS_REVIEW':'INVENTORY_READY_FOR_REVIEW',installed:false,executed:false,securityClearance:false}));
}catch(error){
  console.log('R43 ALTERNATIVE PREFLIGHT '+JSON.stringify({status:'NOT_CLEARED',reason:String(error.message).slice(0,300),installed:false,executed:false,securityClearance:false}));
}
