// The portrayal worker's messages, run in this thread through a stand-in for its global scope.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { WorkerRequest, WorkerResponse } from '../src/worker.ts'

const answers: WorkerResponse[] = []
const scope: {
  onmessage?: (e: { data: WorkerRequest }) => void
  postMessage: (m: WorkerResponse) => void
} = { postMessage: (m) => answers.push(m) }
;(globalThis as { self?: unknown }).self = scope
await import('../src/worker.ts')

async function ask<T extends WorkerResponse['type']>(
  req: WorkerRequest,
  expect: T
): Promise<Extract<WorkerResponse, { type: T }>> {
  const before = answers.length
  scope.onmessage?.({ data: req })
  while (answers.length === before) await new Promise((r) => setTimeout(r, 1))
  const answer = answers[before]
  assert.equal(answer.type, expect, JSON.stringify(answer))
  return answer as Extract<WorkerResponse, { type: T }>
}

const cell = () =>
  new Uint8Array(readFileSync(new URL('./data/gdal/feature_spas_mask_update.000', import.meta.url)))

// A made-up catalogue that portrays the features its host lists.
const rules = {
  'main.lua': `
    function PortrayalMain()
      for _, id in ipairs(HostGetFeatureIDs()) do OUT[#OUT + 1] = id .. '\\tDrawn' end
    end`
}
const hostLua = `
  function PortrayalCreateContextParameter() end
  function PortrayalInitializeContextParameters() end
  function HostGetFeatureIDs() return DS.FI end`

test('parses without portraying, and portrays again after the engine was released', async () => {
  await ask({ type: 'init', rules, hostLua, wasmUri: '' }, 'ready')
  const parsed = await ask({ type: 'parse', bytes: cell(), updates: [] }, 'parsed')
  assert.ok(parsed.ds.features.size > 0)

  const load = (): WorkerRequest => ({
    type: 'load',
    bytes: cell(),
    updates: [],
    fcLua: '',
    params: []
  })
  const first = await ask(load(), 'loaded')
  await ask({ type: 'release' }, 'released')
  const again = await ask(load(), 'loaded')
  assert.equal(again.instructions.size, parsed.ds.features.size)
  assert.deepEqual([...again.instructions], [...first.instructions])
})
