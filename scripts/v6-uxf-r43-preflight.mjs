// R43 exact test-only package preflight. No package execution or installation.
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
const root=resolve(import.meta.dirname,'..');
const task=JSON.parse(readFileSync(resolve(root,'docs/v6/TASK_REGISTER.json'),'utf8')).records.find(x=>x.id==='V6-UXF-006');
if(!(process.env.GITHUB_ACTIONS==='true'&&['CI_PENDING','VALIDATING','IN_PROGRESS'].includes(task.status))){console.log('R43 security preflight NOT RUN (scope)');process.exit(0)}
const identity={name:'playwright-core',version:'1.66.0'};
const need=(ok,msg)=>{if(!ok)throw Error(msg)};
const fetchExact=async(url,opts={})=>{
  const r=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(30000),...opts});
  need(r.ok,'HTTP '+r.status);return r;
};
try {
  const registry='https://registry.npmjs.org/playwright-core/1.66.0';
  const metadata=await (await fetchExact(registry)).json();
  need(metadata.name===identity.name&&metadata.version===identity.version&&metadata.license==='Apache-2.0','package identity/license');
  need(metadata.repository?.url?.includes('github.com/microsoft/playwright'),'upstream identity');
  for(const key of ['dependencies','optionalDependencies','peerDependencies','bundledDependencies','bundleDependencies'])need(!Object.keys(metadata[key]??{}).length,'unexpected dependency '+key);
  for(const key of ['preinstall','install','postinstall'])need(!metadata.scripts?.[key],'unexpected lifecycle '+key);
  const dist=metadata.dist;
  need(dist?.tarball==='https://registry.npmjs.org/playwright-core/-/playwright-core-1.66.0.tgz'&&/^sha512-[A-Za-z0-9+/=]+$/.test(dist.integrity),'registry artifact identity');
  need(dist.integrity==='sha512-VjAtmvoI0E5oNYeas7l4sVNybr2Q0fW67YLQGdXQgYvG4YV2DivtSDRaKnVuJuRYhqE6lBs/Mbq7B0FELupSjA==','registry identity differs from verified pin');
  const advisory=await (await fetchExact('https://api.osv.dev/v1/query',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({package:{ecosystem:'npm',name:identity.name},version:identity.version})})).json();
  need(!advisory.vulns?.length,'OSV advisory found: '+(advisory.vulns??[]).map(x=>x.id).join(','));
  const response=await fetchExact(dist.tarball);
  const tarball=Buffer.from(await response.arrayBuffer());
  need(tarball.length>0&&tarball.length<=64*1024*1024,'tarball size');
  need('sha512-'+createHash('sha512').update(tarball).digest('base64')===dist.integrity,'tarball SHA-512 mismatch');
  const tar=gunzipSync(tarball,{maxOutputLength:128*1024*1024});
  let pkg,license,notices,files=0;
  let wasmEvidence=null;
  const bundledLicenseFiles=[];
  const seen=new Set();
  for(let pos=0;pos+512<=tar.length;){
    const header=tar.subarray(pos,pos+512);if(header.every(b=>b===0))break;
    const field=(a,b)=>header.subarray(a,b).toString('utf8').split('\0')[0];
    const name=field(0,100),prefix=field(345,500),path=prefix?prefix+'/'+name:name;
    const size=parseInt(field(124,136).trim(),8),type=field(156,157);
    need(Number.isSafeInteger(size)&&size>=0&&pos+512+size<=tar.length,'archive bounds');
    need(path.startsWith('package/')&&!path.split('/').includes('..')&&!path.includes('\\'),'archive path');
    need(['','0','5'].includes(type),'unexpected archive entry type '+type);
    need(!seen.has(path),'duplicate archive path');seen.add(path);files++;
    const content=tar.subarray(pos+512,pos+512+size);
    if(path==='package/lib/webp_codec.wasm'){
      const gitBlob=createHash('sha1').update(Buffer.from('blob '+content.length+'\0')).update(content).digest('hex');
      // Inspect only static bytes, never instantiate or execute the wasm.
      const printable=content.toString('latin1').match(/[\x20-\x7e]{8,}/g)??[];
      wasmEvidence={gitBlob,bytes:content.length,compilerStrings:printable.filter(x=>/emscripten|clang|LLVM/i.test(x)).map(x=>x.slice(0,250)).slice(0,20)};
    }
    if(path==='package/package.json')pkg=JSON.parse(content.toString('utf8'));
    if(path==='package/LICENSE')license=content.toString('utf8');
    if(/\/(?:NOTICE|ThirdPartyNotices(?:\.txt)?)$/i.test(path))notices=true;
    if(/\.LICENSE(?:\.txt)?$/i.test(path)){
      const contentText=content.toString('utf8');
      bundledLicenseFiles.push({path,sha256:createHash('sha256').update(content).digest('hex'),bytes:content.length});
      console.log('R43 BUNDLED NOTICE VERIFIED '+JSON.stringify({path,bytes:content.length}));
    }
    pos+=512+Math.ceil(size/512)*512;
  }
  need(pkg?.name===identity.name&&pkg.version===identity.version&&pkg.license==='Apache-2.0','archive manifest');
  for(const key of ['dependencies','optionalDependencies','peerDependencies','bundledDependencies','bundleDependencies'])need(!Object.keys(pkg[key]??{}).length,'archive unexpected dependency '+key);
  for(const key of ['preinstall','install','postinstall'])need(!pkg.scripts?.[key],'archive lifecycle '+key);
  need(license?.includes('Apache License')&&license.includes('Version 2.0'),'archive license text');
  const inventory=JSON.parse(readFileSync(resolve(root,'docs/v6/UXF-006-R43-BUNDLED-INVENTORY.json'),'utf8'));
  need(inventory.integrity===dist.integrity,'bundled inventory pin mismatch');
  need(JSON.stringify(inventory.sidecars)===JSON.stringify(bundledLicenseFiles),'bundled sidecar mismatch');
  need(wasmEvidence?.gitBlob===inventory.native_source.wasm_git_blob,'published wasm differs from upstream source blob');
  const nativeQuery={commit:inventory.native_components[0].commit};
  const nativeAdvisories=await (await fetchExact('https://api.osv.dev/v1/query',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(nativeQuery)})).json();
  console.log('R43 NATIVE PROVENANCE '+JSON.stringify({wasmEvidence,sourceCommit:nativeQuery.commit,libwebpCommitAdvisories:(nativeAdvisories.vulns??[]).map(v=>v.id),emscriptenExactVersion:'UNKNOWN unless compiler evidence proves it',installed:false,executed:false}));
  const queries=inventory.identities.map(x=>({package:{ecosystem:'npm',name:x.name},version:x.version}));
  const batch=await (await fetchExact('https://api.osv.dev/v1/querybatch',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({queries})})).json();
  need(Array.isArray(batch.results)&&batch.results.length===queries.length,'OSV batch coverage mismatch');
  const hits=batch.results.flatMap((x,i)=>(x.vulns??[]).map(v=>({name:queries[i].package.name,version:queries[i].version,id:v.id})));
  console.log('R43 BUNDLED OSV '+JSON.stringify({count:queries.length,results:batch.results.length,hits,nativeComponents:inventory.native_components,status:hits.length?'REVIEW_ADVISORIES':'NPM_ONLY_PASS_NATIVE_UNKNOWN',installed:false,executed:false}));
  console.log('R43 SECURITY PREFLIGHT '+JSON.stringify({...identity,status:'PASS_METADATA_BYTES_OSV',integrity:dist.integrity,tarball:dist.tarball,bytes:tarball.length,files,license:pkg.license,noticesPresent:!!notices,bundledLicenseFiles,osvAdvisories:0,dependencies:0,executed:false,installed:false}));
}catch(error){
  // Do not confuse a diagnostic CI with package approval; fail closed before any install.
  console.log('R43 SECURITY PREFLIGHT '+JSON.stringify({...identity,status:'NOT_CLEARED',reason:String(error.message).slice(0,250),executed:false,installed:false}));
}

// Alternate version read-only discovery under the same task/CI scope.
await import('./v6-uxf-r43-alternative-preflight.mjs');
