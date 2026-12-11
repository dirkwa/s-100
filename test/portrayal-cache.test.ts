import { test } from 'node:test'
import assert from 'node:assert/strict'
import { packInstructions, portrayalKey, unpackInstructions } from '../src/portrayal-cache.ts'

const catalogue = { rules: { 'main.lua': 'a', 'x.lua': 'b' }, hostLua: 'host', fcLua: 'fc' }
const cell = new Uint8Array([1, 2, 3])
const params = [{ name: 'SafetyContour', type: 'real', value: '3' }]

test('keys a portrayal by everything that changes its instructions', async () => {
  const key = await portrayalKey([cell], catalogue, params)
  assert.match(key, /^[0-9a-f]{64}$/)
  assert.equal(await portrayalKey([cell], { ...catalogue }, params), key)
  const others = [
    await portrayalKey([new Uint8Array([1, 2, 4])], catalogue, params),
    await portrayalKey([cell, new Uint8Array([9])], catalogue, params),
    await portrayalKey([cell], catalogue, [{ ...params[0], value: '5' }]),
    await portrayalKey(
      [cell],
      { ...catalogue, rules: { ...catalogue.rules, 'x.lua': 'c' } },
      params
    ),
    await portrayalKey([cell], { ...catalogue, hostLua: 'other' }, params),
    await portrayalKey([cell], { ...catalogue, fcLua: 'other' }, params)
  ]
  assert.equal(new Set([key, ...others]).size, others.length + 1)
})

test('packs drawing instructions into a string and back', () => {
  const instructions = new Map([
    ['12', 'ViewingGroup:13030;DrawingPriority:12;PointInstruction:BOYLAT13'],
    ['13', 'NullInstruction']
  ])
  assert.deepEqual(unpackInstructions(packInstructions(instructions)), instructions)
  assert.equal(unpackInstructions('').size, 0)
})
