import test from 'node:test'
import assert from 'node:assert/strict'
import { parseVixClose } from './vix.ts'
test('VIX parser ignores future and invalid closes and reports daily change',()=>{
  const csv='DATE,OPEN,HIGH,LOW,CLOSE\n12/04/2026,20,21,19,20\n12/07/2026,21,23,20,22\n12/08/2026,22,23,21,23\n12/06/2026,0,0,0,NaN'
  const row=parseVixClose(csv,'2026-12-07','2026-12-08T00:00:00Z')
  assert.equal(row?.day,'2026-12-07')
  assert.equal(row?.close,22)
  assert.ok(Math.abs(row!.changePercent!-10)<1e-9)
  assert.equal(parseVixClose(csv,'2026-12-03','2026-12-08T00:00:00Z'),null)
})
