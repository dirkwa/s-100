// XSLT portrayal on made-up rules shaped like the S-104 and S-111 catalogues'.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { XsltPortrayer, xsltDataset } from '../src/xslt.ts'
import { coverageSymbol } from '../src/coverage-fill.ts'

const RULES = {
  'main.xsl': `<?xml version="1.0" encoding="UTF-8"?>
<xsl:transform xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="1.0">
  <xsl:include href="Current.xsl"/>
  <xsl:include href="Level.xsl"/>
  <xsl:template match="/"><displayList><xsl:apply-templates select="Dataset/Features/*"/></displayList></xsl:template>
</xsl:transform>`,
  'Current.xsl': `<xsl:transform xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="1.0">
  <xsl:template match="Current[@primitive='Coverage']">
    <coverageInstruction>
      <featureReference><xsl:value-of select="@id"/></featureReference>
      <viewingGroup>33060</viewingGroup>
      <drawingPriority>10</drawingPriority>
      <coverageFill>
        <attributeCode>speed</attributeCode>
        <lookup>
          <label>Slow</label>
          <range lower="0" upper="1" closure="geLtInterval"/>
          <symbol reference="ARROW1" defaultScaleFactor="0.4">
            <rotationAttribute>direction</rotationAttribute>
            <rotationFactor>1.0</rotationFactor>
          </symbol>
        </lookup>
        <lookup>
          <label>Fast</label>
          <range lower="1" closure="geSemiInterval"/>
          <symbol reference="ARROW2">
            <rotationAttribute>direction</rotationAttribute>
            <scaleAttribute>speed</scaleAttribute>
            <scaleFactor>0.2</scaleFactor>
          </symbol>
        </lookup>
      </coverageFill>
    </coverageInstruction>
  </xsl:template>
</xsl:transform>`,
  'Level.xsl': `<xsl:transform xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="1.0">
  <xsl:template match="Level[@primitive='Point']">
    <xsl:if test="height != ''">
      <textInstruction>
        <featureReference><xsl:value-of select="@id"/></featureReference>
        <viewingGroup>28</viewingGroup>
        <drawingPriority>12</drawingPriority>
        <textPoint verticalAlignment="Center">
          <element><text><xsl:value-of select="height"/></text><bodySize>10</bodySize><foreground>CHBLK</foreground></element>
          <offset><x>3.51</x><y>0</y></offset>
        </textPoint>
      </textInstruction>
    </xsl:if>
  </xsl:template>
</xsl:transform>`
}

test('reads the coverage and text instructions the rules write', async () => {
  const items = await new XsltPortrayer(RULES).portray(
    xsltDataset([
      { id: '1', code: 'Current', primitive: 'Coverage' },
      { id: '2', code: 'Level', primitive: 'Point', attributes: { height: 1.25 } },
      { id: '3', code: 'Level', primitive: 'Point', attributes: { height: '' } }
    ])
  )
  assert.deepEqual([...items.keys()], ['1', '2'])
  const [coverage] = items.get('1') ?? []
  assert.equal(coverage.kind, 'coverage')
  assert.equal(coverage.attribute, 'speed')
  assert.deepEqual(coverage.viewingGroups, [33060])
  assert.equal(coverage.priority, 10)
  assert.deepEqual(coverage.lookups, [
    {
      label: 'Slow',
      lower: 0,
      upper: 1,
      closure: 'geLtInterval',
      symbol: {
        reference: 'ARROW1',
        rotationAttribute: 'direction',
        rotationFactor: 1,
        scaleAttribute: undefined,
        scaleFactor: 1,
        defaultScaleFactor: 0.4
      }
    },
    {
      label: 'Fast',
      lower: 1,
      upper: undefined,
      closure: 'geSemiInterval',
      symbol: {
        reference: 'ARROW2',
        rotationAttribute: 'direction',
        rotationFactor: 1,
        scaleAttribute: 'speed',
        scaleFactor: 0.2,
        defaultScaleFactor: 1
      }
    }
  ])
  const [label] = items.get('2') ?? []
  assert.equal(label.kind, 'text')
  assert.equal(label.text, '1.25')
  assert.equal(label.vAlign, 'Center')
  assert.deepEqual(label.offset, [3.51, 0])
  assert.equal(label.fontColor, 'CHBLK')
})

test('places a coverage symbol from its entry', async () => {
  const items = await new XsltPortrayer(RULES).portray(
    xsltDataset([{ id: '1', code: 'Current', primitive: 'Coverage' }])
  )
  const lookups = items.get('1')?.[0].lookups ?? []
  assert.deepEqual(coverageSymbol({ speed: 0.5, direction: 90 }, 'speed', lookups), {
    reference: 'ARROW1',
    rotation: 90,
    scale: 0.4
  })
  assert.deepEqual(coverageSymbol({ speed: 4, direction: 270 }, 'speed', lookups), {
    reference: 'ARROW2',
    rotation: 270,
    scale: 0.8
  })
  assert.equal(coverageSymbol({ speed: NaN, direction: 0 }, 'speed', lookups), undefined)
  assert.equal(coverageSymbol({ speed: 4, direction: NaN }, 'speed', lookups), undefined)
  assert.equal(coverageSymbol({ speed: 4 }, 'speed', lookups), undefined)
  assert.equal(coverageSymbol({ speed: -1, direction: 0 }, 'speed', lookups), undefined)
})

test('includes in either quote style, with the namespaces of the file included', async () => {
  const rules = {
    'main.xsl': `<xsl:transform xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="1.0">
  <xsl:include href='Feature.xsl'/>
  <xsl:template match="/"><displayList><xsl:apply-templates select="Dataset/Features/*"/></displayList></xsl:template>
</xsl:transform>`,
    'Feature.xsl': `<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:p="urn:test" version="1.0">
  <xsl:template match="p:Level[@primitive='Point']">
    <textInstruction>
      <featureReference><xsl:value-of select="@id"/></featureReference>
      <textPoint><element><text><xsl:value-of select="p:height"/></text></element></textPoint>
    </textInstruction>
  </xsl:template>
</xsl:stylesheet>`
  }
  const items = await new XsltPortrayer(rules).portray(
    '<Dataset><Features><q:Level xmlns:q="urn:test" id="9" primitive="Point"><q:height>2.5</q:height></q:Level></Features></Dataset>'
  )
  assert.deepEqual(
    items.get('9')?.map((item) => item.text),
    ['2.5']
  )
})

test('dispatches between templates of the files included', async () => {
  const rules = {
    'main.xsl': `<xsl:transform xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="1.0">
  <xsl:include href="Level.xsl"/>
  <xsl:include href="Height.xsl"/>
  <xsl:template match="/"><displayList><xsl:apply-templates select="Dataset/Features/*"/></displayList></xsl:template>
</xsl:transform>`,
    'Level.xsl': `<xsl:transform xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="1.0">
  <xsl:template match="Level"><xsl:apply-templates select="height"/></xsl:template>
</xsl:transform>`,
    'Height.xsl': `<xsl:transform xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="1.0">
  <xsl:template match="height">
    <textInstruction>
      <featureReference><xsl:value-of select="../@id"/></featureReference>
      <textPoint><element><text><xsl:value-of select="."/></text></element></textPoint>
    </textInstruction>
  </xsl:template>
</xsl:transform>`
  }
  const items = await new XsltPortrayer(rules).portray(
    xsltDataset([{ id: '4', code: 'Level', primitive: 'Point', attributes: { height: 1.5 } }])
  )
  assert.deepEqual(
    items.get('4')?.map((item) => item.text),
    ['1.5']
  )
})

test('refuses an include that binds a prefix the stylesheet binds otherwise', () => {
  assert.throws(
    () =>
      new XsltPortrayer({
        'main.xsl':
          '<xsl:transform xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:p="urn:a"><xsl:include href="b.xsl"/></xsl:transform>',
        'b.xsl': '<xsl:transform xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:p="urn:b"/>'
      }),
    /binds xmlns:p/
  )
})

test('refuses rules that include themselves and names that are not XML', () => {
  assert.throws(
    () =>
      new XsltPortrayer({
        'main.xsl':
          '<xsl:transform xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:include href="main.xsl"/></xsl:transform>'
      }),
    /includes itself/
  )
  assert.throws(
    () => xsltDataset([{ id: '1', code: 'a b', primitive: 'Point' }]),
    /not an XML name/
  )
})
