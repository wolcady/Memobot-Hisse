// Explicit local-only invocation after the account-specific acquisition gate.
import {probeIex,probeIexHistory} from '../server/us/uda-001-probe.ts'
const args=process.argv.slice(2)
const valid = args.length === 1 || (args.length === 2 && args[1] === '--stdin') || (args.length === 3 && args[1] === '--stdin' && args[2] === '--history-only')
if (process.platform !== 'win32' || args[0] !== '--authorized-local-test' || !valid) {
  console.log(JSON.stringify({outcome:'LOCAL_WINDOWS_AUTHORIZATION_REQUIRED'}))
  process.exitCode=2
} else {
  try {
    let key, secret
    if (args[1] === '--stdin') {
      const chunks=[]
      let size=0
      for await (const chunk of process.stdin) {
        size+=chunk.length
        if (size>8192) throw Error('Input too large')
        chunks.push(chunk)
      }
      const raw=Buffer.concat(chunks)
      try {
        const value=JSON.parse(raw.toString('utf8'))
        if (typeof value.key==='string' && typeof value.secret==='string') ({key,secret}=value)
      } finally {raw.fill(0);for(const chunk of chunks)chunk.fill(0)}
    } else {
      const {connectionStore}=await import('../server/connections/store.ts')
      const values=await connectionStore(process.env).load()
      key=values.ALPACA_PAPER_KEY_ID;secret=values.ALPACA_PAPER_SECRET_KEY
    }
    if (!key || !secret) {
      console.log(JSON.stringify({outcome:'PAPER_CREDENTIALS_MISSING'}))
      process.exitCode=2
    } else {
      const run=args[2]==='--history-only'?probeIexHistory:probeIex
      const report=await run({key,secret},true)
      console.log(JSON.stringify(report,null,2))
      if (report.outcome !== 'PROBE_COMPLETE_NOT_ENTITLEMENT_PROOF') process.exitCode=2
    }
  } catch {
    console.log(JSON.stringify({outcome:'LOCAL_PROBE_FAILED'}))
    process.exitCode=2
  }
}
