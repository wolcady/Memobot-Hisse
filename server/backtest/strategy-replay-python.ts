import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import type { ReplayObservedTrade, StrategyReplayConfig, StrategyReplayResult } from '../../shared/strategy-replay.ts'

type PythonCheck = StrategyReplayResult['python']

export function checkPyBroker(rows: readonly ReplayObservedTrade[], config: StrategyReplayConfig, pythonPath?: string): Promise<PythonCheck> {
  const report = (status: PythonCheck['status'], message: string): PythonCheck => ({ status, message, compared: 0, maxDifference: null })
  if (!config.checkPyBroker) return Promise.resolve(report('NOT_REQUESTED', 'PyBroker muhasebe kontrolü seçilmedi.'))
  const trades = rows.flatMap(row => row.fillEntry !== null && row.fillExit !== null && row.entryAt && row.exitAt && row.netPercent !== null
    ? [{ id: row.id, symbol: row.symbol, entry: row.fillEntry, exit: row.fillExit, from: row.entryAt, through: row.exitAt, expected: row.netPercent }] : [])
  if (!trades.length) return Promise.resolve(report('NO_SAMPLE', 'PyBroker için doğrulanabilir kapanış yok.'))
  const bundled = resolve('runtime/borsapy-venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
  const python = pythonPath?.trim() || (existsSync(bundled) ? bundled : process.platform === 'win32' ? 'python' : 'python3')
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(path|systemroot|windir|userprofile|home|localappdata|appdata|temp|tmp|lang|systemdrive)$/i.test(key)))
  return new Promise(settle => {
    const child = execFile(python, ['-I', '-B', '-X', 'utf8', resolve('server/backtest/strategy_replay_pybroker.py')], {
      timeout: 60_000, windowsHide: true, env, encoding: 'utf8', maxBuffer: 128_000,
    }, (error, stdout) => {
      if (error) {
        settle(report(error.code === 'ENOENT' || error.code === 9009 ? 'MISSING' : 'FAILED', 'Yerel PyBroker çalıştırılamadı.'))
        return
      }
      try {
        const result = JSON.parse(stdout) as Partial<PythonCheck>
        if (result.status === 'MISSING') settle(report('MISSING', 'Yerel Python ortamında PyBroker bulunamadı.'))
        else if (result.status === 'READY' && typeof result.compared === 'number' && result.compared === trades.length &&
          typeof result.maxDifference === 'number' && Number.isFinite(result.maxDifference)) {
          settle({ status: 'READY', message: 'Gerçekleşmiş simülasyon giriş ve çıkışları PyBroker portföy defteriyle karşılaştırıldı.',
            compared: result.compared, maxDifference: result.maxDifference })
        } else settle(report('FAILED', 'PyBroker karşılaştırması tamamlanamadı.'))
      } catch { settle(report('FAILED', 'PyBroker raporu okunamadı.')) }
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end(JSON.stringify({ commissionBps: config.commissionBps, slippageBps: config.slippageBps, trades }))
  })
}
