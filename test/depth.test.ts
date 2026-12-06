// Depth shades and contours of an S-102 grid.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { depthContour, depthImage, depthShade, gridExtent } from '../src/depth.ts'
import type { S102Grid } from '../src/s102.ts'

const contours = { shallow: 2, safety: 5, deep: 10 }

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

test('shades depths as S-52 does, with four shades or two', () => {
  assert.deepEqual(
    [-0.5, 1, 3, 7, 20].map((d) => depthShade(d, contours)),
    ['DEPIT', 'DEPVS', 'DEPMS', 'DEPMD', 'DEPDW']
  )
  assert.deepEqual(
    [-0.5, 3, 7].map((d) => depthShade(d, contours, true)),
    ['DEPIT', 'DEPVS', 'DEPDW']
  )
  assert.equal(depthShade(5, contours), 'DEPMD', 'the safety contour itself is safe')
})

test('draws one pixel per node, north up, without data transparent', () => {
  const palette = {
    DEPIT: '#000001',
    DEPVS: '#000002',
    DEPMS: '#000003',
    DEPMD: '#000004',
    DEPDW: '#000005'
  }
  const image = depthImage(
    grid([
      [1, NaN],
      [20, -1]
    ]),
    contours,
    palette
  )
  assert.deepEqual([image.width, image.height], [2, 2])
  assert.deepEqual(Array.from(image.data), [0, 0, 2, 255, 0, 0, 0, 0, 0, 0, 5, 255, 0, 0, 1, 255])
  const css = depthImage(grid([[1]]), contours, { ...palette, DEPVS: 'RGBA(1, 2, 3,1)' })
  assert.deepEqual(Array.from(css.data), [1, 2, 3, 255])
  assert.throws(() => depthImage(grid([[1]]), contours, { DEPIT: 'red' }), /DEPIT/)
})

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

test('separates the shallow corners of a saddle whose centre is deep', () => {
  const lines = depthContour(
    grid([
      [1, 9],
      [9, 1]
    ]),
    6
  )
  assert.equal(lines.length, 2)
})
