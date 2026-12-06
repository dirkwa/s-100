// Update files applied to their base cells. The fixtures and expected values come from GDAL's S-101
// update tests (autotest/ogr/ogr_s101_update.py, MIT), see test/data/gdal/README.md.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readCell, readS101, RCNM } from '../src/s101.ts'
import { readRecords } from '../src/s101-records.ts'
import { applyUpdate, baseCell, type AttrTree } from '../src/s101-update.ts'

const data = (name: string) =>
  new Uint8Array(readFileSync(new URL(`./data/gdal/${name}`, import.meta.url)))
const open = (name: string, updates = [`${name}.001`]) =>
  readS101(data(`${name}.000`), updates.map(data))
const cell = (name: string) => readCell(data(`${name}.000`), [data(`${name}.001`)])

const simplify = (trees: AttrTree[]): unknown[] =>
  trees.map((t) => (t.children.length ? { [t.code]: simplify(t.children) } : { [t.code]: t.value }))

test('points are inserted, deleted and moved', () => {
  const ds = open('point_2d_update')
  assert.equal(ds.edition, '10.1')
  assert.equal(ds.updates, 1)
  assert.deepEqual(
    [...ds.points].map(([id, p]) => [id, p.x, p.y]),
    [
      [1, 2.5, 49.5],
      [3, 3, 30],
      [4, 4, 40],
      [5, 5, 50]
    ]
  )
})

test('a 3-D point keeps its depth', () => {
  const p = open('point_3d_update').points.get(1)!
  assert.deepEqual([p.x, p.y, p.z], [-2.5, -49.5, -15.5])
})

test('multipoint coordinates follow the coordinate control', () => {
  assert.deepEqual(open('multipoint_2d_update').multipoints.get(1)!.pts, [
    1,
    11,
    NaN,
    3,
    -49,
    NaN,
    -3,
    -48,
    NaN,
    3,
    48,
    NaN
  ])
  assert.deepEqual(
    open('multipoint_3d_update').multipoints.get(10)!.pts,
    [-2.5, -49.5, -15.5, 3.5, 48.5, -15.5]
  )
})

test('a curve gets new coordinates and end points', () => {
  const c = open('curve_update').curves.get(1)!
  assert.deepEqual(c.coords, [3, 50, 2.1, 49.1, 2, 49])
  assert.deepEqual([c.begin, c.end], [20, 10])
})

test('composite curve components follow the component control', () => {
  assert.deepEqual(open('compositecurve_update').composites.get(1)!.refs, [
    { rrnm: RCNM.curve, rrid: 2, ornt: 1 },
    { rrnm: RCNM.curve, rrid: 3, ornt: 1 }
  ])
})

test('a surface ring is replaced', () => {
  const s = open('surface_update').surfaces.get(1)!
  assert.deepEqual(s.refs, [
    { rrnm: RCNM.curve, rrid: 1, ornt: 2, usag: 1 },
    { rrnm: RCNM.curve, rrid: 20, ornt: 1, usag: 2 }
  ])
  assert.deepEqual(s.inas, [
    { rrnm: RCNM.information, rrid: 1, association: 'SpatialAssociation', role: 'defines' }
  ])
})

test('feature spatial associations, masks and identifier are updated', () => {
  const f = open('feature_spas_mask_update').features.get(12)!
  assert.deepEqual(
    f.spas.map((s) => [s.rrnm, s.rrid, s.smin, s.smax]),
    [
      [RCNM.surface, 1, 1000, 2000],
      [RCNM.surface, 1, 10000, 20000]
    ]
  )
  assert.deepEqual(f.masks, [{ rrnm: RCNM.curve, rrid: 1, mind: 1 }])
  assert.deepEqual(cell('feature_spas_mask_update').records.get('100:12')!.foid, {
    agen: 54321,
    fidn: 12000,
    fids: 100
  })
})

test('nested attributes and information associations are updated', () => {
  const r = cell('information_type_update').records.get('150:1')!
  assert.equal(r.rver, 2)
  assert.deepEqual(simplify(r.attr), [
    { spatialAccuracy: [{ horizontalPositionUncertainty: [{ uncertaintyFixed: '3.5' }] }] },
    {
      lightSector: [
        { sectorInformation: [{ language: 'EN' }, { text: 'my text' }] },
        { sectorInformation: [{ language: 'GER' }, { text: 'mein Text' }] },
        { sectorInformation: [{ language: 'FR' }, { text: 'mon texte' }] },
        { colour: '1' },
        { colour: '2' }
      ]
    }
  ])
  assert.deepEqual(
    r.inas.map((a) => [a.rrid, a.association, a.role, simplify(a.attrs)]),
    [
      [1, 'SpatialAssociation', 'defines', [{ text: 'assoc with 1 modified' }]],
      [10, 'SpatialAssociation', 'defines', [{ text: 'assoc with 10 re-added' }]]
    ]
  )
})

test('feature attributes and the attributes of its associations are updated', () => {
  const r = cell('feature_update_attr_inas_fasc').records.get('100:1')!
  assert.deepEqual(simplify(r.attr), [{ text: 'my text ATTR updated' }])
  assert.deepEqual(simplify(r.inas[0].attrs), [{ text: 'my text INAS updated' }])
  assert.deepEqual(
    r.fasc.map((a) => [a.rrid, a.association, a.role, simplify(a.attrs)]),
    [[1, 'StructureEquipment', 'defines', [{ text: 'my text FASC updated' }]]]
  )
})

test('a cancelled cell has no records left', () => {
  const ds = open('cancelled')
  assert.equal(ds.cancelled, true)
  assert.equal(ds.edition, '0')
  assert.equal(ds.features.size + ds.points.size + ds.curves.size + ds.surfaces.size, 0)
})

test('without updates the base cell is read as it is', () => {
  const ds = open('point_2d_update', [])
  assert.equal(ds.updates, 0)
  assert.equal(ds.edition, '10.0')
  assert.deepEqual([...ds.points.keys()], [1, 2, 3])
})

test('an update applied twice is rejected', () => {
  assert.throws(
    () => open('point_2d_update', ['point_2d_update.001', 'point_2d_update.001']),
    /does not follow/
  )
})

test('a base cell given as an update is rejected', () => {
  assert.throws(() => open('point_2d_update', ['point_2d_update.000']), /not an update file/)
})

const records = (name: string) => readRecords(data(name))

test('an update file given as the base cell is rejected', () => {
  assert.throws(() => readS101(data('cancelled.001')), /not a base cell/)
})

test('an update for another cell is rejected', () => {
  const u = records('point_2d_update.001')
  u.info.name = 'other cell.001'
  assert.throws(() => {
    applyUpdate(baseCell(records('point_2d_update.000')), u)
  }, /another cell/)
})

test('an update that skips one is rejected', () => {
  const u = records('point_2d_update.001')
  u.info.edition = '10.2'
  assert.throws(() => {
    applyUpdate(baseCell(records('point_2d_update.000')), u)
  }, /does not follow/)
})

test('a curve component that does not exist is rejected', () => {
  const u = records('compositecurve_update.001')
  const cc = u.records.findLast((r) => r.tag === 'CCID' && r.cuco.length)!
  cc.cuco[0].rrid = 99
  assert.throws(() => {
    applyUpdate(baseCell(records('compositecurve_update.000')), u)
  }, /missing record 120:99/)
})

test('a coordinate update with no entries is rejected', () => {
  const u = records('multipoint_2d_update.001')
  const mp = u.records.find((r) => r.coordControl)!
  mp.coordControl = { ...mp.coordControl!, count: 0 }
  mp.coords = undefined
  assert.throws(() => {
    applyUpdate(baseCell(records('multipoint_2d_update.000')), u)
  }, /count 0/)
})

test('an update finds an attribute in any of the base record ATTR fields', () => {
  const base = records('feature_update_attr_inas_fasc.000')
  const f = base.records.find((r) => r.tag === 'FRID' && r.rcid === 1)!
  f.attr.unshift([{ code: 'categoryOfLandmark', atix: 1, paix: 0, atin: 1, value: '5' }])
  const cell = baseCell(base)
  applyUpdate(cell, records('feature_update_attr_inas_fasc.001'))
  assert.deepEqual(simplify(cell.records.get('100:1')!.attr), [
    { categoryOfLandmark: '5' },
    { text: 'my text ATTR updated' }
  ])
})

test('an association update changes the link with its association and role', () => {
  const base = records('feature_update_attr_inas_fasc.000')
  const f = base.records.find((r) => r.tag === 'FRID' && r.rcid === 1)!
  f.fasc.unshift({ ...f.fasc[0], role: 'other', attrs: [] })
  const cell = baseCell(base)
  applyUpdate(cell, records('feature_update_attr_inas_fasc.001'))
  const r = cell.records.get('100:1')!
  assert.deepEqual(
    r.fasc.map((a) => [a.role, simplify(a.attrs)]),
    [
      ['other', []],
      ['defines', [{ text: 'my text FASC updated' }]]
    ]
  )
})

test('a rejected update leaves the cell as it was, so the corrected update still applies', () => {
  const cell = baseCell(records('point_2d_update.000'))
  const before = structuredClone([...cell.records])
  const bad = records('point_2d_update.001')
  bad.records.findLast((r) => r.ruin === 3)!.rver = 99
  assert.throws(() => {
    applyUpdate(cell, bad)
  }, /RVER 99/)
  assert.equal(cell.info.edition, '10.0')
  assert.equal(cell.updates, 0)
  assert.deepEqual([...cell.records], before)
  applyUpdate(cell, records('point_2d_update.001'))
  assert.equal(cell.info.edition, '10.1')
})

test('an update after a cancellation is rejected', () => {
  const cell = baseCell(records('cancelled.000'))
  applyUpdate(cell, records('cancelled.001'))
  const next = records('point_2d_update.001')
  next.info.name = cell.info.name.replace(/000$/, '002')
  assert.throws(() => {
    applyUpdate(cell, next)
  }, /is cancelled/)
})

test('an association deletion must name the link with its association and role', () => {
  const u = records('feature_update_attr_inas_fasc.001')
  const f = u.records.find((r) => r.tag === 'FRID' && r.fasc.length)!
  f.fasc[0] = { ...f.fasc[0], instruction: 2, role: 'other', attrs: [] }
  assert.throws(() => {
    applyUpdate(baseCell(records('feature_update_attr_inas_fasc.000')), u)
  }, /association with .* not found/)
})

test('reading a cell leaves the parsed records as they were', () => {
  const file = records('information_type_update.000')
  baseCell(file)
  assert.doesNotThrow(() => baseCell(file))
})
