// The dataset and feature catalogue as Lua table constructors, so the rules never cross back into JS.
import { RCNM, type AttrNode, type InfoAssoc, type S101Dataset, type SpatialRef } from './s101.ts'
import type { GmlAttributes, GmlDataset, GmlReference } from './gml.ts'
import type { Geom } from './geometry.ts'

export interface FeatureCatalogue {
  simple: Record<string, string>
  complex: Record<string, Record<string, number | null>>
  features: Record<string, { bindings: Record<string, number | null> }>
  information: Record<string, { bindings: Record<string, number | null> }>
  roles: string[]
  informationAssociations: string[]
  featureAssociations: string[]
}

const KIND: Record<number, string> = {
  [RCNM.point]: 'Point',
  [RCNM.multipoint]: 'MultiPoint',
  [RCNM.curve]: 'Curve',
  [RCNM.composite]: 'CompositeCurve',
  [RCNM.surface]: 'Surface'
}

export function spatialId(rrnm: number, rrid: number): string {
  return `${KIND[rrnm] ?? rrnm}|${rrid}`
}

function str(s: string): string {
  return (
    '"' +
    s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r') +
    '"'
  )
}

/** `s` as a quoted Lua string literal that reads back as `s`. */
export { str as luaString }

function num(n: number): string {
  return Number.isFinite(n) ? String(n) : 'nil'
}

function attrs(list: AttrNode[]): string {
  return (
    '{' +
    list
      .map(
        (a) =>
          `{c=${str(a.code)},v=${str(a.value)}${a.children.length ? ',k=' + attrs(a.children) : ''}}`
      )
      .join(',') +
    '}'
  )
}

function inas(list: InfoAssoc[]): string {
  return (
    '{' +
    list
      .map((i) => `{i=${str(String(i.rrid))},a=${str(i.association)},r=${str(i.role)}}`)
      .join(',') +
    '}'
  )
}

function refs(list: SpatialRef[]): string {
  return (
    '{' +
    list
      .map(
        (r) =>
          `{s=${str(spatialId(r.rrnm, r.rrid))},o=${r.ornt}${r.smin ? `,mn=${r.smin}` : ''}${r.smax ? `,mx=${r.smax}` : ''}${r.usag ? `,u=${r.usag}` : ''}}`
      )
      .join(',') +
    '}'
  )
}

/** Every spatial a feature reaches, its own and those its geometry is built from. */
function reachable(ds: S101Dataset, rrnm: number, rrid: number, out: Set<string>) {
  const id = spatialId(rrnm, rrid)
  if (out.has(id)) return
  out.add(id)
  if (rrnm === RCNM.curve) {
    const c = ds.curves.get(rrid)
    if (c?.begin !== undefined) out.add(spatialId(RCNM.point, c.begin))
    if (c?.end !== undefined) out.add(spatialId(RCNM.point, c.end))
  } else if (rrnm === RCNM.composite) {
    for (const r of ds.composites.get(rrid)?.refs ?? []) reachable(ds, r.rrnm, r.rrid, out)
  } else if (rrnm === RCNM.surface) {
    for (const r of ds.surfaces.get(rrid)?.refs ?? []) reachable(ds, r.rrnm, r.rrid, out)
  }
}

export function datasetToLua(ds: S101Dataset): string {
  const parts: string[] = ['DS={']
  const usedBy = new Map<string, string[]>()
  parts.push('FI={' + [...ds.features.keys()].map((k) => str(String(k))).join(',') + '},')
  parts.push('F={')
  for (const f of ds.features.values()) {
    const fid = String(f.id)
    parts.push(
      `[${str(fid)}]={c=${str(f.code)},a=${attrs(f.attrs)},sp=${refs(f.spas)},ia=${inas(f.inas)},fa={${f.fasc
        .map((a) => `{i=${str(String(a.rrid))},a=${str(a.association)},r=${str(a.role)}}`)
        .join(',')}}},`
    )
    const seen = new Set<string>()
    for (const r of f.spas) reachable(ds, r.rrnm, r.rrid, seen)
    for (const s of seen) {
      const list = usedBy.get(s)
      if (list) list.push(fid)
      else usedBy.set(s, [fid])
    }
  }
  parts.push('},I={')
  for (const i of ds.information.values())
    parts.push(`[${str(String(i.id))}]={c=${str(i.code)},a=${attrs(i.attrs)},ia=${inas(i.inas)}},`)
  parts.push('},SP={')
  for (const [id, p] of ds.points)
    parts.push(
      `[${str(spatialId(RCNM.point, id))}]={k=1,x=${num(p.x)},y=${num(p.y)},z=${p.z === undefined ? 'nil' : num(p.z)},ia=${inas(p.inas)}},`
    )
  for (const [id, m] of ds.multipoints)
    parts.push(
      `[${str(spatialId(RCNM.multipoint, id))}]={k=2,p={${m.pts.map(num).join(',')}},ia=${inas(m.inas)}},`
    )
  for (const [id, c] of ds.curves)
    parts.push(
      `[${str(spatialId(RCNM.curve, id))}]={k=3,b=${c.begin ?? 'nil'},e=${c.end ?? 'nil'},ia=${inas(c.inas)}},`
    )
  for (const [id, c] of ds.composites)
    parts.push(
      `[${str(spatialId(RCNM.composite, id))}]={k=4,r=${refs(c.refs)},ia=${inas(c.inas)}},`
    )
  for (const [id, s] of ds.surfaces)
    parts.push(`[${str(spatialId(RCNM.surface, id))}]={k=5,r=${refs(s.refs)},ia=${inas(s.inas)}},`)
  parts.push('},SF={')
  for (const [s, fids] of usedBy) parts.push(`[${str(s)}]={${fids.map(str).join(',')}},`)
  parts.push('}}')
  return parts.join('')
}

/** GML attributes in the shape `attrs` writes: one node per value, a complex value's sub-attributes as its children. */
function gmlAttrs(attributes: GmlAttributes): string {
  const nodes: string[] = []
  for (const [code, values] of Object.entries(attributes))
    for (const value of values ?? [])
      nodes.push(
        typeof value === 'string'
          ? `{c=${str(code)},v=${str(value)}}`
          : `{c=${str(code)},v="",k=${gmlAttrs(value)}}`
      )
  return '{' + nodes.join(',') + '}'
}

/**
 * A GML dataset's links. A link whose association the dataset does not name
 * (`xlink:title`) leaves `a` out, and `host.lua` matches it to any
 * association asked for with its role.
 */
function gmlLinks(references: GmlReference[], ids: Set<string>): string {
  return (
    '{' +
    references
      .filter((r) => ids.has(r.ref))
      .map(
        (r) =>
          `{i=${str(r.ref)}${r.association ? `,a=${str(r.association)}` : ''},r=${str(r.role)}}`
      )
      .join(',') +
    '}'
  )
}

/**
 * A GML dataset (`gml.ts`) as the dataset the rules read. GML features carry
 * their geometry whole, so each gets spatials of its own, named after it:
 * a point, a curve (a composite of curves where it has several lines) or a
 * surface with a curve per ring. They carry no coordinates but a point's,
 * which is all the rules ask of them; drawing takes the geometry from the
 * dataset.
 */
export function gmlDatasetToLua(ds: GmlDataset): string {
  const featureIds = new Set(ds.features.map((f) => f.id))
  const informationIds = new Set(ds.information.map((i) => i.id))
  const parts: string[] = ['DS={']
  parts.push('FI={' + ds.features.map((f) => str(f.id)).join(',') + '},F={')
  const spatials: string[] = []
  const usedBy: string[] = []
  for (const f of ds.features) {
    const spatial = gmlSpatials(f.id, f.geometry, spatials)
    if (spatial) usedBy.push(`[${str(spatial.id)}]={${str(f.id)}},`)
    const sp = spatial ? `{{s=${str(spatial.id)},o=1}}` : '{}'
    parts.push(
      `[${str(f.id)}]={c=${str(f.code)},a=${gmlAttrs(f.attributes)},sp=${sp},ia=${gmlLinks(f.references, informationIds)},fa=${gmlLinks(f.references, featureIds)}},`
    )
  }
  parts.push('},I={')
  for (const i of ds.information)
    parts.push(
      `[${str(i.id)}]={c=${str(i.code)},a=${gmlAttrs(i.attributes)},ia=${gmlLinks(i.references, informationIds)}},`
    )
  parts.push('},SP={', ...spatials, '},SF={', ...usedBy, '}}')
  return parts.join('')
}

function gmlSpatials(
  id: string,
  geometry: GmlDataset['features'][number]['geometry'],
  out: string[]
): { id: string } | undefined {
  const curve = (name: string) => {
    out.push(`[${str(name)}]={k=3,ia={}},`)
    return name
  }
  switch (geometry?.type) {
    case undefined:
      return undefined
    case 'Point': {
      const sid = spatialName('Point', id)
      out.push(`[${str(sid)}]={k=1,x=${num(geometry.coord[0])},y=${num(geometry.coord[1])},ia={}},`)
      return { id: sid }
    }
    case 'MultiPoint': {
      const sid = spatialName('MultiPoint', id)
      const p = geometry.coords.flatMap(([x, y], i) => [num(x), num(y), num(geometry.z[i] ?? NaN)])
      out.push(`[${str(sid)}]={k=2,p={${p.join(',')}},ia={}},`)
      return { id: sid }
    }
    case 'LineString': {
      if (geometry.lines.length === 1) return { id: curve(spatialName('Curve', id)) }
      const sid = spatialName('CompositeCurve', id)
      const refs = geometry.lines.map(
        (_, i) => `{s=${str(curve(spatialName('Curve', `${id}#${i}`)))},o=1}`
      )
      out.push(`[${str(sid)}]={k=4,r={${refs.join(',')}},ia={}},`)
      return { id: sid }
    }
    case 'Polygon': {
      const sid = spatialName('Surface', id)
      const refs = geometry.rings.map(
        (_, i) => `{s=${str(curve(spatialName('Curve', `${id}#${i}`)))},o=1,u=${i === 0 ? 1 : 2}}`
      )
      out.push(`[${str(sid)}]={k=5,r={${refs.join(',')}},ia={}},`)
      return { id: sid }
    }
  }
}

/**
 * The geometry behind each spatial id `gmlDatasetToLua` gives the rules, so
 * a `SpatialReference` in their instructions can be drawn.
 */
export function gmlSpatialGeometries(features: GmlDataset['features']): Map<string, Geom> {
  const out = new Map<string, Geom>()
  for (const { id, geometry } of features) {
    switch (geometry?.type) {
      case undefined:
        break
      case 'Point':
      case 'MultiPoint':
        out.set(spatialName(geometry.type, id), geometry)
        break
      case 'LineString':
        if (geometry.lines.length === 1) out.set(spatialName('Curve', id), geometry)
        else {
          out.set(spatialName('CompositeCurve', id), geometry)
          geometry.lines.forEach((line, i) =>
            out.set(spatialName('Curve', `${id}#${i}`), { type: 'LineString', lines: [line] })
          )
        }
        break
      case 'Polygon':
        out.set(spatialName('Surface', id), geometry)
        geometry.rings.forEach((ring, i) =>
          out.set(spatialName('Curve', `${id}#${i}`), { type: 'LineString', lines: [ring] })
        )
        break
    }
  }
  return out
}

function spatialName(kind: string, id: string): string {
  return `${kind}|${id}`
}

/**
 * Coverage features (an S-102 surface, say) as the dataset the rules read:
 * a coverage has no attributes or geometry the rules need, only its code.
 */
export function coverageDatasetToLua(features: { id: string; code: string }[]): string {
  return (
    `DS={FI={${features.map((f) => str(f.id)).join(',')}},F={` +
    features.map((f) => `[${str(f.id)}]={c=${str(f.code)},a={},sp={},ia={},fa={}},`).join('') +
    '},I={},SP={},SF={}}'
  )
}

export function catalogueToLua(fc: FeatureCatalogue): string {
  const list = (a: string[]) => '{' + a.map(str).join(',') + '}'
  const bind = (b: Record<string, number | null>) =>
    '{' +
    Object.entries(b)
      .map(([k, v]) => `[${str(k)}]=${v === null ? 'false' : v}`)
      .join(',') +
    '}'
  const p: string[] = ['FC={S={']
  for (const [k, v] of Object.entries(fc.simple)) p.push(`[${str(k)}]=${str(v)},`)
  p.push('},C={')
  for (const [k, v] of Object.entries(fc.complex)) p.push(`[${str(k)}]=${bind(v)},`)
  p.push('},F={')
  for (const [k, v] of Object.entries(fc.features)) p.push(`[${str(k)}]=${bind(v.bindings)},`)
  p.push('},I={')
  for (const [k, v] of Object.entries(fc.information)) p.push(`[${str(k)}]=${bind(v.bindings)},`)
  p.push(
    `},R=${list(fc.roles)},IA=${list(fc.informationAssociations)},FA=${list(fc.featureAssociations)}}`
  )
  return p.join('')
}
