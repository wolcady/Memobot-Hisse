import type { ModelPortfolioCandidate, ModelPortfolioHolding, ModelPortfolioMove, ModelPortfolioRules } from '../../shared/model-portfolio.ts'

export function modelPortfolioPlan(holdings: readonly ModelPortfolioHolding[],
  candidates: readonly ModelPortfolioCandidate[], rules: ModelPortfolioRules) {
  if (!Number.isSafeInteger(rules.size) || rules.size <= 0 ||
    ![rules.positionLimit, rules.sectorLimit, rules.replacementGain].every(Number.isFinite) ||
    rules.positionLimit <= 0 || rules.positionLimit > 1 || rules.sectorLimit <= 0 || rules.sectorLimit > 1 ||
    rules.replacementGain < 0) throw new RangeError('Geçersiz portföy sınırları')
  if (new Set(holdings.map(row => row.symbol)).size !== holdings.length ||
    new Set(candidates.map(row => row.symbol)).size !== candidates.length ||
    holdings.some(row => !row.symbol || !row.sector || !Number.isFinite(row.weight) || row.weight <= 0 ||
      !Number.isFinite(row.score)) || holdings.reduce((sum, row) => sum + row.weight, 0) > 1 + 1e-9) {
    throw new RangeError('Geçersiz model portföy kesiti')
  }
  const current = new Map(holdings.map(row => [row.symbol, row]))
  const evaluations = new Map(candidates.map(row => [row.symbol, row]))
  const moves = new Map<string, ModelPortfolioMove>()
  for (const row of holdings) {
    const evaluation = evaluations.get(row.symbol)
    const action = evaluation?.decision === 'EXIT' ? 'ÇIKAR' : 'TUT'
    moves.set(row.symbol, {
      symbol: row.symbol, sector: row.sector, action, score: evaluation?.score ?? null,
      previousWeight: row.weight, targetWeight: action === 'TUT' ? row.weight : 0,
      reason: evaluation?.reason || 'Yeni doğrulanmış karar yok; mevcut ağırlık korunuyor.',
    })
  }
  const ranked = candidates.filter(row => row.decision === 'BUY' && row.score !== null &&
    Number.isFinite(row.score) && row.sector && !current.has(row.symbol))
    .sort((a, b) => b.score! - a.score! || a.symbol.localeCompare(b.symbol))
  for (const row of ranked) {
    const selected = [...moves.values()].filter(move => move.targetWeight > 0)
    const replacement = selected.length < rules.size ? undefined : selected.filter(move =>
      move.action === 'TUT' && move.score !== null && move.sector === row.sector &&
      evaluations.get(move.symbol)?.decision === 'HOLD' && row.score! - move.score > rules.replacementGain)
      .sort((a, b) => a.score! - b.score! || a.symbol.localeCompare(b.symbol))[0]
    if (selected.length >= rules.size && !replacement) continue
    const retained = selected.filter(move => move !== replacement)
    const cash = 1 - retained.reduce((sum, move) => sum + move.targetWeight, 0)
    const sectorRoom = rules.sectorLimit - retained.filter(move => move.sector === row.sector)
      .reduce((sum, move) => sum + move.targetWeight, 0)
    const weight = Math.floor(Math.min(rules.positionLimit, cash, sectorRoom) * 1_000_000) / 1_000_000
    if (weight <= 0 || (replacement && weight < replacement.targetWeight)) continue
    if (replacement) moves.set(replacement.symbol, { ...replacement, action: 'ÇIKAR', targetWeight: 0,
      reason: row.symbol + ' aynı sektörde onaylı puan farkını geçti.' })
    moves.set(row.symbol, { symbol: row.symbol, sector: row.sector, action: 'AL', score: row.score,
      previousWeight: 0, targetWeight: weight, reason: row.reason })
  }
  const decisions = [...moves.values()].sort((left, right) => left.symbol.localeCompare(right.symbol))
  return {
    decisions,
    targetCash: Math.max(0, 1 - decisions.reduce((sum, row) => sum + row.targetWeight, 0)),
  }
}
