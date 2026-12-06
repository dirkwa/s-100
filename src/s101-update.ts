// Merges S-101 update files (.001, .002, ...) into the records of their base cell, as S-100 Part 10a
// describes: whole records are inserted, deleted or modified, and a modified record changes field by field.
import {
  DELETE,
  INSERT,
  MODIFY,
  type AssocRow,
  type AttrRow,
  type Control,
  type CoordList,
  type DatasetInfo,
  type MaskRow,
  type RawRecord,
  type RecordFile,
  type RefRow
} from './s101-records.ts'

export interface AttrTree {
  code: string
  atix: number
  value: string
  children: AttrTree[]
}

export interface Assoc {
  rrnm: number
  rrid: number
  association: string
  role: string
  attrs: AttrTree[]
}

export interface Rec extends Omit<RawRecord, 'attr' | 'inas' | 'fasc' | 'ruin'> {
  /** The record's attributes, from all of its ATTR fields. */
  attr: AttrTree[]
  inas: Assoc[]
  fasc: Assoc[]
}

export interface MergedCell {
  info: DatasetInfo
  /** Keyed by `${rcnm}:${rcid}`. */
  records: Map<string, Rec>
  cancelled: boolean
  /** Number of update files applied. */
  updates: number
}

const key = (rcnm: number, rcid: number) => `${rcnm}:${rcid}`

class UpdateError extends Error {}

function fail(rec: { tag: string; rcid: number }, msg: string): never {
  throw new UpdateError(`${rec.tag} ${rec.rcid}: ${msg}`)
}

/**
 * Applies ATTR-like rows to an attribute tree. In a base record every row inserts; in an update a row
 * inserts, deletes or modifies the sibling it names by code and ATIX, under the parent its PAIX names
 * among the update's own rows.
 */
export function applyAttrRows(
  roots: AttrTree[],
  rows: AttrRow[],
  isBase: boolean,
  rec: { tag: string; rcid: number }
) {
  const byRow = new Map<number, AttrTree>()
  rows.forEach((r, i) => {
    const parent = r.paix > 0 ? byRow.get(r.paix) : undefined
    if (r.paix > 0 && !parent) fail(rec, `attribute row ${i + 1} names missing parent ${r.paix}`)
    const siblings = parent ? parent.children : roots
    if (r.atin === INSERT) {
      let pos = siblings.findIndex((c) => c.code === r.code && c.atix >= r.atix)
      if (pos < 0) pos = siblings.length
      if (!isBase) for (const c of siblings.slice(pos)) if (c.code === r.code) c.atix++
      const node: AttrTree = { code: r.code, atix: r.atix, value: r.value, children: [] }
      siblings.splice(pos, 0, node)
      byRow.set(i + 1, node)
    } else if (r.atin === DELETE || r.atin === MODIFY) {
      const pos = siblings.findIndex((c) => c.code === r.code && c.atix === r.atix)
      if (pos < 0)
        fail(
          rec,
          `attribute ${r.code}[${r.atix}] to ${r.atin === DELETE ? 'delete' : 'modify'} not found`
        )
      if (r.atin === DELETE) {
        const [gone] = siblings.splice(pos, 1)
        for (const [row, node] of byRow) if (contains(gone, node)) byRow.delete(row)
      } else {
        siblings[pos].value = r.value
        byRow.set(i + 1, siblings[pos])
      }
    } else fail(rec, `invalid ATIN ${r.atin}`)
  })
}

function contains(tree: AttrTree, node: AttrTree): boolean {
  return tree === node || tree.children.some((c) => contains(c, node))
}

const toAssoc = (a: AssocRow, rec: RawRecord): Assoc => {
  const attrs: AttrTree[] = []
  applyAttrRows(attrs, a.attrs, true, rec)
  return { rrnm: a.rrnm, rrid: a.rrid, association: a.association, role: a.role, attrs }
}

// A record's ATTR fields only split one attribute set, so updates address it as a whole; PAIX stays
// local to each field.
function attrTrees(r: RawRecord): AttrTree[] {
  const roots: AttrTree[] = []
  for (const rows of r.attr) applyAttrRows(roots, rows, true, r)
  return roots
}

function toRec(r: RawRecord): Rec {
  // Shares the coordinate lists with the parsed record rather than copying them.
  return {
    ...r,
    attr: attrTrees(r),
    inas: r.inas.map((a) => toAssoc(a, r)),
    fasc: r.fasc.map((a) => toAssoc(a, r))
  }
}

/** A copy an update can edit: attribute trees change in place, every other list is replaced. */
const editable = (r: Rec): Rec => ({
  ...r,
  attr: structuredClone(r.attr),
  inas: structuredClone(r.inas),
  fasc: structuredClone(r.fasc)
})

export function baseCell(file: RecordFile): MergedCell {
  if (file.info.profile !== 1)
    throw new UpdateError(`${file.info.name}: not a base cell (PROF ${file.info.profile})`)
  const records = new Map<string, Rec>()
  for (const r of file.records) records.set(key(r.rcnm, r.rcid), toRec(r))
  return { info: file.info, records, cancelled: false, updates: 0 }
}

const stem = (name: string) => name.replace(/\.\d{3}$/, '')

/** DSED is "edition.update", e.g. "10.0" for a new edition and "10.1" for its first update. */
function editionUpdate(dsed: string): [number, number] | undefined {
  const m = /^(\d+)\.(\d+)$/.exec(dsed)
  return m ? [Number(m[1]), Number(m[2])] : undefined
}

function checkSequence(cell: MergedCell, info: DatasetInfo) {
  const name = info.name
  if (info.profile !== 2)
    throw new UpdateError(`${name}: not an update file (PROF ${info.profile})`)
  if (stem(name) !== stem(cell.info.name))
    throw new UpdateError(`${name}: update for another cell than ${cell.info.name}`)
  if (info.edition === '0') return
  const current = editionUpdate(cell.info.edition)
  const next = editionUpdate(info.edition)
  if (!next) throw new UpdateError(`${name}: edition "${info.edition}" is not edition.update`)
  if (current && (next[0] !== current[0] || next[1] !== current[1] + 1)) {
    throw new UpdateError(`${name}: update ${info.edition} does not follow ${cell.info.edition}`)
  }
}

/**
 * Applies one update file. Throws if the update does not fit the cell, as an ECDIS rejects such an update,
 * and leaves the cell as it was.
 */
export function applyUpdate(cell: MergedCell, file: RecordFile) {
  if (cell.cancelled) throw new UpdateError(`${file.info.name}: ${cell.info.name} is cancelled`)
  checkSequence(cell, file.info)
  const records =
    file.info.edition === '0' ? new Map<string, Rec>() : applyRecords(cell.records, file)
  cell.records = records
  cell.cancelled = file.info.edition === '0'
  cell.updates++
  cell.info = { ...cell.info, edition: file.info.edition }
}

function applyRecords(current: Map<string, Rec>, file: RecordFile): Map<string, Rec> {
  const records = new Map(current)
  const changed = new Set<string>()
  const deleted = new Set<string>()
  for (const u of file.records) {
    const k = key(u.rcnm, u.rcid)
    const target = records.get(k)
    if (u.ruin === INSERT) {
      if (target) fail(u, 'inserted record already exists')
      records.set(k, toRec(u))
      changed.add(k)
      continue
    }
    if (u.ruin !== DELETE && u.ruin !== MODIFY) fail(u, `invalid RUIN ${u.ruin}`)
    if (!target) fail(u, 'record to update not found')
    if (u.rver !== target.rver + 1) fail(u, `RVER ${u.rver}, expected ${target.rver + 1}`)
    if (u.ruin === DELETE) {
      records.delete(k)
      changed.delete(k)
      deleted.add(k)
    } else {
      const copy = editable(target)
      modify(copy, u)
      records.set(k, copy)
      changed.add(k)
    }
  }
  checkReferences(records, changed, deleted)
  return records
}

function refsOf(r: Rec): { rrnm: number; rrid: number }[] {
  return [...r.inas, ...r.fasc, ...r.spas, ...r.mask, ...r.cuco, ...r.rias, ...(r.ptas ?? [])]
}

/**
 * Every reference a changed record makes, and every reference to a deleted record, must resolve once the
 * whole file is applied: a record may name one the same file inserts further on.
 */
function checkReferences(records: Map<string, Rec>, changed: Set<string>, deleted: Set<string>) {
  for (const k of changed) {
    const r = records.get(k)
    if (!r) continue
    for (const ref of refsOf(r))
      if (!records.has(key(ref.rrnm, ref.rrid)))
        fail(r, `references missing record ${ref.rrnm}:${ref.rrid}`)
  }
  if (!deleted.size) return
  for (const r of records.values()) {
    for (const ref of refsOf(r))
      if (deleted.has(key(ref.rrnm, ref.rrid)))
        fail(r, `still references deleted record ${ref.rrnm}:${ref.rrid}`)
  }
}

function modify(t: Rec, u: RawRecord) {
  t.rver = u.rver
  t.inas = updateAssocs(t.inas, u.inas, u)
  if (u.tag === 'IRID' || u.tag === 'FRID') {
    for (const rows of u.attr) applyAttrRows(t.attr, rows, false, u)
  }
  switch (u.tag) {
    case 'PRID':
      if (u.point) {
        if (t.point && t.point.length !== u.point.length) fail(u, 'point dimension changed')
        t.point = u.point
      }
      break
    case 'MRID':
      if (u.coordControl) t.coords = updateCoords(t.coords, u.coords, u.coordControl, u)
      break
    case 'CRID':
      if (u.ptas) t.ptas = u.ptas
      if (u.segmentControl) {
        const s = u.segmentControl
        // Curves carry one segment; S-100 has no other segment updates to apply to them.
        if (s.instruction !== MODIFY || s.index !== 1 || s.count !== 1)
          fail(u, 'only the single segment of a curve can be updated')
        if (!u.coordControl) fail(u, 'segment update without coordinate control')
        t.coords = updateCoords(t.coords, u.coords, u.coordControl, u)
      }
      break
    case 'CCID':
      if (u.componentControl)
        t.cuco = updateList(t.cuco, u.cuco, u.componentControl, u, 'curve component')
      break
    case 'SRID':
      if (u.rias.length) t.rias = insertOrDelete(t.rias, u.rias, (r) => r.instruction, u, 'ring')
      break
    case 'FRID':
      t.fasc = updateAssocs(t.fasc, u.fasc, u)
      if (u.foid) t.foid = u.foid
      if (u.spas.length)
        t.spas = insertOrDelete(t.spas, u.spas, (r) => r.instruction, u, 'spatial association')
      if (u.mask.length) t.mask = insertOrDelete<MaskRow>(t.mask, u.mask, (r) => r.muin, u, 'mask')
      break
  }
}

function updateAssocs(target: Assoc[], updates: AssocRow[], rec: RawRecord): Assoc[] {
  const out = [...target]
  for (const a of updates) {
    if (a.instruction === INSERT) {
      out.push(toAssoc(a, rec))
      continue
    }
    // A link is named by its target, association and role; only a modification that changes the
    // association or role names it by its target alone.
    const sameTarget = (t: Assoc) => t.rrnm === a.rrnm && t.rrid === a.rrid
    let pos = out.findIndex(
      (t) => sameTarget(t) && t.association === a.association && t.role === a.role
    )
    if (pos < 0 && a.instruction === MODIFY) pos = out.findIndex(sameTarget)
    if (pos < 0) fail(rec, `association with ${a.rrnm}:${a.rrid} not found`)
    if (a.instruction === DELETE) out.splice(pos, 1)
    else if (a.instruction === MODIFY) {
      const t = out[pos]
      applyAttrRows(t.attrs, a.attrs, false, rec)
      out[pos] = { ...t, association: a.association, role: a.role }
    } else fail(rec, `invalid association instruction ${a.instruction}`)
  }
  return out
}

function insertOrDelete<T extends { rrnm: number; rrid: number }>(
  target: T[],
  updates: T[],
  instruction: (r: T) => number,
  rec: RawRecord,
  what: string
): T[] {
  const out = [...target]
  for (const r of updates) {
    if (instruction(r) === INSERT) out.push({ ...r })
    else if (instruction(r) === DELETE) {
      const pos = out.findIndex((t) => t.rrnm === r.rrnm && t.rrid === r.rrid)
      if (pos < 0) fail(rec, `${what} ${r.rrnm}:${r.rrid} to delete not found`)
      out.splice(pos, 1)
    } else fail(rec, `invalid ${what} instruction ${instruction(r)}`)
  }
  return out
}

/** Inserts, replaces or deletes `count` entries from position `index` (from 1), each `width` values long. */
function splice<T>(
  target: T[],
  update: T[],
  ctl: Control,
  width: number,
  rec: RawRecord,
  what: string
): T[] {
  const n = target.length / width
  const max = n + (ctl.instruction === INSERT ? 1 : 0)
  if (ctl.index < 1 || ctl.index > max) fail(rec, `${what} index ${ctl.index} outside 1..${max}`)
  if (ctl.count < 1) fail(rec, `${what} count ${ctl.count}`)
  if (ctl.instruction === DELETE && update.length)
    fail(rec, `${what} deletion carries ${update.length / width} entries`)
  if (ctl.instruction !== DELETE && ctl.count !== update.length / width) {
    fail(rec, `${what} count ${ctl.count} but ${update.length / width} given`)
  }
  if (ctl.instruction !== INSERT && ctl.index + ctl.count > n + 1)
    fail(rec, `${what} range runs past the end`)
  const out = [...target]
  const start = (ctl.index - 1) * width
  if (ctl.instruction === INSERT) out.splice(start, 0, ...update)
  else if (ctl.instruction === MODIFY) out.splice(start, update.length, ...update)
  else if (ctl.instruction === DELETE) out.splice(start, ctl.count * width)
  else fail(rec, `invalid ${what} instruction ${ctl.instruction}`)
  return out
}

function updateCoords(
  target: CoordList | undefined,
  update: CoordList | undefined,
  ctl: Control,
  rec: RawRecord
): CoordList {
  if (!target) fail(rec, 'coordinate update for a record without coordinates')
  if (update && update.dim !== target.dim) fail(rec, 'coordinate dimension changed')
  return {
    dim: target.dim,
    values: splice(target.values, update?.values ?? [], ctl, target.dim, rec, 'coordinate')
  }
}

function updateList(
  target: RefRow[],
  update: RefRow[],
  ctl: Control,
  rec: RawRecord,
  what: string
): RefRow[] {
  return splice(target, update, ctl, 1, rec, what)
}
