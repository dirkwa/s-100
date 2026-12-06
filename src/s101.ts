// S-101 (S-100 Part 10a) dataset as plain records, keyed the way the portrayal host asks for them.
import { readRecords } from './s101-records.ts'
import {
  applyUpdate,
  baseCell,
  type AttrTree,
  type Assoc,
  type MergedCell,
  type Rec
} from './s101-update.ts'

export interface AttrNode {
  code: string
  value: string
  children: AttrNode[]
}

export interface InfoAssoc {
  rrnm: number
  rrid: number
  association: string
  role: string
}

export interface FeatureAssoc {
  rrid: number
  association: string
  role: string
}

export interface SpatialRef {
  rrnm: number
  rrid: number
  ornt: number
  smin?: number
  smax?: number
  usag?: number
}

export interface Mask {
  rrnm: number
  rrid: number
  /** MIND: 1 truncated by the data coverage limit, 2 suppress portrayal. */
  mind: number
}

export interface Feature {
  id: number
  code: string
  attrs: AttrNode[]
  inas: InfoAssoc[]
  spas: SpatialRef[]
  fasc: FeatureAssoc[]
  masks: Mask[]
}

export interface Information {
  id: number
  code: string
  attrs: AttrNode[]
  inas: InfoAssoc[]
}

export interface Curve {
  begin?: number
  end?: number
  /** lon, lat pairs */
  coords: number[]
  inas: InfoAssoc[]
}

export interface S101Dataset {
  name: string
  /** DSED of the base cell or of the last update applied; "0" once cancelled. */
  edition: string
  /** Number of update files applied. */
  updates: number
  /** A cancelled cell has no records left and is no longer valid for use. */
  cancelled: boolean
  cmfx: number
  cmfy: number
  cmfz: number
  features: Map<number, Feature>
  information: Map<number, Information>
  points: Map<number, { x: number; y: number; z?: number; inas: InfoAssoc[] }>
  multipoints: Map<number, { pts: number[]; inas: InfoAssoc[] }>
  curves: Map<number, Curve>
  composites: Map<number, { refs: SpatialRef[]; inas: InfoAssoc[] }>
  surfaces: Map<number, { refs: SpatialRef[]; inas: InfoAssoc[] }>
}

export const RCNM = {
  feature: 100,
  information: 150,
  point: 110,
  multipoint: 115,
  curve: 120,
  composite: 125,
  surface: 130
} as const

const NULL_U32 = 0xffffffff

// S-101 reads both 0 and the null value as no scale bound.
const noScale = (n: number) => (n === 0 || n === NULL_U32 ? undefined : n)

/**
 * Reads a base cell (.000) and applies its update files (.001, .002, ...) in order. Updates after a
 * cancellation are not read. Throws on an update that does not fit the cell.
 */
export function readS101(base: Uint8Array, updates: Uint8Array[] = []): S101Dataset {
  return toDataset(readCell(base, updates))
}

/** The merged records of a cell and its updates, before they are shaped for portrayal. */
export function readCell(base: Uint8Array, updates: Uint8Array[] = []): MergedCell {
  const cell = baseCell(readRecords(base))
  for (const bytes of updates) {
    if (cell.cancelled) break
    applyUpdate(cell, readRecords(bytes))
  }
  return cell
}

const attrNodes = (trees: AttrTree[]): AttrNode[] =>
  trees.map((t) => ({ code: t.code, value: t.value, children: attrNodes(t.children) }))

const infoAssoc = (a: Assoc): InfoAssoc => ({
  rrnm: a.rrnm,
  rrid: a.rrid,
  association: a.association,
  role: a.role
})

export function toDataset(cell: MergedCell): S101Dataset {
  const { cmfx, cmfy, cmfz } = cell.info
  const ds: S101Dataset = {
    name: cell.info.name,
    edition: cell.info.edition,
    updates: cell.updates,
    cancelled: cell.cancelled,
    cmfx,
    cmfy,
    cmfz,
    features: new Map(),
    information: new Map(),
    points: new Map(),
    multipoints: new Map(),
    curves: new Map(),
    composites: new Map(),
    surfaces: new Map()
  }
  const refs = (rows: Rec['cuco']): SpatialRef[] =>
    rows.map((r) => ({ rrnm: r.rrnm, rrid: r.rrid, ornt: r.ornt }))

  for (const r of cell.records.values()) {
    const inas = r.inas.map(infoAssoc)
    switch (r.tag) {
      case 'IRID':
        ds.information.set(r.rcid, { id: r.rcid, code: r.code, attrs: attrNodes(r.attr), inas })
        break
      case 'PRID':
        if (r.point) {
          const [x, y] = r.point
          const z = r.point.length > 2 ? r.point[2] : undefined
          ds.points.set(r.rcid, {
            x: x / cmfx,
            y: y / cmfy,
            z: z === undefined ? undefined : z / cmfz,
            inas
          })
        }
        break
      case 'MRID': {
        const pts: number[] = []
        const c = r.coords
        if (c) {
          for (let i = 0; i < c.values.length; i += c.dim) {
            pts.push(
              c.values[i] / cmfx,
              c.values[i + 1] / cmfy,
              c.dim === 3 ? c.values[i + 2] / cmfz : NaN
            )
          }
        }
        ds.multipoints.set(r.rcid, { pts, inas })
        break
      }
      case 'CRID': {
        const curve: Curve = { coords: [], inas }
        for (const p of r.ptas ?? []) {
          if (p.topi === 1 || p.topi === 3) curve.begin = p.rrid
          if (p.topi === 2 || p.topi === 3) curve.end = p.rrid
        }
        const v = r.coords?.values ?? []
        for (let i = 0; i < v.length; i += 2) curve.coords.push(v[i] / cmfx, v[i + 1] / cmfy)
        ds.curves.set(r.rcid, curve)
        break
      }
      case 'CCID':
        ds.composites.set(r.rcid, { refs: refs(r.cuco), inas })
        break
      case 'SRID':
        ds.surfaces.set(r.rcid, {
          refs: r.rias.map((x) => ({ rrnm: x.rrnm, rrid: x.rrid, ornt: x.ornt, usag: x.usag })),
          inas
        })
        break
      case 'FRID':
        ds.features.set(r.rcid, {
          id: r.rcid,
          code: r.code,
          attrs: attrNodes(r.attr),
          inas,
          spas: r.spas.map((x) => ({
            rrnm: x.rrnm,
            rrid: x.rrid,
            ornt: x.ornt,
            smin: noScale(x.smin),
            smax: noScale(x.smax)
          })),
          fasc: r.fasc.map((a) => ({ rrid: a.rrid, association: a.association, role: a.role })),
          masks: r.mask.map((m) => ({ rrnm: m.rrnm, rrid: m.rrid, mind: m.mind }))
        })
        break
    }
  }
  return ds
}
