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

// A made-up catalogue that wraps a base function on every load, as the IHO
// catalogues' S100Scripting.lua wraps `error`, and leaves a global behind.
const wrapping = {
  'main.lua': `
    local inner = tostring
    tostring = function(v) return '<' .. inner(v) .. '>' end
    LEFT_BEHIND = true
    function PortrayalMain()
      OUT[#OUT + 1] = '1\\t' .. tostring(DATA) .. ' ' .. tostring(LEFT_BEHIND_BEFORE)
      LEFT_BEHIND_BEFORE = LEFT_BEHIND
    end`
}

test('gives every portrayal the base functions and none of the last one’s globals', async () => {
  const portrayer = new Portrayer({ rules: wrapping, host })
  await portrayer.init()
  const first = await portrayer.portray(`DATA = 'x'`, '', [])
  const again = await portrayer.rerun([])
  const next = await portrayer.portray(`DATA = 'y'`, '', [])
  assert.equal(first.instructions.get('1'), '<x> <nil>')
  assert.equal(again.instructions.get('1'), '<x> <nil>')
  assert.equal(next.instructions.get('1'), '<y> <nil>')
})

test('portrays many datasets on one engine', async () => {
  // wasmoon 1.16 leaves what a chunk returns on the main thread's stack;
  // about 20 portrayals in, that overran the stack and broke the state.
  const portrayer = new Portrayer({ rules, host })
  await portrayer.init()
  for (let i = 0; i < 100; i++) {
    const r = await portrayer.portray(`DATA = { ['${i}'] = 'cell ${i}' }`, '', [])
    assert.equal(r.instructions.get(String(i)), `cell ${i}`)
  }
})

test('tells whether its Lua state still runs', async () => {
  const portrayer = new Portrayer({ rules, host })
  assert.equal(await portrayer.usable(), false)
  await portrayer.init()
  assert.equal(await portrayer.usable(), true)
  // A dataset that removes the state's globals, as a broken state has lost them.
  await assert.rejects(portrayer.portray('debug.getregistry()[2] = nil', '', []), /_ENV/)
  assert.equal(await portrayer.usable(), false)

  const closing = new Portrayer({ rules, host })
  await closing.init()
  closing.close()
  assert.equal(await closing.usable(), false)
})

test('hands context parameters to the rules as they were given', async () => {
  const echo = {
    // Control characters come back as <code>, since the result is read line by line.
    'main.lua': `
      local function show(s) return (s:gsub('%c', function(c) return '<' .. c:byte() .. '>' end)) end
      function PortrayalMain() for _, p in ipairs(CPS) do OUT[#OUT + 1] = show(p.name) .. '\\t' .. show(p.value) end end`
  }
  const show = (s: string) => s.replace(/\p{Cc}/gu, (c) => `<${c.charCodeAt(0)}>`)
  const cpsHost = `
    function PortrayalCreateContextParameter(name, type, value) return { name = name, value = value } end
    function PortrayalInitializeContextParameters(cps) CPS = cps end`
  const portrayer = new Portrayer({ rules: echo, host: cpsHost })
  await portrayer.init()
  const values = [
    'abc',
    "it's",
    'C:\\charts\\',
    'one\ntwo',
    'say "hi"\r',
    "a\\'b",
    'nul\0byte',
    "\\') }) PortrayalMain() OUT[#OUT + 1] = [[X]] .. string.char(9) .. [[from the value]] --"
  ]
  const r = await portrayer.portray(
    '',
    '',
    values.map((value, i) => ({ name: `P${i}'"\\`, type: 'string', value }))
  )
  assert.deepEqual(r.errors, [])
  assert.equal(r.instructions.size, values.length)
  values.forEach((value, i) => {
    assert.equal(r.instructions.get(`P${i}'"\\`), show(value))
  })
})
