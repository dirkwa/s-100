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

test('starts no engine for a parse, and a new init replaces the engine', async () => {
  const load = (): WorkerRequest => ({
    type: 'load',
    bytes: cell(),
    updates: [],
    fcLua: '',
    params: []
  })
  await ask({ type: 'init', rules, hostLua: `error('host started')`, wasmUri: '' }, 'ready')
  await ask({ type: 'parse', bytes: cell(), updates: [] }, 'parsed')
  const failed = await ask(load(), 'error')
  assert.match(failed.message, /host started/)

  await ask({ type: 'init', rules, hostLua, wasmUri: '' }, 'ready')
  const drawn = await ask(load(), 'loaded')
  assert.deepEqual(new Set(drawn.instructions.values()), new Set(['Drawn']))

  const hidden = { 'main.lua': rules['main.lua'].replace('Drawn', 'Hidden') }
  await ask({ type: 'init', rules: hidden, hostLua, wasmUri: '' }, 'ready')
  const again = await ask(load(), 'loaded')
  assert.deepEqual(new Set(again.instructions.values()), new Set(['Hidden']))
})

test('reads and portrays a GML dataset', async () => {
  await ask({ type: 'init', rules, hostLua, wasmUri: '' }, 'ready')
  const text = `<D xmlns:gml="http://www.opengis.net/gml/3.2"><members>
    <MarineProtectedArea gml:id="a"><restriction code="7">Entry Prohibited</restriction>
      <geometry><pointProperty><Point gml:id="p"><gml:pos>-22 166</gml:pos></Point></pointProperty></geometry>
    </MarineProtectedArea></members></D>`
  const loaded = await ask({ type: 'loadGml', text, fcLua: '', params: [] }, 'loadedGml')
  assert.deepEqual(loaded.ds.features[0].attributes.restriction, ['7'])
  assert.deepEqual([...loaded.instructions], [['a', 'Drawn']])
})
