/** Run the native RSK-004 optimizers over the committed synthetic fixtures; print JSON. */
import { readFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { equalRiskContribution, hierarchicalRiskParity, historicalCvar, minimumVariance } from '../shared/portfolio-optimization.ts'

const path = process.argv[2] ?? 'docs/v6/RSK-004-FIXTURES.json'
const data = JSON.parse(readFileSync(path, 'utf8'))
const methods = { minimum_variance: minimumVariance, risk_parity: equalRiskContribution, hrp: hierarchicalRiskParity, cvar: historicalCvar }
const out: Record<string, Record<string, unknown>> = {}
for (const f of data.fixtures) {
  out[f.name] = {}
  const input = { assetIds: f.assets, covariance: f.covariance, scenarios: f.returns, maximumWeight: f.maximum_weight, cvarConfidence: f.cvar_confidence }
  for (const [name, fn] of Object.entries(methods)) {
    const started = performance.now()
    try {
      const r = fn(input)
      out[f.name][name] = { status: 'OK', weights: r.weights, objective: r.objective, converged: r.converged, iterations: r.iterations, diagnostics: r.diagnostics, elapsed_ms: performance.now() - started }
    } catch (error) {
      out[f.name][name] = { status: 'REJECTED', error: (error as Error).message, elapsed_ms: performance.now() - started }
    }
  }
}
process.stdout.write(JSON.stringify({ engine: 'native-ts', node: process.version, peak_rss_bytes: process.resourceUsage().maxRSS * 1024, results: out }) + '\n')
