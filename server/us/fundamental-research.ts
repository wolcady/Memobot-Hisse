import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type { UsDisclosureView, UsFundamental } from '../../shared/us-market.ts'

export type ResearchCredentials = { key: string; model: string }
type ResearchRequest =
  | { action: 'openbb'; symbol: string; fiscalEnd: string; contact: string }
  | { action: 'tradingagents'; evidence: UsFundamental; filings: UsDisclosureView['filings']; day: string; model: string; key: string }

export class UsResearchError extends Error {}

export function researchPython() {
  return process.env.MEMOBOT_US_RESEARCH_PYTHON?.trim() || resolve('runtime', 'us-research-venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
}

export function researchAvailable() {
  return existsSync(researchPython())
}

export function runFundamentalResearch(request: ResearchRequest): Promise<Record<string, unknown>> {
  const python = researchPython()
  if (!existsSync(python)) throw new UsResearchError('ABD araştırma Python ortamı henüz kurulmadı.')
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(?:APPDATA|LOCALAPPDATA|HOME|USERPROFILE|PATH|SYSTEMROOT|WINDIR|TEMP|TMP|HTTPS?_PROXY|NO_PROXY|SSL_CERT_FILE|REQUESTS_CA_BUNDLE)$/i.test(key)))
  env.PYTHON_DOTENV_DISABLED = '1'
  return new Promise((finish, fail) => {
    const provider = request.action === 'openbb' ? 'OpenBB' : 'TradingAgents'
    const child = execFile(python, ['-I', '-B', resolve('server', 'us', 'fundamental_research.py')], {
      cwd: dirname(dirname(python)), env, windowsHide: true, timeout: 65_000, maxBuffer: 256 * 1024,
    }, (error, stdout) => {
      if (error) {
        fail(new UsResearchError(provider + ' zamanında tamamlanamadı.'))
        return
      }
      try {
        const result = JSON.parse(stdout) as Record<string, unknown>
        if (result.error === 'dependency') throw new UsResearchError(provider + ' Python bağımlılıkları eksik.')
        if (!result.version || result.error) throw new UsResearchError(provider + ' yanıtı alınamadı.')
        finish(result)
      } catch (failure) {
        fail(failure instanceof UsResearchError ? failure : new UsResearchError(provider + ' yanıtı okunamadı.'))
      }
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end(JSON.stringify(request))
  })
}
