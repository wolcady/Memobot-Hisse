import {rankingComparatorFixture} from '../server/backtest/v6-bqt003-ranking.ts'
import {data,config} from '../server/backtest/v6-bqt003-fixture.ts'
console.log(JSON.stringify(rankingComparatorFixture(data(),config)))
