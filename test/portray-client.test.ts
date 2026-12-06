// The page's side of the portrayal worker, against a stand-in worker.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PortrayalClient } from '../src/portray-client.ts'
import type { WorkerRequest, WorkerResponse } from '../src/worker.ts'

class FakeWorker {
  onmessage: ((e: { data: WorkerResponse }) => void) | null = null
  onerror: ((e: { message: string }) => void) | null = null
  readonly received: WorkerRequest[] = []
  postMessage(req: WorkerRequest) {
    this.received.push(req)
    queueMicrotask(() => this.onmessage?.({ data: { type: 'ready' } }))
  }
}

test('talks to a worker the app started itself', async () => {
  const worker = new FakeWorker()
  const client = new PortrayalClient(worker as unknown as Worker)
  await client.init({}, '-- host', 'glue.wasm')
  assert.deepEqual(worker.received, [
    { type: 'init', rules: {}, hostLua: '-- host', wasmUri: 'glue.wasm' }
  ])
})

test('fails what waits on a worker that crashed', async () => {
  const worker = new FakeWorker()
  worker.postMessage = (req) => {
    worker.received.push(req)
    queueMicrotask(() => worker.onerror?.({ message: 'boom' }))
  }
  const client = new PortrayalClient(worker as unknown as Worker)
  await assert.rejects(client.init({}, '', ''), /portrayal worker failed: boom/)
})
