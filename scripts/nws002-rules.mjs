import fs from 'node:fs'
import { assessNews } from '../server/news/normalize.ts'

const fixture = JSON.parse(fs.readFileSync('docs/v6/fixtures/NWS-002-SYNTHETIC.json', 'utf8'))
const labels = { olumlu: 'positive', olumsuz: 'negative', nötr: 'neutral', belirsiz: 'abstain' }
for (const language of ['en', 'tr']) {
  const rows = fixture.examples.filter((row) => row.language === language)
  const predictions = rows.map((row) => labels[assessNews(row.text, 'financial').direction] ?? 'abstain')
  const gold = rows.map((row) => row.gold)
  const classes = ['negative', 'neutral', 'positive']
  const f1 = (label) => {
    const tp = rows.filter((row, i) => row.gold === label && predictions[i] === label).length
    const fp = rows.filter((row, i) => row.gold !== label && predictions[i] === label).length
    const fn = rows.filter((row, i) => row.gold === label && predictions[i] !== label).length
    return 2 * tp / (2 * tp + fp + fn) || 0
  }
  const coverage = predictions.filter((label) => label !== 'abstain').length
  console.log(JSON.stringify({
    language, n: rows.length, coverage, coverage_rate: coverage / rows.length,
    abstain: rows.length - coverage,
    accuracy_all_examples: rows.filter((row, i) => row.gold === predictions[i]).length / rows.length,
    macro_f1_abstain_as_error: classes.reduce((sum, label) => sum + f1(label), 0) / classes.length,
  }))
}
