import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Portrayer } from '../src/portray.ts'

// A made-up catalogue whose module caches what it saw by feature id, as
// the IHO catalogues' PortrayalAPI.lua does.
const rules = {
  'main.lua': `
    local seen = {}
    function PortrayalMain()
      for id, value in pairs(DATA) do
        seen[id] = seen[id] or value
        OUT[#OUT + 1] = id .. '\\t' .. seen[id]
      end
    end`
}
const host = `
  function PortrayalCreateContextParameter() end
  function PortrayalInitializeContextParameters() end`

test("portrays each dataset without the last one's features of the same id", async () => {
  const portrayer = new Portrayer({ rules, host })
  await portrayer.init()
  const first = await portrayer.portray(`DATA = { ['7'] = 'buoy' }`, '', [])
  const second = await portrayer.portray(`DATA = { ['7'] = 'depth area' }`, '', [])
  assert.equal(first.instructions.get('7'), 'buoy')
  assert.equal(second.instructions.get('7'), 'depth area')
})

// A made-up catalogue that portrays the features its host lists, as the IHO
// catalogues do, and keeps every one it built.
const listing = {
  'main.lua': `
    local built = {}
    function PortrayalMain()
      for _, id in ipairs(HostGetFeatureIDs()) do
        built[#built + 1] = id
        OUT[#OUT + 1] = id .. '\\t' .. DS.F[id].c .. ' with ' .. #built
      end
    end`
}
const listingHost = `${host}
  function HostGetFeatureIDs() return DS.FI end`

test('portrays a dataset in batches, every feature once, with the modules loaded afresh', async () => {
  const portrayer = new Portrayer({ rules: listing, host: listingHost }, undefined, 2)
  await portrayer.init()
  const r = await portrayer.portray(
    `DS = { FI = { '1', '2', '3', '4', '5' }, F = { ['1'] = { c = 'A' }, ['2'] = { c = 'B' },
      ['3'] = { c = 'TextPlacement' }, ['4'] = { c = 'C' }, ['5'] = { c = 'D' } } }`,
    '',
    []
  )
  assert.deepEqual([...r.instructions].sort(), [
    ['1', 'A with 1'],
    ['2', 'B with 2'],
    // In every batch, so in the last one too, after 5.
    ['3', 'TextPlacement with 2'],
    ['4', 'C with 1'],
    ['5', 'D with 1']
  ])
  const again = await portrayer.rerun([])
  assert.equal(again.instructions.size, 5)
})
