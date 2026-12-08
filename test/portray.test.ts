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
