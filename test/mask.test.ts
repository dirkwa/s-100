import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toLonLat } from 'ol/proj.js'
import MultiLineString from 'ol/geom/MultiLineString.js'
import LineString from 'ol/geom/LineString.js'
import { buildFeatures } from '../src/render.ts'
import { RCNM, type Mask, type S101Dataset, type SpatialRef } from '../src/s101.ts'

const ref = (rrnm: number, rrid: number, ornt = 1): SpatialRef => ({ rrnm, rrid, ornt })
const mask = (rrnm: number, rrid: number, mind = 1): Mask => ({ rrnm, rrid, mind })
const curve = (...coords: number[]) => ({ coords, inas: [] })

/** A square of four curves, its top one stored backwards, with a hole of one curve. */
function square(masks: Mask[], spas = [ref(RCNM.surface, 1)]): S101Dataset {
  return {
    features: new Map([
      [1, { id: 1, code: 'DepthArea', attrs: [], inas: [], fasc: [], spas, masks }]
    ]),
    curves: new Map([
      [1, curve(0, 0, 9, 0)],
      [2, curve(9, 0, 9, 9)],
      [3, curve(0, 9, 9, 9)],
      [4, curve(0, 9, 0, 0)],
      [5, curve(3, 3, 6, 3, 6, 6, 3, 3)]
    ]),
    composites: new Map([
      [
        1,
        {
          refs: [ref(RCNM.curve, 1), ref(RCNM.curve, 2), ref(RCNM.curve, 3, 2), ref(RCNM.curve, 4)]
        }
      ]
    ]),
    surfaces: new Map([
      [
        1,
        {
          refs: [
            { ...ref(RCNM.composite, 1), usag: 1 },
            { ...ref(RCNM.curve, 5), usag: 2 }
          ]
        }
      ]
    ])
  } as unknown as S101Dataset
}

const LINE = 'LineInstruction:_simple_'

function drawn(ds: S101Dataset, instructions: string) {
  return buildFeatures(ds, new Map([['1', instructions]])).features
}

function lines(ds: S101Dataset, instructions = LINE): number[][][] {
  return drawn(ds, instructions)
    .flatMap((f) => {
      const g = f.getGeometry()
      if (g instanceof MultiLineString) return g.getCoordinates()
      assert.ok(g instanceof LineString)
      return [g.getCoordinates()]
    })
    .map((l) => l.map((c) => toLonLat(c).map((v) => Math.round(v))))
}

const HOLE = [
  [3, 3],
  [6, 3],
  [6, 6],
  [3, 3]
]

test('a boundary leaves out its masked curves and joins the others', () => {
  assert.deepEqual(lines(square([mask(RCNM.curve, 4)])), [
    [
      [0, 0],
      [9, 0],
      [9, 9],
      [0, 9]
    ],
    HOLE
  ])
  assert.deepEqual(lines(square([mask(RCNM.curve, 2, 2)])), [
    [
      [9, 9],
      [0, 9],
      [0, 0],
      [9, 0]
    ],
    HOLE
  ])
})

test('a ring with several masked curves joins only across its start', () => {
  assert.deepEqual(lines(square([mask(RCNM.curve, 2), mask(RCNM.curve, 4)])), [
    [
      [0, 0],
      [9, 0]
    ],
    [
      [9, 9],
      [0, 9]
    ],
    HOLE
  ])
})

test('an open line stays apart at a masked curve', () => {
  const ds = square([mask(RCNM.curve, 2)], [ref(RCNM.composite, 2)])
  ds.composites.set(2, {
    refs: [ref(RCNM.curve, 1), ref(RCNM.curve, 2), ref(RCNM.curve, 3, 2)],
    inas: []
  })
  assert.deepEqual(lines(ds), [
    [
      [0, 0],
      [9, 0]
    ],
    [
      [9, 9],
      [0, 9]
    ]
  ])
})

test('a masked composite curve is left out whole', () => {
  assert.deepEqual(lines(square([mask(RCNM.composite, 1)])), [HOLE])
})

test('a composite curve run backwards keeps its direction around a mask', () => {
  const ds = square([mask(RCNM.curve, 3)], [ref(RCNM.composite, 1, 2)])
  assert.deepEqual(lines(ds), [
    [
      [9, 9],
      [9, 0],
      [0, 0],
      [0, 9]
    ]
  ])
})

test('a line along curves the rule names leaves out the masked ones', () => {
  const ds = square([mask(RCNM.curve, 1)])
  assert.deepEqual(lines(ds, `SpatialReference:Curve|1;${LINE}`), [])
  assert.deepEqual(lines(ds, `SpatialReference:Curve|1;SpatialReference:Curve|2,false;${LINE}`), [
    [
      [9, 9],
      [9, 0]
    ]
  ])
})

test('a curve the rule names is left out with the masked composite curve it is part of', () => {
  const named = `SpatialReference:Curve|1;SpatialReference:Curve|5;${LINE}`
  const masks = [mask(RCNM.composite, 1)]
  assert.deepEqual(lines(square(masks), named), [HOLE])

  // An unmasked part of the feature runs along the curve as well.
  const shared = square(masks, [ref(RCNM.surface, 1), ref(RCNM.composite, 2)])
  shared.composites.set(2, { refs: [ref(RCNM.curve, 1)], inas: [] })
  assert.deepEqual(lines(shared, named), [
    [
      [0, 0],
      [9, 0]
    ],
    HOLE
  ])
})

test('a mask leaves the fill of an area as it is', () => {
  const [plain] = drawn(square([]), 'ColorFill:DEPVS')
  const [masked] = drawn(square([mask(RCNM.curve, 1)]), 'ColorFill:DEPVS')
  assert.equal(masked.getGeometry()?.getType(), 'Polygon')
  assert.deepEqual(masked.getGeometry()?.getExtent(), plain.getGeometry()?.getExtent())
})

test('a mask indicator the standard does not define masks nothing', () => {
  assert.deepEqual(lines(square([mask(RCNM.curve, 4, 255)])), [
    [
      [0, 0],
      [9, 0],
      [9, 9],
      [0, 9],
      [0, 0]
    ],
    HOLE
  ])
})

test('a feature with every curve masked draws no line', () => {
  const masks = [mask(RCNM.composite, 1), mask(RCNM.curve, 5)]
  assert.deepEqual(drawn(square(masks), LINE), [])
})
