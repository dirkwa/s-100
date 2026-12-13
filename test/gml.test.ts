// S-100 GML on a made-up dataset shaped like an S-122 one.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gmlXsltFeatures, readGml } from '../src/gml.ts'
import { XsltPortrayer, xsltDataset } from '../src/xslt.ts'
import { buildGeometryFeatures } from '../src/render.ts'

const DATASET = `<?xml version="1.0" encoding="UTF-8"?>
<S122:Dataset xmlns:S122="http://www.iho.int/S122/gml/cs0/1.0" xmlns:S100="http://www.iho.int/s100gml/5.0"
  xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:xlink="http://www.w3.org/1999/xlink" gml:id="DS">
  <gml:boundedBy><gml:Envelope srsName="http://www.opengis.net/def/crs/EPSG/0/4326">
    <gml:lowerCorner>-23 166</gml:lowerCorner><gml:upperCorner>-22 167</gml:upperCorner>
  </gml:Envelope></gml:boundedBy>
  <members>
    <S100:Curve gml:id="c1"><gml:segments><gml:LineStringSegment>
      <gml:posList>-22.0 166.0 -22.0 166.5</gml:posList>
    </gml:LineStringSegment></gml:segments></S100:Curve>
    <S100:Curve gml:id="c2"><gml:segments><gml:LineStringSegment>
      <gml:posList>-22.5 166.5 -22.0 166.5</gml:posList>
    </gml:LineStringSegment></gml:segments></S100:Curve>
    <S122:MarineProtectedArea gml:id="MPA1">
      <featureName><name>Reserve &amp; lagoon</name><language>eng</language></featureName>
      <restriction>1</restriction>
      <restriction>3</restriction>
      <categoryOfMarineProtectedArea>2</categoryOfMarineProtectedArea>
      <S122:theRxN xlink:href="#R1" xlink:title="associatedRxN"/>
      <geometry><S100:surfaceProperty><S100:Surface gml:id="s1"><gml:patches><gml:PolygonPatch>
        <gml:exterior><gml:LinearRing><gml:posList>-22 166 -22 167 -23 167 -23 166 -22 166</gml:posList></gml:LinearRing></gml:exterior>
        <gml:interior><gml:LinearRing><gml:posList>-22.4 166.4 -22.6 166.4 -22.6 166.6 -22.4 166.4</gml:posList></gml:LinearRing></gml:interior>
      </gml:PolygonPatch></gml:patches></S100:Surface></S100:surfaceProperty></geometry>
    </S122:MarineProtectedArea>
    <S122:MarineProtectedArea gml:id="MPA2">
      <geometry><S100:curveProperty><S100:CompositeCurve gml:id="cc1">
        <gml:curveMember xlink:href="#c1"/>
        <gml:curveMember><S100:OrientableCurve gml:id="oc1" orientation="-"><gml:baseCurve xlink:href="#c2"/></S100:OrientableCurve></gml:curveMember>
      </S100:CompositeCurve></S100:curveProperty></geometry>
    </S122:MarineProtectedArea>
    <S122:MarineProtectedArea gml:id="MPA3">
      <geometry><S100:pointProperty><S100:Point gml:id="p1" srsName="urn:ogc:def:crs:OGC:1.3:CRS84"><gml:pos>166.2 -22.1</gml:pos></S100:Point></S100:pointProperty></geometry>
    </S122:MarineProtectedArea>
  </members>
  <imember>
    <S122:Restrictions gml:id="R1">
      <textContent><information><text>No anchoring in the lagoon.</text></information></textContent>
      <S122:isApplicableTo xlink:href="#MPA1"/>
    </S122:Restrictions>
  </imember>
</S122:Dataset>`

test('reads features, information types, attributes and associations', () => {
  const ds = readGml(DATASET)
  assert.deepEqual(
    ds.features.map((f) => [f.id, f.code, f.primitive]),
    [
      ['MPA1', 'MarineProtectedArea', 'Surface'],
      ['MPA2', 'MarineProtectedArea', 'Curve'],
      ['MPA3', 'MarineProtectedArea', 'Point']
    ]
  )
  const [mpa] = ds.features
  assert.deepEqual(mpa.attributes.restriction, ['1', '3'])
  assert.deepEqual(mpa.attributes.featureName, [{ name: ['Reserve & lagoon'], language: ['eng'] }])
  assert.deepEqual(mpa.references, [{ role: 'theRxN', ref: 'R1', association: 'associatedRxN' }])
  assert.deepEqual(ds.information, [
    {
      id: 'R1',
      code: 'Restrictions',
      attributes: {
        textContent: [{ information: [{ text: ['No anchoring in the lagoon.'] }] }]
      },
      references: [{ role: 'isApplicableTo', ref: 'MPA1' }]
    }
  ])
})

test('reads geometry in lon/lat, following links and orientation', () => {
  const [surface, curve, point] = readGml(DATASET).features
  assert.deepEqual(surface.geometry, {
    type: 'Polygon',
    rings: [
      [
        [166, -22],
        [167, -22],
        [167, -23],
        [166, -23],
        [166, -22]
      ],
      [
        [166.4, -22.4],
        [166.4, -22.6],
        [166.6, -22.6],
        [166.4, -22.4]
      ]
    ]
  })
  assert.deepEqual(curve.geometry, {
    type: 'LineString',
    lines: [
      [
        [166, -22],
        [166.5, -22],
        [166.5, -22.5]
      ]
    ]
  })
  assert.deepEqual(point.geometry, { type: 'Point', coord: [166.2, -22.1] })
})

test('finds geometry past property metadata, inside other features and in member CRSs', () => {
  const xml = `<D xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:xlink="http://www.w3.org/1999/xlink"
    srsName="EPSG:4326"><members>
    <F gml:id="a"><geometry><curveProperty><Curve gml:id="inline"><gml:posList>-22 166 -22 167</gml:posList></Curve></curveProperty></geometry></F>
    <F gml:id="b"><geometry><curveProperty xlink:href="#inline"/></geometry></F>
    <F gml:id="c"><geometry><surfaceProperty><maskReference>m</maskReference><Surface gml:id="s"><gml:patches><gml:PolygonPatch>
      <gml:exterior><gml:LinearRing><gml:posList>-22 166 -22 167 -23 167 -22 166</gml:posList></gml:LinearRing></gml:exterior>
    </gml:PolygonPatch></gml:patches></Surface></surfaceProperty></geometry></F>
    <F gml:id="d"><geometry><pointProperty><MultiPoint gml:id="mp">
      <gml:pointMember><Point gml:id="p" srsName="urn:ogc:def:crs:OGC:1.3:CRS84"><gml:pos>166.2 -22.1</gml:pos></Point></gml:pointMember>
      <gml:pointMember><Point gml:id="q"><gml:pos>-22.3 166.4</gml:pos></Point></gml:pointMember>
    </MultiPoint></pointProperty></geometry></F>
  </members></D>`
  const [a, b, c, d] = readGml(xml).features
  assert.deepEqual(b.geometry, a.geometry)
  assert.deepEqual(c.primitive, 'Surface')
  assert.deepEqual(d.geometry, {
    type: 'MultiPoint',
    coords: [
      [166.2, -22.1],
      [166.4, -22.3]
    ],
    z: [0, 0]
  })
})

test('refuses a curve that contains itself', () => {
  const xml = `<D xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:xlink="http://www.w3.org/1999/xlink"><members>
    <CompositeCurve gml:id="loop"><gml:curveMember xlink:href="#loop"/></CompositeCurve>
    <F gml:id="f"><geometry><curveProperty xlink:href="#loop"/></geometry></F>
  </members></D>`
  assert.throws(() => readGml(xml), /contains itself/)
})

const RULES = {
  'main.xsl': `<xsl:transform xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="1.0">
  <xsl:template match="/"><displayList><xsl:apply-templates select="Dataset/Features/*"/></displayList></xsl:template>
  <xsl:template match="MarineProtectedArea[@primitive='Surface']">
    <xsl:if test="restriction = '1'">
      <pointInstruction>
        <featureReference><xsl:value-of select="@id"/></featureReference>
        <viewingGroup>12210</viewingGroup><drawingPriority>15</drawingPriority>
        <symbol reference="MPA"/>
      </pointInstruction>
    </xsl:if>
    <lineInstruction>
      <featureReference><xsl:value-of select="@id"/></featureReference>
      <viewingGroup>12210</viewingGroup><drawingPriority>15</drawingPriority>
      <lineStyle><intervalLength>3.5</intervalLength><pen width="0.64"><color>TESTA</color></pen>
        <dash><start>0.0</start><length>1.75</length></dash></lineStyle>
    </lineInstruction>
    <areaInstruction>
      <featureReference><xsl:value-of select="@id"/></featureReference>
      <viewingGroup>12210</viewingGroup><drawingPriority>15</drawingPriority>
      <colorFill><color transparency="0.80">TESTB</color></colorFill>
    </areaInstruction>
  </xsl:template>
  <xsl:template match="MarineProtectedArea[@primitive='Curve']">
    <lineInstruction>
      <featureReference><xsl:value-of select="@id"/></featureReference>
      <lineStyleReference reference="DASH01"/>
    </lineInstruction>
  </xsl:template>
</xsl:transform>`
}

test('portrays a GML dataset with line and area instructions', async () => {
  const ds = readGml(DATASET)
  const items = await new XsltPortrayer(RULES).portray(xsltDataset(gmlXsltFeatures(ds)))
  assert.deepEqual(
    items.get('MPA1')?.map((i) => [i.kind, i.ref, i.color, i.width, i.dash, i.transparency]),
    [
      ['point', 'MPA', undefined, undefined, undefined, undefined],
      ['line', '_simple_', 'TESTA', 0.64, [1.75, 1.75], undefined],
      ['fill', 'TESTB', undefined, undefined, undefined, 0.8]
    ]
  )
  assert.deepEqual(
    items.get('MPA2')?.map((i) => [i.kind, i.ref]),
    [['line', 'DASH01']]
  )

  const { features, groups } = buildGeometryFeatures(ds.features, items)
  assert.deepEqual(
    features.map((f) => f.getGeometry()?.getType()),
    ['Point', 'MultiLineString', 'Polygon', 'LineString']
  )
  assert.deepEqual([...groups], [12210])
})
