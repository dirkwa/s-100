// The portrayal catalogue (S-100 Part 9) and the feature catalogue, packed into the one object the portrayal and the renderer read.
import { catalogueToLua, type FeatureCatalogue } from './lua-data.ts'
import type { AreaFillDef, Catalogue, CatalogueNames, LineStyleDef } from './render.ts'

/** Where Part 9 keeps each file type, relative to `portrayal_catalogue.xml`. */
const FOLDERS: Partial<Record<string, string>> = {
  Rule: 'Rules',
  Symbol: 'Symbols',
  LineStyle: 'LineStyles',
  AreaFill: 'AreaFills',
  ColorProfile: 'ColorProfiles'
}

export const PORTRAYAL_CATALOGUE_FILE = 'portrayal_catalogue.xml'

/** Files read at once: the S-101 catalogue lists about a thousand, often fetched over HTTP. */
const PARALLEL_READS = 8

/** A file the portrayal catalogue lists: its type and its path relative to the catalogue. */
export interface CatalogueFile {
  type: string
  path: string
}

/** The files `portrayal_catalogue.xml` lists that the portrayal uses. */
export function catalogueFiles(portrayalCatalogueXml: string): CatalogueFile[] {
  const files: CatalogueFile[] = []
  for (const m of portrayalCatalogueXml.matchAll(
    /<fileName>([^<]+)<\/fileName>\s*<fileType>([^<]+)<\/fileType>/g
  )) {
    const name = m[1].trim()
    const type = m[2].trim()
    const folder = FOLDERS[type]
    // A name with a path in it could point anywhere the reader reaches.
    if (folder === undefined || /[\\/]|^\.\.?$/.test(name)) continue
    files.push({ type, path: `${folder}/${name}` })
  }
  return files
}

export interface CatalogueSources {
  /** Reads a file of the portrayal catalogue by its path relative to `portrayal_catalogue.xml`. */
  readPortrayal: (path: string) => Promise<string>
  /** The feature catalogue (`S-101_FC.xml`). */
  featureCatalogue: string
  /** This package's `lua/host.lua`. */
  hostLua: string
}

/** Reads every file the portrayal catalogue lists and packs it with the feature catalogue. */
export async function buildCatalogue(sources: CatalogueSources): Promise<Catalogue> {
  const pc = await sources.readPortrayal(PORTRAYAL_CATALOGUE_FILE)
  const listed = catalogueFiles(pc)
  const xslt = listed.some((f) => f.type === 'Rule' && f.path === `Rules/${XSLT_MAIN}`)
  const files = xslt
    ? listed.filter((f) => !(f.type === 'Rule' && f.path.endsWith('.xsl')))
    : listed
  const texts = await mapLimited(files, PARALLEL_READS, (f) => sources.readPortrayal(f.path))

  const rules: Record<string, string> = xslt
    ? await xsltRules((path) => sources.readPortrayal(path))
    : {}
  const symbols: Record<string, string> = {}
  const lineStyles: Record<string, LineStyleDef> = {}
  const areaFills: Record<string, AreaFillDef> = {}
  let palettes: Record<string, Record<string, string>> = {}
  files.forEach((f, i) => {
    const name = f.path.slice(f.path.indexOf('/') + 1)
    const stem = name.replace(/\.[^.]+$/, '')
    const text = texts[i]
    switch (f.type) {
      case 'Rule':
        if (name.endsWith('.lua') || name.endsWith('.xsl')) rules[name] = text
        break
      case 'Symbol':
        if (name.endsWith('.svg')) symbols[stem] = compactSvg(text)
        break
      case 'LineStyle':
        if (name.endsWith('.xml')) lineStyles[stem] = lineStyle(text)
        break
      case 'AreaFill': {
        const def = name.endsWith('.xml') ? areaFill(text) : undefined
        if (def) areaFills[stem] = def
        break
      }
      case 'ColorProfile':
        palettes = { ...palettes, ...colorProfile(text) }
        break
    }
  })

  return {
    rules,
    palettes,
    symbols,
    lineStyles,
    areaFills,
    context: contextParameters(pc),
    fcLua: catalogueToLua(featureCatalogue(sources.featureCatalogue)),
    hostLua: sources.hostLua,
    names: catalogueNames(sources.featureCatalogue)
  }
}

const XSLT_MAIN = 'main.xsl'
const INCLUDE = /<xsl:include\s[^>]*?\bhref\s*=\s*(["'])(.+?)\1/g

/**
 * An XSLT catalogue's rules: `main.xsl` and the files it includes, by the
 * names the includes give. Catalogues list rule files in a letter case
 * their includes and file systems need not share (S-122's
 * `MarineProtectedarea.xsl` is `MarineProtectedArea.xsl` on disk and in
 * `main.xsl`), and only what `main.xsl` reaches is ever run.
 */
async function xsltRules(read: CatalogueSources['readPortrayal']): Promise<Record<string, string>> {
  const rules: Record<string, string> = {}
  let next = [XSLT_MAIN]
  while (next.length) {
    const texts = await mapLimited(next, PARALLEL_READS, (name) => read(`Rules/${name}`))
    next.forEach((name, i) => (rules[name] = texts[i]))
    next = [
      ...new Set(
        texts.flatMap((text) =>
          [...text.replace(/<!--[\s\S]*?-->/g, '').matchAll(INCLUDE)].map((m) => m[2])
        )
      )
    ].filter((name) => !Object.hasOwn(rules, name) && !/[\\/]|^\.\.?$/.test(name))
  }
  return rules
}

async function mapLimited<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const out = new Array<R>(items.length)
  let next = 0
  const run = async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run))
  return out
}

function compactSvg(svg: string): string {
  return svg
    .replace(/<\?xml[^>]*\?>/g, '')
    .replace(/<metadata>[\s\S]*?<\/metadata>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function colorProfile(xml: string): Record<string, Record<string, string>> {
  const palettes: Record<string, Record<string, string>> = {}
  for (const m of xml.matchAll(/<palette name="([^"]+)"[^>]*>([\s\S]*?)<\/palette>/g)) {
    const pal: Record<string, string> = {}
    for (const it of m[2].matchAll(
      /<item token="([^"]+)">[\s\S]*?<srgb>\s*<red>(\d+)<\/red>\s*<green>(\d+)<\/green>\s*<blue>(\d+)<\/blue>/g
    )) {
      pal[it[1]] =
        '#' + [it[2], it[3], it[4]].map((v) => Number(v).toString(16).padStart(2, '0')).join('')
    }
    palettes[m[1]] = pal
  }
  return palettes
}

function tagNumber(xml: string, tag: string): number | undefined {
  const m = xml.match(new RegExp(`<${tag}>([^<]+)</${tag}>`))
  return m ? Number(m[1]) : undefined
}

function lineStyle(xml: string): LineStyleDef {
  const pen = xml.match(/<pen width="([^"]+)">\s*<color>([^<]+)<\/color>/)
  return {
    // A composite style of solid lines has no interval; only dashes use it.
    interval: tagNumber(xml, 'intervalLength') ?? 0,
    width: pen ? Number(pen[1]) : 0.32,
    color: pen ? pen[2] : 'CHBLK',
    dashes: [...xml.matchAll(/<dash>\s*<start>([^<]+)<\/start>\s*<length>([^<]+)<\/length>/g)].map(
      (d) => [Number(d[1]), Number(d[2])]
    ),
    symbols: [...xml.matchAll(/<symbol reference="([^"]+)">\s*<position>([^<]+)<\/position>/g)].map(
      (d) => [d[1], Number(d[2])]
    )
  }
}

function areaFill(xml: string): AreaFillDef | undefined {
  const sym = xml.match(/<symbol reference="([^"]+)"/)
  const v1 = xml.match(/<v1>\s*<x>([^<]+)<\/x>\s*<y>([^<]+)<\/y>/)
  const v2 = xml.match(/<v2>\s*<x>([^<]+)<\/x>\s*<y>([^<]+)<\/y>/)
  if (!sym || !v1 || !v2) return undefined
  return {
    symbol: sym[1],
    v1: [Number(v1[1]), Number(v1[2])],
    v2: [Number(v2[1]), Number(v2[2])]
  }
}

function contextParameters(pc: string): Catalogue['context'] {
  return [...pc.matchAll(/<parameter id="([^"]+)"[^>]*>([\s\S]*?)<\/parameter>/g)].map((m) => ({
    name: m[1],
    type: m[2].match(/<type>([^<]+)<\/type>/)?.[1] ?? 'String',
    value: m[2].match(/<default>([^<]*)<\/default>/)?.[1] ?? ''
  }))
}

// The feature catalogue's elements carry an `S100FC:` or similar prefix, or none.
const P = '(?:[\\w-]+:)?'

// Commented-out definitions must not count; CDATA sections are kept whole.
function withoutComments(source: string): string {
  return source.replace(
    /(<!\[CDATA\[[\s\S]*?\]\]>)|<!--[\s\S]*?-->/g,
    (m, cdata?: string) => cdata ?? ''
  )
}

function elements(xml: string, name: string): string[] {
  return [
    ...xml.matchAll(new RegExp(`<${P}${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${P}${name}>`, 'g'))
  ].map((m) => m[1])
}

function text(xml: string, name: string): string | undefined {
  const inner = xml.match(new RegExp(`<${P}${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${P}${name}>`))?.[1]
  return inner === undefined ? undefined : xmlText(inner)
}

const ENTITIES: Partial<Record<string, string>> = {
  lt: '<',
  gt: '>',
  amp: '&',
  quot: '"',
  apos: "'"
}

/** An element's character data: CDATA sections taken as they are, references decoded. */
function xmlText(inner: string): string {
  return inner
    .split(/(<!\[CDATA\[[\s\S]*?\]\]>)/)
    .map((part) =>
      part.startsWith('<![CDATA[')
        ? part.slice(9, -3)
        : part.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (ref, name: string) =>
            name.startsWith('#x') || name.startsWith('#X')
              ? String.fromCodePoint(parseInt(name.slice(2), 16))
              : name.startsWith('#')
                ? String.fromCodePoint(Number(name.slice(1)))
                : (ENTITIES[name] ?? ref)
          )
    )
    .join('')
    .trim()
}

/** Each bound attribute and its upper multiplicity, `null` for unbounded. */
function bindings(xml: string, binding: string): Record<string, number | null> {
  const out: Record<string, number | null> = {}
  for (const b of elements(xml, binding)) {
    const quoted = b.match(new RegExp(`<${P}attribute\\s[^>]*ref=(["'])(.+?)\\1`))?.[2]
    const ref = quoted === undefined ? undefined : xmlText(quoted)
    if (!ref) continue
    const upper = b.match(new RegExp(`<${P}upper(\\s[^>]*)?(?:/>|>([\\s\\S]*?)</${P}upper>)`))
    const attrs: string | undefined = upper?.[1]
    const value = upper?.[2] === undefined ? undefined : xmlText(upper[2])
    const infinite = !value || /infinite=["']true["']/.test(attrs ?? '')
    out[ref] = infinite ? null : Number(value)
  }
  return out
}

/** What the portrayal host needs of the feature catalogue. */
/** The names the feature catalogue gives its types, attributes and listed values. */
export function catalogueNames(source: string): CatalogueNames {
  const xml = withoutComments(source)
  const names: CatalogueNames = { types: {}, attributes: {}, values: {} }
  const named = (element: string, into: Record<string, string>) => {
    for (const e of elements(xml, element)) {
      const code = text(e, 'code')
      const name = text(e, 'name')
      if (code && name) into[code] = name
    }
  }
  named('S100_FC_FeatureType', names.types)
  named('S100_FC_InformationType', names.types)
  named('S100_FC_SimpleAttribute', names.attributes)
  named('S100_FC_ComplexAttribute', names.attributes)
  for (const a of elements(xml, 'S100_FC_SimpleAttribute')) {
    const code = text(a, 'code')
    const labels: Record<string, string> = {}
    for (const v of elements(a, 'listedValue')) {
      const value = text(v, 'code')
      const label = text(v, 'label')
      if (value && label) labels[value] = label
    }
    if (code && Object.keys(labels).length) names.values[code] = labels
  }
  return names
}

export function featureCatalogue(source: string): FeatureCatalogue {
  const xml = withoutComments(source)
  const fc: FeatureCatalogue = {
    simple: {},
    complex: {},
    features: {},
    information: {},
    roles: [],
    informationAssociations: [],
    featureAssociations: []
  }
  for (const a of elements(xml, 'S100_FC_SimpleAttribute')) {
    const code = text(a, 'code')
    if (code) fc.simple[code] = text(a, 'valueType') ?? ''
  }
  for (const a of elements(xml, 'S100_FC_ComplexAttribute')) {
    const code = text(a, 'code')
    if (code) fc.complex[code] = bindings(a, 'subAttributeBinding')
  }
  for (const [kind, element] of [
    ['features', 'S100_FC_FeatureType'],
    ['information', 'S100_FC_InformationType']
  ] as const) {
    const own: Partial<
      Record<string, { bindings: Record<string, number | null>; super?: string }>
    > = {}
    for (const t of elements(xml, element)) {
      const code = text(t, 'code')
      if (code)
        own[code] = { bindings: bindings(t, 'attributeBinding'), super: text(t, 'superType') }
    }
    // A type also has the attributes of its super types; its own binding wins.
    for (const code of Object.keys(own)) {
      const merged: Record<string, number | null> = {}
      const seen = new Set<string>()
      for (let at: string | undefined = code; at && !seen.has(at); at = own[at]?.super) {
        seen.add(at)
        for (const [k, v] of Object.entries(own[at]?.bindings ?? {}))
          if (!Object.hasOwn(merged, k)) merged[k] = v
      }
      fc[kind][code] = { bindings: merged }
    }
  }
  const codes = (element: string) =>
    elements(xml, element)
      .map((e) => text(e, 'code'))
      .filter((c): c is string => c !== undefined)
  fc.roles = codes('S100_FC_Role').sort()
  fc.informationAssociations = codes('S100_FC_InformationAssociation')
  fc.featureAssociations = codes('S100_FC_FeatureAssociation')
  return fc
}
