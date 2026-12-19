// ODA-002 explicit Windows local-only runner (masked PowerShell stdin).
import {probeOptions} from '../server/us/oda-002-probe.ts'
if(process.platform!=='win32'||process.argv.slice(2).join(' ')!=='--authorized-local-test --stdin'){
 console.log(JSON.stringify({outcome:'LOCAL_WINDOWS_AUTHORIZATION_REQUIRED'}));process.exitCode=2
}else{
 try{
  const chunks=[];let size=0
  for await(const chunk of process.stdin){size+=chunk.length;if(size>8192)throw Error('SIZE');chunks.push(chunk)}
  const raw=Buffer.concat(chunks)
  let access
  try{const v=JSON.parse(raw.toString('utf8'));if(typeof v.key==='string'&&typeof v.secret==='string')access={key:v.key,secret:v.secret}}
  finally{raw.fill(0);for(const chunk of chunks)chunk.fill(0)}
  if(!access){console.log(JSON.stringify({outcome:'PAPER_CREDENTIALS_MISSING'}));process.exitCode=2}
  else{const result=await probeOptions(access,true);console.log(JSON.stringify(result,null,2));if(result.outcome!=='PROBE_COMPLETE_NOT_ENTITLEMENT_PROOF')process.exitCode=2}
 }catch{console.log(JSON.stringify({outcome:'LOCAL_PROBE_FAILED'}));process.exitCode=2}
}
