// An S-100 GML dataset (S-100 Part 10b, as S-122 and S-123 are encoded):
// its features and information types with their attributes, associations
// and geometry in lon/lat.
import { XmlParser, type XNode } from 'xslt-processor'
import type { Coord, Geom } from './geometry.ts'
import type { XsltFeature } from './xslt.ts'

/** A simple attribute's text, or a complex attribute's sub-attributes. */
export type GmlValue = string | GmlAttributes

/** Attributes by code, each with all its values in document order. */
export type GmlAttributes = Partial<Record<string, GmlValue[]>>

/** A link to another feature or information type (an S-100 association role). */
export interface GmlReference {
  /** The role's code: the element the link is written in. */
  role: string
  /** The `gml:id` it points to. */
  ref: string
  /** The association's code, from `xlink:title`, where the dataset gives it. */
  association?: string
}

export interface GmlObject {
  id: string
  code: string
  attributes: GmlAttributes
  references: GmlReference[]
}

export type GmlPrimitive = 'Point' | 'Curve' | 'Surface'

export interface GmlFeature extends GmlObject {
  primitive?: GmlPrimitive
  geometry?: Geom
}

export interface GmlDataset {
  features: GmlFeature[]
  information: GmlObject[]
  /** The features left out because their geometry could not be read, one line each. */
  errors: string[]
}

const ELEMENT = 1
const TEXT = 3
const CDATA = 4
const XLINK = 'http://www.w3.org/1999/xlink'
const GML_ID = 'gml:id'
/** Spatial objects a dataset lists among its members, referenced by features rather than features themselves. */
const SPATIAL = new Set([
  'Point',
  'MultiPoint',
  'Curve',
  'LineString',
  'CompositeCurve',
  'OrientableCurve',
  'Surface',
  'Polygon'
])
/** What a ring property holds; its other children are metadata. */
const RING = new Set(['Ring', 'LinearRing'])
const CONTAINERS = new Set(['members', 'member', 'imembers', 'imember'])
const INFORMATION_CONTAINERS = new Set(['imembers', 'imember'])

/** Reads a dataset from its GML text. */
export function readGml(xml: string): GmlDataset {
  const doc = new XmlParser().xmlParse(xml)
  const root = elements(doc)[0] as XNode | undefined
  if (!root) throw new Error('no dataset element')
  const spatial = new Map<string, XNode>()
  const objects: { node: XNode; information: boolean }[] = []
  const collect = (node: XNode, information: boolean) => {
    for (const child of elements(node)) {
      if (CONTAINERS.has(child.localName)) {
        collect(child, information || INFORMATION_CONTAINERS.has(child.localName))
        continue
      }
      if (gmlId(child) !== undefined && !SPATIAL.has(child.localName))
        objects.push({ node: child, information })
    }
  }
  collect(root, false)
  for (const node of descendants(root, ...SPATIAL)) {
    const id = gmlId(node)
    if (id !== undefined && !spatial.has(id)) spatial.set(id, node)
  }
  const datasetSrs = srsName(root)
  const geometryOf = (node: XNode) => geometry(node, spatial, datasetSrs)
  const dataset: GmlDataset = { features: [], information: [], errors: [] }
  // GML 5.0 lists information types among the features (S-122 2.0's
  // `members`); what has no geometry property there is one.
  for (const { node, information } of objects) {
    const object = gmlObject(node)
    const property = elements(node).find((n) => n.localName === 'geometry')
    if (information || !property) {
      dataset.information.push(object)
      continue
    }
    const shape = geometryOf(property)
    if (shape) dataset.features.push({ ...object, ...shape })
    else dataset.errors.push(`${object.code} ${object.id}: geometry not read`)
  }
  return dataset
}

/** The dataset's features as the XSLT rules see them: simple attributes only, complex ones left out. */
export function gmlXsltFeatures(dataset: GmlDataset): XsltFeature[] {
  return dataset.features.flatMap((f) => {
    if (!f.primitive) return []
    const attributes: NonNullable<XsltFeature['attributes']> = {}
    for (const [code, values] of Object.entries(f.attributes)) {
      const simple = (values ?? []).filter((v): v is string => typeof v === 'string')
      if (simple.length) attributes[code] = simple.length === 1 ? simple[0] : simple
    }
    return [{ id: f.id, code: f.code, primitive: f.primitive, attributes }]
  })
}

function gmlObject(node: XNode): GmlObject {
  const attributes: GmlAttributes = {}
  const references: GmlReference[] = []
  for (const child of elements(node)) {
    const name = child.localName
    if (name === 'geometry' || name === 'boundedBy') continue
    const href = attribute(child, 'xlink:href') ?? attributeNS(child, XLINK, 'href')
    if (href !== undefined) {
      const association = attribute(child, 'xlink:title') ?? attributeNS(child, XLINK, 'title')
      references.push({
        role: name,
        ref: href.replace(/^#/, ''),
        ...(association && { association })
      })
      continue
    }
    const value = attributeValue(child)
    const list = attributes[name]
    if (list) list.push(value)
    else attributes[name] = [value]
  }
  return { id: gmlId(node) ?? '', code: node.localName, attributes, references }
}

/**
 * An enumeration written as its code with the label beside it
 * (`<restriction code="7">Entry Prohibited</restriction>`) gives its code,
 * the value the rules compare.
 */
function attributeValue(node: XNode): GmlValue {
  const children = elements(node)
  if (!children.length) return attribute(node, 'code') ?? text(node)
  const sub: GmlAttributes = {}
  for (const child of children) {
    const value = attributeValue(child)
    const list = sub[child.localName]
    if (list) list.push(value)
    else sub[child.localName] = [value]
  }
  return sub
}

/** A feature's geometry, from the property inside its `geometry` element or the spatial member it links to. */
function geometry(
  property: XNode,
  spatial: Map<string, XNode>,
  inheritedSrs: string | undefined
): { primitive: GmlPrimitive; geometry: Geom } | undefined {
  for (const prop of elements(property)) {
    const shape = spatialChild(prop)
    const href = attribute(prop, 'xlink:href') ?? attributeNS(prop, XLINK, 'href')
    const node = shape ?? (href === undefined ? undefined : spatial.get(href.replace(/^#/, '')))
    if (!node) continue
    const read = new SpatialReader(spatial)
    const geom = read.shape(node, srsName(node) ?? inheritedSrs)
    if (geom) return { primitive: primitiveOf(geom), geometry: geom }
  }
  return undefined
}

function primitiveOf(geom: Geom): GmlPrimitive {
  switch (geom.type) {
    case 'Point':
    case 'MultiPoint':
      return 'Point'
    case 'LineString':
      return 'Curve'
    case 'Polygon':
      return 'Surface'
  }
}

class SpatialReader {
  private readonly seen = new Set<string>()
  private readonly spatial: Map<string, XNode>

  constructor(spatial: Map<string, XNode>) {
    this.spatial = spatial
  }

  shape(node: XNode, srs: string | undefined): Geom | undefined {
    const latFirst = latitudeFirst(srsName(node) ?? srs)
    switch (node.localName) {
      case 'Point': {
        const coord = coords(descendantText(node, 'pos'), latFirst)[0] as Coord | undefined
        return coord && { type: 'Point', coord }
      }
      case 'MultiPoint': {
        const own = srsName(node) ?? srs
        const points = descendants(node, 'Point').flatMap((p) =>
          coords(descendantText(p, 'pos'), latitudeFirst(srsName(p) ?? own))
        )
        return { type: 'MultiPoint', coords: points, z: points.map(() => 0) }
      }
      case 'Curve':
      case 'LineString':
      case 'CompositeCurve':
      case 'OrientableCurve': {
        const line = this.curve(node, srs)
        return line.length ? { type: 'LineString', lines: [line] } : undefined
      }
      case 'Surface':
      case 'Polygon': {
        const rings = this.rings(node, srs)
        return rings.length ? { type: 'Polygon', rings } : undefined
      }
      default:
        return undefined
    }
  }

  /** A curve's coordinates, its members joined and reversed where an orientation says so. */
  curve(node: XNode, srs: string | undefined): Coord[] {
    const own = srsName(node) ?? srs
    const id = gmlId(node)
    if (id !== undefined) {
      if (this.seen.has(id)) throw new Error(`curve ${id} contains itself`)
      this.seen.add(id)
    }
    try {
      switch (node.localName) {
        case 'OrientableCurve': {
          const base = this.member(
            elements(node).find((n) => n.localName === 'baseCurve'),
            own
          )
          return attribute(node, 'orientation') === '-' ? base.reverse() : base
        }
        case 'CompositeCurve':
        case 'Ring':
          return elements(node)
            .filter((n) => n.localName === 'curveMember')
            .reduce<Coord[]>((line, m) => join(line, this.member(m, own)), [])
        default:
          return descendants(node, 'posList', 'pos').flatMap((p) =>
            coords(text(p), latitudeFirst(own))
          )
      }
    } finally {
      if (id !== undefined) this.seen.delete(id)
    }
  }

  private member(property: XNode | undefined, srs: string | undefined): Coord[] {
    if (!property) return []
    const inline = spatialChild(property)
    const href = attribute(property, 'xlink:href') ?? attributeNS(property, XLINK, 'href')
    const node =
      inline ?? (href === undefined ? undefined : this.spatial.get(href.replace(/^#/, '')))
    return node ? this.curve(node, srs) : []
  }

  private rings(node: XNode, srs: string | undefined): Coord[][] {
    const own = srsName(node) ?? srs
    const patch = descendants(node, 'PolygonPatch')[0] ?? node
    const boundaries = elements(patch).filter(
      (n) => n.localName === 'exterior' || n.localName === 'interior'
    )
    return boundaries
      .map((b) => {
        const ring = elements(b).find((n) => RING.has(n.localName))
        return ring ? this.curve(ring, own) : []
      })
      .filter((ring) => ring.length >= 4)
  }
}

/** The geometry a property holds inline, past any metadata (such as `maskReference`) before it. */
function spatialChild(property: XNode): XNode | undefined {
  return elements(property).find((n) => SPATIAL.has(n.localName))
}

/** Joins a curve member to the line so far, dropping the point they share. */
function join(line: Coord[], next: Coord[]): Coord[] {
  if (!line.length) return [...next]
  const last = line[line.length - 1]
  const shared = next.length > 0 && next[0][0] === last[0] && next[0][1] === last[1]
  return line.concat(shared ? next.slice(1) : next)
}

/** EPSG:4326 orders latitude first; CRS84 and a CRS named by nothing else, longitude first. */
function latitudeFirst(srs: string | undefined): boolean {
  if (srs === undefined) return true
  if (/CRS:?84/i.test(srs)) return false
  return /4326/.test(srs)
}

function coords(list: string | undefined, latFirst: boolean): Coord[] {
  const values = (list ?? '').trim().split(/\s+/).filter(Boolean).map(Number)
  const out: Coord[] = []
  for (let i = 0; i + 1 < values.length; i += 2) {
    const [a, b] = [values[i], values[i + 1]]
    out.push(latFirst ? [b, a] : [a, b])
  }
  return out
}

function srsName(node: XNode): string | undefined {
  const own = attribute(node, 'srsName')
  if (own !== undefined) return own
  const envelope = descendants(node, 'Envelope').find(
    (n) => n.parentNode.localName === 'boundedBy' && n.parentNode.parentNode === node
  )
  return envelope && attribute(envelope, 'srsName')
}

function elements(node: XNode): XNode[] {
  return node.childNodes.filter((n) => n.nodeType === ELEMENT)
}

/** Descendants with any of the names, in document order. */
function descendants(node: XNode, ...localNames: string[]): XNode[] {
  const out: XNode[] = []
  const walk = (n: XNode) => {
    for (const child of elements(n)) {
      if (localNames.includes(child.localName)) out.push(child)
      walk(child)
    }
  }
  walk(node)
  return out
}

function descendantText(node: XNode, localName: string): string | undefined {
  const found = descendants(node, localName)[0] as XNode | undefined
  return found && text(found)
}

function gmlId(node: XNode): string | undefined {
  return attribute(node, GML_ID) ?? attributeNS(node, 'http://www.opengis.net/gml/3.2', 'id')
}

function attribute(node: XNode, name: string): string | undefined {
  const value: unknown = node.getAttributeValue(name)
  return typeof value === 'string' ? value : undefined
}

function attributeNS(node: XNode, namespace: string, localName: string): string | undefined {
  const value: unknown = node.getAttributeNS(namespace, localName)
  return typeof value === 'string' ? value : undefined
}

function text(node: XNode): string {
  return node.childNodes
    .filter((n) => n.nodeType === TEXT || n.nodeType === CDATA)
    .map((n) => String(n.nodeValue))
    .join('')
    .trim()
}
