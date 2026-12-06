// S-101 records as read from one exchange set file, with the file's numeric codes already turned into
// their names, so base and update files (each with its own code tables) can be merged by name.
import { Iso8211Reader, type Field, type Subfields } from './iso8211.ts'

/** Record and field update instructions (RUIN, ATIN, IUIN, FAUI, SAUI, MUIN, RAUI, COUI, CCUI, SEUI). */
export const INSERT = 1
export const DELETE = 2
export const MODIFY = 3

export interface AttrRow {
  code: string
  /** Position among the siblings with the same code, from 1. */
  atix: number
  /** Row number of the parent complex attribute within the same field, from 1; 0 for none. */
  paix: number
  atin: number
  value: string
}

export interface AssocRow {
  rrnm: number
  rrid: number
  association: string
  role: string
  instruction: number
  attrs: AttrRow[]
}

export interface RefRow {
  rrnm: number
  rrid: number
  ornt: number
  smin: number
  smax: number
  usag: number
  /** SAUI for SPAS, RAUI for RIAS. */
  instruction: number
}

export interface MaskRow {
  rrnm: number
  rrid: number
  mind: number
  muin: number
}

/** Integer coordinates as stored, x first: [x, y] or [x, y, z] per position. */
export interface CoordList {
  dim: 2 | 3
  values: number[]
}

export interface Control {
  instruction: number
  /** First position concerned, from 1. */
  index: number
  count: number
}

export interface RawRecord {
  tag: string
  rcnm: number
  rcid: number
  rver: number
  ruin: number
  /** Feature or information type name. */
  code: string
  attr: AttrRow[][]
  inas: AssocRow[]
  fasc: AssocRow[]
  foid?: { agen: number; fidn: number; fids: number }
  spas: RefRow[]
  mask: MaskRow[]
  point?: number[]
  coords?: CoordList
  /** COCC */
  coordControl?: Control
  /** SECC */
  segmentControl?: Control
  ptas?: { rrnm: number; rrid: number; topi: number }[]
  cuco: RefRow[]
  /** CCOC */
  componentControl?: Control
  rias: RefRow[]
}

export interface DatasetInfo {
  name: string
  edition: string
  /** PROF: 1 base, 2 update. */
  profile: number
  cmfx: number
  cmfy: number
  cmfz: number
}

export interface RecordFile {
  info: DatasetInfo
  records: RawRecord[]
}

const NONE: Field[] = []
const RECORD_TAGS = new Set(['IRID', 'PRID', 'MRID', 'CRID', 'CCID', 'SRID', 'FRID'])

export function readRecords(bytes: Uint8Array): RecordFile {
  const reader = new Iso8211Reader(bytes)
  const tables: Record<string, Map<number, string>> = {
    ATCS: new Map(),
    ITCS: new Map(),
    FTCS: new Map(),
    IACS: new Map(),
    FACS: new Map(),
    ARCS: new Map()
  }
  const name = (table: string, n: Subfields[string]) => tables[table].get(Number(n)) ?? `#${n}`
  const info: DatasetInfo = { name: '', edition: '', profile: 1, cmfx: 1e7, cmfy: 1e7, cmfz: 10 }
  const records: RawRecord[] = []

  const attrRows = (rows: Subfields[]): AttrRow[] =>
    rows.map((r) => ({
      code: name('ATCS', r.NATC),
      atix: Number(r.ATIX),
      paix: Number(r.PAIX),
      atin: Number(r.ATIN),
      value: String(r.ATVL ?? '')
    }))

  const assoc = (f: Field, assocTable: string, codeKey: string, instKey: string): AssocRow => ({
    rrnm: Number(f.head.RRNM),
    rrid: Number(f.head.RRID),
    association: name(assocTable, f.head[codeKey]),
    role: name('ARCS', f.head.NARC),
    instruction: Number(f.head[instKey]),
    attrs: attrRows(f.rows)
  })

  const refRows = (fields: Field[], instKey?: string): RefRow[] =>
    fields.flatMap((f) =>
      f.rows.map((r) => ({
        rrnm: Number(r.RRNM),
        rrid: Number(r.RRID),
        ornt: Number(r.ORNT),
        smin: Number(r.SMIN ?? 0),
        smax: Number(r.SMAX ?? 0),
        usag: Number(r.USAG ?? 0),
        instruction: instKey ? Number(r[instKey]) : INSERT
      }))
    )

  const control = (
    f: Field | undefined,
    inst: string,
    index: string,
    count: string
  ): Control | undefined =>
    f && {
      instruction: Number(f.head[inst]),
      index: Number(f.head[index]),
      count: Number(f.head[count])
    }

  for (const rec of reader.records()) {
    const first = rec.fields.find((f) => f.tag !== '0001')
    if (!first) continue
    const byTag = new Map<string, Field[]>()
    for (const f of rec.fields) {
      const list = byTag.get(f.tag)
      if (list) list.push(f)
      else byTag.set(f.tag, [f])
    }
    const get = (tag: string) => byTag.get(tag) ?? NONE
    if (first.tag === 'DSID') {
      info.name = String(first.head.DSNM ?? '')
      info.edition = String(first.head.DSED ?? '')
      info.profile = Number(first.head.PROF)
      const dssi = get('DSSI').at(0)
      if (dssi) {
        info.cmfx = Number(dssi.head.CMFX)
        info.cmfy = Number(dssi.head.CMFY)
        info.cmfz = Number(dssi.head.CMFZ)
      }
      for (const [tag, code, num] of [
        ['ATCS', 'ATCD', 'ANCD'],
        ['ITCS', 'ITCD', 'ITNC'],
        ['FTCS', 'FTCD', 'FTNC'],
        ['IACS', 'IACD', 'IANC'],
        ['FACS', 'FACD', 'FANC'],
        ['ARCS', 'ARCD', 'ARNC']
      ]) {
        for (const f of get(tag))
          for (const r of f.rows) tables[tag].set(Number(r[num]), String(r[code]))
      }
      continue
    }
    if (!RECORD_TAGS.has(first.tag)) {
      // A base cell may carry records this reader has no use for, such as the CRS record; an update may
      // not, since skipping one of its records would apply the update in part.
      if (info.profile === 2)
        throw new Error(`${info.name}: unexpected ${first.tag} record in an update file`)
      continue
    }

    const h = first.head
    const record: RawRecord = {
      tag: first.tag,
      rcnm: Number(h.RCNM),
      rcid: Number(h.RCID),
      rver: Number(h.RVER),
      ruin: Number(h.RUIN),
      code:
        first.tag === 'FRID'
          ? name('FTCS', h.NFTC)
          : first.tag === 'IRID'
            ? name('ITCS', h.NITC)
            : '',
      attr: get('ATTR').map((f) => attrRows(f.rows)),
      inas: get('INAS').map((f) => assoc(f, 'IACS', 'NIAC', 'IUIN')),
      fasc: get('FASC').map((f) => assoc(f, 'FACS', 'NFAC', 'FAUI')),
      spas: refRows(get('SPAS'), 'SAUI'),
      mask: get('MASK').flatMap((f) =>
        f.rows.map((r) => ({
          rrnm: Number(r.RRNM),
          rrid: Number(r.RRID),
          mind: Number(r.MIND),
          muin: Number(r.MUIN)
        }))
      ),
      cuco: refRows(get('CUCO')),
      rias: refRows(get('RIAS'), 'RAUI'),
      coordControl: control(get('COCC').at(0), 'COUI', 'COIX', 'NCOR'),
      segmentControl: control(get('SECC').at(0), 'SEUI', 'SEIX', 'NSEG'),
      componentControl: control(get('CCOC').at(0), 'CCUI', 'CCIX', 'NCCO')
    }
    const foid = get('FOID').at(0)
    if (foid)
      record.foid = {
        agen: Number(foid.head.AGEN),
        fidn: Number(foid.head.FIDN),
        fids: Number(foid.head.FIDS)
      }
    const c2it = get('C2IT').at(0)
    const c3it = get('C3IT').at(0)
    if (c2it) record.point = [Number(c2it.head.XCOO), Number(c2it.head.YCOO)]
    else if (c3it)
      record.point = [Number(c3it.head.XCOO), Number(c3it.head.YCOO), Number(c3it.head.ZCOO)]
    const c2il = get('C2IL')
    const c3il = get('C3IL')
    if (c2il.length || c3il.length) {
      const dim = c2il.length ? 2 : 3
      const values: number[] = []
      for (const f of c2il.length ? c2il : c3il) {
        for (const r of f.rows) {
          values.push(Number(r.XCOO), Number(r.YCOO))
          if (dim === 3) values.push(Number(r.ZCOO))
        }
      }
      record.coords = { dim, values }
    }
    const ptas = get('PTAS')
    if (ptas.length)
      record.ptas = ptas.flatMap((f) =>
        f.rows.map((r) => ({ rrnm: Number(r.RRNM), rrid: Number(r.RRID), topi: Number(r.TOPI) }))
      )
    records.push(record)
  }
  return { info, records }
}
