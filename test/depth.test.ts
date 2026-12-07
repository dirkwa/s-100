// Where an S-102 grid lies, and its depth contours.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { depthContour, gridExtent } from '../src/depth.ts'
import type { S102Grid } from '../src/s102.ts'

/** A grid from rows listed north first, as one reads them. */
function grid(northFirst: number[][]): S102Grid {
  const rows = northFirst.length
  const columns = northFirst[0].length
  const depth = Float32Array.from(northFirst.toReversed().flat())
  return {
    bounds: [0, 0, columns - 1, rows - 1],
    origin: [0, 0],
    spacing: [1, 1],
    columns,
    rows,
    depth,
    uncertainty: new Float32Array(depth.length)
  }
}

test('puts the grid in the cells around its nodes', () => {
  assert.deepEqual(
    gridExtent(
      grid([
        [1, 1, 1],
        [1, 1, 1]
      ])
    ),
    [-0.5, -0.5, 2.5, 1.5]
  )
})

test('traces a closed contour around a shoal', () => {
  const lines = depthContour(
    grid([
      [10, 10, 10],
      [10, 2, 10],
      [10, 10, 10]
    ]),
    6
  )
  assert.equal(lines.length, 1)
  const [line] = lines
  assert.deepEqual(line[0], line.at(-1), 'closed')
  assert.equal(line.length, 5)
  for (const [x, y] of line) {
    assert.equal(Math.abs(x - 1) + Math.abs(y - 1), 0.5, 'half way to the 6 m point')
  }
})

test('traces an open contour across the grid and stops at missing data', () => {
  const across = depthContour(
    grid([
      [1, 9],
      [1, 9],
      [1, 9]
    ]),
    5
  )
  assert.equal(across.length, 1)
  assert.deepEqual(
    across[0].map(([x]) => x),
    [0.5, 0.5, 0.5]
  )
  const broken = depthContour(
    grid([
      [1, 9],
      [NaN, 9],
      [1, 9]
    ]),
    5
  )
  assert.equal(broken.length, 0)
})

const sorted = (lines: [number, number][][]) =>
  lines.map((l) => l.map(([x, y]) => `${String(x)},${String(y)}`).sort()).sort()

test('pairs the edges of a saddle by its centre', () => {
  // Shallow corners bottom-left and top-right, centre 5.
  const saddle = grid([
    [9, 1],
    [1, 9]
  ])
  assert.deepEqual(
    sorted(depthContour(saddle, 4)),
    [
      ['0,0.375', '0.375,0'],
      ['0.625,1', '1,0.625']
    ],
    'deep centre: each shallow corner cut off alone'
  )
  assert.deepEqual(
    sorted(depthContour(saddle, 6)),
    [
      ['0,0.625', '0.375,1'],
      ['0.625,0', '1,0.375']
    ],
    'shallow centre: the deep corners cut off'
  )
})

test('joins a contour through nodes on the level once', () => {
  const ridge = depthContour(
    grid([
      [0, 0],
      [1, 1],
      [0, 0]
    ]),
    1
  )
  assert.deepEqual(ridge, [
    [
      [0, 1],
      [1, 1]
    ]
  ])
  const peak = depthContour(
    grid([
      [1, 1, 1],
      [1, 5, 1],
      [1, 1, 1]
    ]),
    5
  )
  assert.deepEqual(peak, [], 'a single node on the level is no line')
})
