// S-111 current arrows: speed bands and arrow lengths.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { arrowLength, speedBand, speedColour } from '../src/currents.ts'

test('puts speeds in the S-111 bands, the upper bound in the next band', () => {
  assert.deepEqual(
    [0, 0.49, 0.5, 1.5, 2, 4, 6, 9.9, 12, 13, 20].map(speedBand),
    [1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 9]
  )
  assert.equal(speedColour(0.2), '#7652e2')
  assert.equal(speedColour(14), '#ff1e1e')
})

test('draws 10 mm at 5 kn, clamped below and above', () => {
  assert.equal(arrowLength(5), 10)
  assert.equal(arrowLength(2.5), 5)
  assert.equal(arrowLength(0), 0.02)
  assert.equal(arrowLength(30), 26)
})
