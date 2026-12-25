// The portrayal worker's messages, run in this thread through a stand-in for its global scope.
import { mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { WorkerRequest, WorkerResponse } from '../src/worker.ts'
import { Portrayer } from '../src/portray.ts'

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

// One protected area at a point.
const gmlText = `<D xmlns:gml="http://www.opengis.net/gml/3.2"><members>
  <MarineProtectedArea gml:id="a"><restriction code="7">Entry Prohibited</restriction>
    <geometry><pointProperty><Point gml:id="p"><gml:pos>-22 166</gml:pos></Point></pointProperty></geometry>
  </MarineProtectedArea></members></D>`

test('reads and portrays a GML dataset', async () => {
  await ask({ type: 'init', rules, hostLua, wasmUri: '' }, 'ready')

  const loaded = await ask({ type: 'loadGml', text: gmlText, fcLua: '', params: [] }, 'loadedGml')
  assert.deepEqual(loaded.ds.features[0].attributes.restriction, ['7'])
  assert.deepEqual([...loaded.instructions], [['a', 'Drawn']])
})

// A host whose context parameter `Break` removes the state's globals from
// its registry, as a broken state has them: every chunk loaded after that
// finds `_ENV` nil, so the portrayal fails and so would every later call.
// `Reject` fails the portrayal and leaves the state as it was.
const breaking = `${hostLua}
  function PortrayalCreateContextParameter(name) return name end
  function PortrayalInitializeContextParameters(names)
    for _, name in ipairs(names) do
      if name == 'Break' then debug.getregistry()[2] = nil end
      if name == 'Reject' then error('rejected') end
    end
  end`
const BREAK = [{ name: 'Break', type: 'Boolean', value: 'true' }]
const REJECT = [{ name: 'Reject', type: 'Boolean', value: 'true' }]
const loadCell = (
  params: Extract<WorkerRequest, { type: 'load' }>['params'] = []
): WorkerRequest => ({ type: 'load', bytes: cell(), updates: [], fcLua: '', params })

// Counts the engines the worker starts and closes; each still does.
const starting = mock.method(Portrayer.prototype, 'init')
const started = () => starting.mock.callCount()
const closing = mock.method(Portrayer.prototype, 'close')
const closed = () => closing.mock.callCount()

test('starts a new engine after a portrayal broke the Lua state', async () => {
  await ask({ type: 'init', rules, hostLua: breaking, wasmUri: '' }, 'ready')
  const before = closed()
  const failed = await ask(loadCell(BREAK), 'error')
  assert.match(failed.message, /upvalue '_ENV'/)
  assert.equal(closed(), before + 1)
  const lost = await ask({ type: 'rerun', params: [] }, 'error')
  assert.match(lost.message, /load the cell again/)

  const again = await ask(loadCell(), 'loaded')
  assert.deepEqual(new Set(again.instructions.values()), new Set(['Drawn']))
  const rerun = await ask({ type: 'rerun', params: [] }, 'portrayed')
  assert.deepEqual([...rerun.instructions], [...again.instructions])
})

test('keeps the engine after a dataset that does not parse or a rejected parameter', async () => {
  await ask({ type: 'init', rules, hostLua: breaking, wasmUri: '' }, 'ready')
  const first = await ask(loadCell(), 'loaded')
  const before = closed()
  const unread = await ask({ type: 'loadGml', text: '', fcLua: '', params: [] }, 'error')
  assert.match(unread.message, /no dataset element/)
  const kept = await ask({ type: 'rerun', params: [] }, 'portrayed')
  assert.deepEqual([...kept.instructions], [...first.instructions])

  const rejected = await ask({ type: 'rerun', params: REJECT }, 'error')
  assert.match(rejected.message, /rejected/)
  const again = await ask({ type: 'rerun', params: [] }, 'portrayed')
  assert.deepEqual([...again.instructions], [...first.instructions])

  // A load the rules reject keeps the engine, but not a dataset the page
  // could draw a rerun's instructions on: it never got the new one.
  const refused = await ask({ type: 'loadGml', text: gmlText, fcLua: '', params: REJECT }, 'error')
  assert.match(refused.message, /rejected/)
  const lost = await ask({ type: 'rerun', params: [] }, 'error')
  assert.match(lost.message, /load the cell again/)
  assert.equal(closed(), before)
  const next = await ask({ type: 'loadGml', text: gmlText, fcLua: '', params: [] }, 'loadedGml')
  assert.deepEqual([...next.instructions], [['a', 'Drawn']])
  assert.equal(closed(), before)
})

test('starts a new engine after a rerun broke the Lua state', async () => {
  await ask({ type: 'init', rules, hostLua: breaking, wasmUri: '' }, 'ready')
  await ask(loadCell(), 'loaded')
  const before = closed()
  const failed = await ask({ type: 'rerun', params: BREAK }, 'error')
  assert.match(failed.message, /upvalue '_ENV'/)
  assert.equal(closed(), before + 1)
  const lost = await ask({ type: 'rerun', params: [] }, 'error')
  assert.match(lost.message, /load the cell again/)
  await ask(loadCell(), 'loaded')
})

test('answers a rerun after an init or a release that there is no dataset', async () => {
  await ask({ type: 'init', rules, hostLua, wasmUri: '' }, 'ready')
  const fresh = await ask({ type: 'rerun', params: [] }, 'error')
  assert.match(fresh.message, /load the cell again/)
  await ask(loadCell(), 'loaded')
  await ask({ type: 'release' }, 'released')
  const released = await ask({ type: 'rerun', params: [] }, 'error')
  assert.match(released.message, /load the cell again/)
})

test('drops the engine without closing it after a WebAssembly trap', async () => {
  await ask({ type: 'init', rules, hostLua, wasmUri: '' }, 'ready')
  await ask(loadCell(), 'loaded')
  const before = closed()
  const rerun = mock.method(Portrayer.prototype, 'rerun')
  rerun.mock.mockImplementationOnce(() =>
    Promise.reject(new WebAssembly.RuntimeError('memory access out of bounds'))
  )
  try {
    const trapped = await ask({ type: 'rerun', params: [] }, 'error')
    assert.match(trapped.message, /memory access out of bounds/)
  } finally {
    rerun.mock.restore()
  }
  assert.equal(closed(), before)
  const lost = await ask({ type: 'rerun', params: [] }, 'error')
  assert.match(lost.message, /load the cell again/)
  const engines = started()
  await ask(loadCell(), 'loaded')
  assert.equal(started(), engines + 1)
})
