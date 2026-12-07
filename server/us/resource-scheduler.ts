import type { BorsapyWorker } from '../bist/borsapy.ts'

type Market = 'BIST' | 'US'
type Output = Awaited<ReturnType<BorsapyWorker>>

// Only strategy workers share this queue; broker reconciliation never waits here.
export function sharedStrategyWorkers(worker: BorsapyWorker, concurrency = 1) {
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4) throw new Error('Invalid strategy concurrency')
  type Job = { market: Market; input: Parameters<BorsapyWorker>[0]; signal?: AbortSignal;
    resolve: (value: Output) => void; reject: (error: unknown) => void; cleanup: () => void }
  const pending: Job[] = []
  let active = 0
  let last: Market = 'US'
  function drain() {
    while (active < concurrency && pending.length) {
      const alternate = pending.findIndex(job => job.market !== last)
      const job = pending.splice(alternate < 0 ? 0 : alternate, 1)[0]
      job.cleanup()
      if (job.signal?.aborted) { job.reject(job.signal.reason); continue }
      active++
      last = job.market
      Promise.resolve().then(() => worker(job.input, job.signal)).then(job.resolve, job.reject).finally(() => { active--; drain() })
    }
  }
  function forMarket(market: Market): BorsapyWorker {
    return (input, signal) => new Promise<Output>((resolve, reject) => {
      if (signal?.aborted) { reject(signal.reason); return }
      const cancel = () => {
        const index = pending.indexOf(job)
        if (index >= 0) { pending.splice(index, 1); job.cleanup(); reject(signal?.reason); drain() }
      }
      const job: Job = { market, input, signal, resolve, reject, cleanup: () => signal?.removeEventListener('abort', cancel) }
      signal?.addEventListener('abort', cancel, { once: true })
      pending.push(job)
      drain()
    })
  }
  return { bist: forMarket('BIST'), us: forMarket('US'), status: () => ({ active, queued: pending.length, concurrency }) }
}
