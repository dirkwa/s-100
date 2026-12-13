// A GML dataset portrayed by a Lua catalogue through host.lua.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readGml } from '../src/gml.ts'
import { gmlDatasetToLua } from '../src/lua-data.ts'
import { Portrayer } from '../src/portray.ts'
import { buildGmlFeatures } from '../src/render.ts'
import Point from 'ol/geom/Point.js'
import LineString from 'ol/geom/LineString.js'
import { toLonLat } from 'ol/proj.js'

const DATASET = `<?xml version="1.0" encoding="UTF-8"?>
<S122:Dataset xmlns:S122="http://www.iho.int/S122/2.0" xmlns:S100="http://www.iho.int/s100gml/5.0"
  xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:xlink="http://www.w3.org/1999/xlink" gml:id="DS">
  <S122:members>
    <S122:MarineProtectedArea gml:id="MPA1">
      <S122:restriction code="1">Anchoring Prohibited</S122:restriction>
      <S122:restriction code="3">Fishing Prohibited</S122:restriction>
      <S122:featureName><S122:name>Reserve</S122:name></S122:featureName>
      <S122:theInformation xlink:href="#R1"/>
      <S122:geometry><S100:surfaceProperty><S100:Surface gml:id="s1"><gml:patches><gml:PolygonPatch>
        <gml:exterior><gml:LinearRing><gml:posList>-22 166 -22 167 -23 167 -23 166 -22 166</gml:posList></gml:LinearRing></gml:exterior>
        <gml:interior><gml:LinearRing><gml:posList>-22.4 166.4 -22.6 166.4 -22.6 166.6 -22.4 166.4</gml:posList></gml:LinearRing></gml:interior>
      </gml:PolygonPatch></gml:patches></S100:Surface></S100:surfaceProperty></S122:geometry>
    </S122:MarineProtectedArea>
    <S122:MarineProtectedArea gml:id="MPA2">
      <S122:geometry><S100:pointProperty><S100:Point gml:id="p1"><gml:pos>-22.1 166.2</gml:pos></S100:Point></S100:pointProperty></S122:geometry>
    </S122:MarineProtectedArea>
    <S122:NauticalInformation gml:id="R1">
      <S122:rxNCode><S122:categoryOfRxN code="4">Wildlife Protection</S122:categoryOfRxN></S122:rxNCode>
    </S122:NauticalInformation>
  </S122:members>
</S122:Dataset>`

// A made-up catalogue asking the host what the IHO rules ask of a feature.
const rules = {
  'main.lua': `
    function CreateSpatialAssociation(kind, id) return kind .. ' ' .. id end
    function CreatePoint(x, y) return x .. ',' .. y end
    function CreateSurface(outer, inner) return { outer, #inner } end
    function PortrayalInitializeContextParameters() end
    function PortrayalMain()
      for _, id in ipairs(HostGetFeatureIDs()) do
        local spatial = HostFeatureGetSpatialAssociations(id)[1]
        local sid = string.match(spatial, ' (.*)$')
        local info = HostFeatureGetAssociatedInformationIDs(id, 'AdditionalInformation', 'theInformation')
        local rxn = info[1] and HostInformationTypeGetSimpleAttribute(info[1], 'rxNCode:1', 'categoryOfRxN')[1]
        local surface = HostGetSpatial(sid)
        OUT[#OUT + 1] = id .. '\\t' .. table.concat({
          spatial,
          table.concat(HostFeatureGetSimpleAttribute(id, '', 'restriction'), '+'),
          table.concat(HostFeatureGetSimpleAttribute(id, 'featureName:1', 'name'), ''),
          rxn or '-',
          table.concat(HostSpatialGetAssociatedFeatureIDs(sid), '+'),
          type(surface) == 'string' and surface or '-'
        }, ';')
      end
    end`
}

test('reads an enumeration written with its code as the code', () => {
  const [mpa] = readGml(DATASET).features
  assert.deepEqual(mpa.attributes.restriction, ['1', '3'])
})

test('takes a member without a geometry property for an information type', () => {
  const ds = readGml(DATASET)
  assert.deepEqual(
    ds.features.map((f) => f.id),
    ['MPA1', 'MPA2']
  )
  assert.deepEqual(
    ds.information.map((i) => i.code),
    ['NauticalInformation']
  )
})

test('portrays a GML dataset with Lua rules through the host', async () => {
  const ds = readGml(DATASET)
  const host = readFileSync(new URL('../lua/host.lua', import.meta.url), 'utf8')
  const portrayer = new Portrayer({ rules, host })
  await portrayer.init()
  const r = await portrayer.portray(gmlDatasetToLua(ds), 'FC = {}', [])
  assert.deepEqual(r.errors, [])
  assert.equal(r.instructions.get('MPA1'), 'Surface Surface|MPA1;1+3;Reserve;4;MPA1;-')
  assert.equal(r.instructions.get('MPA2'), 'Point Point|MPA2;;;-;MPA2;166.2,-22.1')
})

test('draws the instructions on the dataset geometry', () => {
  const ds = readGml(DATASET)
  const instructions = new Map([
    [
      'MPA1',
      'ViewingGroup:31020;LineStyle:_simple_,5.4,0.64,CHGRN;LineInstruction:_simple_;PointInstruction:MPAPoint'
    ]
  ])
  const { features, groups } = buildGmlFeatures(ds.features, instructions)
  assert.deepEqual(
    features.map((f) => f.getGeometry()?.getType()),
    ['MultiLineString', 'Point']
  )
  assert.deepEqual([...groups], [31020])
})

test('draws an item on its augmented point or the spatials it references', () => {
  const ds = readGml(DATASET)
  const instructions = new Map([
    [
      'MPA1',
      'ViewingGroup:31020;AugmentedPoint:GeographicCRS,170,-20;PointInstruction:MPAPoint;' +
        'ClearGeometry;SpatialReference:Point|MPA2;PointInstruction:MPAPoint;' +
        'ClearGeometry;SpatialReference:Curve|MPA1#1;LineStyle:_simple_,5.4,0.64,CHGRN;LineInstruction:_simple_'
    ]
  ])
  const { features } = buildGmlFeatures(ds.features, instructions)
  const lonLat = (c: number[]) => toLonLat(c).map((v) => Math.round(v * 10) / 10)
  const [augmented, referenced, ring] = features.map((f) => f.getGeometry())
  assert.ok(augmented instanceof Point && referenced instanceof Point)
  assert.deepEqual(lonLat(augmented.getCoordinates()), [170, -20])
  assert.deepEqual(lonLat(referenced.getCoordinates()), [166.2, -22.1])
  assert.ok(ring instanceof LineString)
  assert.equal(ring.getCoordinates().length, 4)
})

test('leaves out a feature whose geometry it cannot read, and says so', () => {
  const ds = readGml(
    DATASET.replace(
      '<S100:Point gml:id="p1"><gml:pos>-22.1 166.2</gml:pos></S100:Point>',
      '<gml:Circle gml:id="c1"><gml:posList>-22.1 166.2 -22.2 166.3 -22.1 166.4</gml:posList></gml:Circle>'
    )
  )
  assert.deepEqual(
    ds.features.map((f) => f.id),
    ['MPA1']
  )
  assert.deepEqual(ds.errors, ['MarineProtectedArea MPA2: geometry not read'])
})

test('draws every point an item references', () => {
  const ds = readGml(DATASET)
  const instructions = new Map([
    ['MPA1', 'SpatialReference:Point|MPA2;SpatialReference:Surface|MPA1;PointInstruction:MPAPoint']
  ])
  const { features } = buildGmlFeatures(ds.features, instructions)
  assert.deepEqual(
    features.map((f) => f.getGeometry()?.getType()),
    ['Point', 'Point']
  )
})
