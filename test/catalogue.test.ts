// Packing a portrayal and feature catalogue, on made-up files in the layout of S-100 Part 9.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildCatalogue,
  catalogueFiles,
  catalogueNames,
  featureCatalogue,
  type CatalogueSources
} from '../src/catalogue.ts'

const entry = (tag: string, file: string, type: string) =>
  `<${tag}><fileName>${file}</fileName><fileType>${type}</fileType><fileFormat>X</fileFormat></${tag}>`

const MORE_RULES = Array.from({ length: 10 }, (_, i) => `rule${i}.lua`)

const PORTRAYAL = `<?xml version="1.0"?>
<portrayalCatalogue>
  <colorProfiles>${entry('colorProfile', 'colorProfile.xml', 'ColorProfile')}</colorProfiles>
  <symbols>${entry('symbol', 'BOYCAN01.svg', 'Symbol')}${entry('styleSheet', 'day.css', 'StyleSheet')}</symbols>
  <lineStyles>${entry('lineStyle', 'DASH01.xml', 'LineStyle')}${entry('lineStyle', 'SOLID01.xml', 'LineStyle')}</lineStyles>
  <areaFills>${entry('areaFill', 'DIAMOND1.xml', 'AreaFill')}</areaFills>
  <rules>${entry('ruleFile', 'main.lua', 'Rule')}${entry('ruleFile', '../escape.lua', 'Rule')}${MORE_RULES.map((f) => entry('ruleFile', f, 'Rule')).join('')}</rules>
  <context>
    <parameter id="SafetyContour"><type>Real</type><default>30.0</default></parameter>
    <parameter id="PlainBoundaries"><type>Boolean</type><default>false</default></parameter>
  </context>
</portrayalCatalogue>`

const FILES: Partial<Record<string, string>> = {
  'portrayal_catalogue.xml': PORTRAYAL,
  'ColorProfiles/colorProfile.xml': `<colorProfile>
    <palette name="Day"><item token="CHBLK"><srgb><red>7</red><green>7</green><blue>7</blue></srgb></item></palette>
    <palette name="Night"><item token="CHBLK"><srgb><red>255</red><green>0</green><blue>16</blue></srgb></item></palette>
  </colorProfile>`,
  'Symbols/BOYCAN01.svg': `<?xml version="1.0"?>\n<svg>\n  <metadata>x</metadata>\n  <path d="M0 0"/>\n</svg>`,
  'Symbols/day.css': '.a{}',
  'LineStyles/DASH01.xml': `<lineStyle><intervalLength>5.4</intervalLength><pen width="0.32"><color>CHGRD</color></pen>
    <dash><start>0</start><length>3.6</length></dash><symbol reference="ARROW1"><position>4.5</position></symbol></lineStyle>`,
  'LineStyles/SOLID01.xml': `<compositeLineStyle><lineStyle><pen width="1.28"><color>BKAJ1</color></pen></lineStyle></compositeLineStyle>`,
  'AreaFills/DIAMOND1.xml': `<areaFill><symbol reference="DIAMOND1"/><v1><x>9</x><y>0</y></v1><v2><x>0</x><y>9</y></v2></areaFill>`,
  'Rules/main.lua': 'return 1',
  ...Object.fromEntries(MORE_RULES.map((f) => [`Rules/${f}`, 'return 2']))
}

const FEATURES = `<S100FC:S100_FC_FeatureCatalogue xmlns:S100FC="fc" xmlns:S100Base="b">
  <S100FC:S100_FC_SimpleAttributes>
    <S100FC:S100_FC_SimpleAttribute><S100FC:code>depthRangeMinimumValue</S100FC:code><S100FC:valueType>real</S100FC:valueType></S100FC:S100_FC_SimpleAttribute>
    <S100FC:S100_FC_SimpleAttribute><S100FC:name>Colour</S100FC:name><S100FC:code>colour</S100FC:code><S100FC:valueType>enumeration</S100FC:valueType>
      <S100FC:listedValues>
        <S100FC:listedValue><S100FC:label>White</S100FC:label><S100FC:definition>The colour of snow.</S100FC:definition><S100FC:code>1</S100FC:code></S100FC:listedValue>
        <S100FC:listedValue><S100FC:label>Black</S100FC:label><S100FC:code>2</S100FC:code></S100FC:listedValue>
      </S100FC:listedValues>
    </S100FC:S100_FC_SimpleAttribute>
  </S100FC:S100_FC_SimpleAttributes>
  <S100FC:S100_FC_ComplexAttributes>
    <S100FC:S100_FC_ComplexAttribute><S100FC:name>Feature Name</S100FC:name><S100FC:code>featureName</S100FC:code>
      <S100FC:subAttributeBinding><S100FC:multiplicity><S100Base:lower>0</S100Base:lower><S100Base:upper>1</S100Base:upper></S100FC:multiplicity><S100FC:attribute ref="name"/></S100FC:subAttributeBinding>
    </S100FC:S100_FC_ComplexAttribute>
  </S100FC:S100_FC_ComplexAttributes>
  <S100FC:S100_FC_Roles>
    <S100FC:S100_FC_Role><S100FC:code>theParent</S100FC:code></S100FC:S100_FC_Role>
    <S100FC:S100_FC_Role><S100FC:code>theChild</S100FC:code></S100FC:S100_FC_Role>
  </S100FC:S100_FC_Roles>
  <S100FC:S100_FC_InformationAssociations><S100FC:S100_FC_InformationAssociation><S100FC:code>additionalInformation</S100FC:code></S100FC:S100_FC_InformationAssociation></S100FC:S100_FC_InformationAssociations>
  <S100FC:S100_FC_FeatureAssociations><S100FC:S100_FC_FeatureAssociation><S100FC:code>structureEquipment</S100FC:code></S100FC:S100_FC_FeatureAssociation></S100FC:S100_FC_FeatureAssociations>
  <S100FC:S100_FC_InformationTypes>
    <S100FC:S100_FC_InformationType><S100FC:name>Nautical Information</S100FC:name><S100FC:code>NauticalInformation</S100FC:code></S100FC:S100_FC_InformationType>
  </S100FC:S100_FC_InformationTypes>
  <S100FC:S100_FC_FeatureTypes>
    <S100FC:S100_FC_FeatureType isAbstract="true"><S100FC:code>FeatureType</S100FC:code>
      <S100FC:attributeBinding><S100FC:multiplicity><S100Base:lower>0</S100Base:lower><S100Base:upper xsi:nil="true" infinite="true"/></S100FC:multiplicity><S100FC:attribute ref="featureName"/></S100FC:attributeBinding>
      <S100FC:attributeBinding><S100FC:multiplicity><S100Base:lower>0</S100Base:lower><S100Base:upper>1</S100Base:upper></S100FC:multiplicity><S100FC:attribute ref="colour"/></S100FC:attributeBinding>
    </S100FC:S100_FC_FeatureType>
    <!-- <S100FC:S100_FC_FeatureType><S100FC:name>Old</S100FC:name><S100FC:code>OldArea</S100FC:code></S100FC:S100_FC_FeatureType> -->
    <S100FC:S100_FC_FeatureType><S100FC:name>Depth Area</S100FC:name><S100FC:code>DepthArea</S100FC:code>
      <S100FC:attributeBinding><S100FC:multiplicity><S100Base:lower>1</S100Base:lower><S100Base:upper>1</S100Base:upper></S100FC:multiplicity><S100FC:attribute ref="depthRangeMinimumValue"/></S100FC:attributeBinding>
      <S100FC:attributeBinding><S100FC:multiplicity><S100Base:lower>0</S100Base:lower><S100Base:upper>3</S100Base:upper></S100FC:multiplicity><S100FC:attribute ref="colour"/></S100FC:attributeBinding>
      <S100FC:superType>FeatureType</S100FC:superType>
    </S100FC:S100_FC_FeatureType>
  </S100FC:S100_FC_FeatureTypes>
</S100FC:S100_FC_FeatureCatalogue>`

test('lists the files of the types the portrayal uses, inside their folders', () => {
  assert.deepEqual(
    catalogueFiles(PORTRAYAL).map((f) => f.path),
    [
      'ColorProfiles/colorProfile.xml',
      'Symbols/BOYCAN01.svg',
      'LineStyles/DASH01.xml',
      'LineStyles/SOLID01.xml',
      'AreaFills/DIAMOND1.xml',
      'Rules/main.lua',
      ...MORE_RULES.map((f) => `Rules/${f}`)
    ]
  )
})

test('reduces the feature catalogue to codes, value types and multiplicities', () => {
  const fc = featureCatalogue(FEATURES)
  assert.deepEqual(fc.simple, { depthRangeMinimumValue: 'real', colour: 'enumeration' })
  assert.deepEqual(fc.complex, { featureName: { name: 1 } })
  assert.deepEqual(fc.roles, ['theChild', 'theParent'])
  assert.deepEqual(fc.informationAssociations, ['additionalInformation'])
  assert.deepEqual(fc.featureAssociations, ['structureEquipment'])
  // A type has its super type's attributes too; its own binding of one wins.
  assert.deepEqual(fc.features.DepthArea.bindings, {
    depthRangeMinimumValue: 1,
    colour: 3,
    featureName: null
  })
})

test('names the types, attributes and listed values for people', () => {
  assert.deepEqual(catalogueNames(FEATURES), {
    types: { DepthArea: 'Depth Area', NauticalInformation: 'Nautical Information' },
    attributes: { colour: 'Colour', featureName: 'Feature Name' },
    values: { colour: { '1': 'White', '2': 'Black' } }
  })
})

test('reads the feature catalogue as XML, not as text that looks like it', () => {
  const fc = featureCatalogue(`<FC>
    <!-- <S100_FC_FeatureType><code>Buoy</code><superType>Nowhere</superType></S100_FC_FeatureType> -->
    <S100_FC_FeatureType><code><![CDATA[Buoy]]></code>
      <attributeBinding><multiplicity><upper>&#50;</upper></multiplicity><attribute ref='colour'/></attributeBinding>
      <attributeBinding><multiplicity><upper>1</upper></multiplicity><attribute ref="constructor"/></attributeBinding>
      <attributeBinding><multiplicity><upper><![CDATA[4]]></upper></multiplicity><attribute ref="col&#111;urPattern"/></attributeBinding>
    </S100_FC_FeatureType>
  </FC>`)
  assert.deepEqual(Object.keys(fc.features), ['Buoy'])
  assert.deepEqual(fc.features.Buoy.bindings, { colour: 2, constructor: 1, colourPattern: 4 })
})

test('packs the catalogue from whatever reads its files', async () => {
  const read: string[] = []
  let open = 0
  let mostOpen = 0
  const cat = await buildCatalogue({
    readPortrayal: async (path) => {
      read.push(path)
      mostOpen = Math.max(mostOpen, ++open)
      await new Promise((resolve) => setTimeout(resolve, 1))
      open--
      const file = FILES[path]
      if (file === undefined) throw new Error(path)
      return file
    },
    featureCatalogue: FEATURES,
    hostLua: '-- host'
  })
  assert.ok(!read.some((p) => p.includes('..')))
  assert.equal(read.length, 1 + 6 + MORE_RULES.length)
  assert.ok(mostOpen > 1 && mostOpen <= 8)
  assert.deepEqual(Object.keys(cat.rules), ['main.lua', ...MORE_RULES])
  assert.deepEqual(cat.palettes, { Day: { CHBLK: '#070707' }, Night: { CHBLK: '#ff0010' } })
  assert.equal(cat.symbols.BOYCAN01, '<svg> <path d="M0 0"/> </svg>')
  assert.deepEqual(cat.lineStyles.DASH01, {
    interval: 5.4,
    width: 0.32,
    color: 'CHGRD',
    dashes: [[0, 3.6]],
    symbols: [['ARROW1', 4.5]]
  })
  assert.deepEqual(cat.lineStyles.SOLID01, {
    interval: 0,
    width: 1.28,
    color: 'BKAJ1',
    dashes: [],
    symbols: []
  })
  assert.deepEqual(cat.areaFills.DIAMOND1, { symbol: 'DIAMOND1', v1: [9, 0], v2: [0, 9] })
  assert.deepEqual(cat.context, [
    { name: 'SafetyContour', type: 'Real', value: '30.0' },
    { name: 'PlainBoundaries', type: 'Boolean', value: 'false' }
  ])
  assert.match(cat.fcLua, /DepthArea/)
  assert.equal(cat.hostLua, '-- host')
  assert.equal(cat.names?.types.DepthArea, 'Depth Area')
})

test('packs an XSLT catalogue by the includes of main.xsl, whatever case the listing uses', async () => {
  const files: Partial<Record<string, string>> = {
    'portrayal_catalogue.xml': `<portrayalCatalog>
      <rules><ruleFile><fileName>main.xsl</fileName><fileType>Rule</fileType></ruleFile>
      <ruleFile><fileName>Areaone.xsl</fileName><fileType>Rule</fileType></ruleFile></rules>
    </portrayalCatalog>`,
    'Rules/main.xsl': `<xsl:transform xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
      <!-- <xsl:include href="Disabled.xsl"/> -->
      <xsl:include href="AreaOne.xsl"/><xsl:include href = 'Lines.xsl'/></xsl:transform>`,
    'Rules/AreaOne.xsl': `<xsl:transform xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
      <xsl:include href="Lines.xsl"/><xsl:include href="../outside.xsl"/></xsl:transform>`,
    'Rules/Lines.xsl': '<xsl:transform xmlns:xsl="http://www.w3.org/1999/XSL/Transform"/>'
  }
  const read: string[] = []
  const sources = {
    files,
    readPortrayal(path: string) {
      read.push(path)
      const file = this.files[path]
      return file === undefined ? Promise.reject(new Error(path)) : Promise.resolve(file)
    },
    featureCatalogue: FEATURES,
    hostLua: ''
  } satisfies CatalogueSources & { files: typeof files }
  const cat = await buildCatalogue(sources)
  assert.deepEqual(Object.keys(cat.rules), ['main.xsl', 'AreaOne.xsl', 'Lines.xsl'])
  assert.deepEqual(read.filter((p) => p.startsWith('Rules/')).sort(), [
    'Rules/AreaOne.xsl',
    'Rules/Lines.xsl',
    'Rules/main.xsl'
  ])
})
