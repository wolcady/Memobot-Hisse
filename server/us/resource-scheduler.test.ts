import assert from 'node:assert/strict'
import test from 'node:test'
import { sharedStrategyWorkers } from './resource-scheduler.ts'
import type { BorsapyWorker } from '../bist/borsapy.ts'

test('shared strategy queue alternates waiting markets without overlapping workers', async () => {
  const calls: string[] = []
  const releases: (() => void)[] = []
  const worker: BorsapyWorker = async input => {
    calls.push(input.view)
    await new Promise<void>(resolve => releases.push(resolve))
    return { status: 'READY' }
  }
  const queue = sharedStrategyWorkers(worker)
  const first = queue.bist({ view: 'catalog' })
  const second = queue.bist({ view: 'catalog' })
  const other = queue.us({ view: 'catalog' })
  const tick = () => new Promise<void>(resolve => setImmediate(resolve))
  await tick()
  assert.equal(calls.length, 1)
  assert.equal(queue.status().queued, 2)
  releases.shift()!()
  await first
  await tick()
  let otherDone = false
  void other.then(() => { otherDone = true })
  releases.shift()!()
  await tick()
  assert.equal(otherDone, true)
  assert.equal(calls.length, 3)
  releases.shift()!()
  await second
  await tick()
  assert.equal(queue.status().active, 0)
})

test('aborted queued job does not reach worker', async () => {
  let release!: () => void
  let calls = 0
  const worker: BorsapyWorker = async () => {
    calls++
    await new Promise<void>(resolve => { release = resolve })
    return { status: 'READY' }
  }
  const queue = sharedStrategyWorkers(worker)
  const first = queue.bist({ view: 'catalog' })
  const abort = new AbortController()
  const pending = queue.us({ view: 'catalog' }, abort.signal)
  const rejected = assert.rejects(pending)
  abort.abort()
  await rejected
  release()
  await first
  assert.equal(calls, 1)
})
