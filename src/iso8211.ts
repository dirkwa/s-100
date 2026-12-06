// Minimal ISO/IEC 8211 reader for S-100 Part 10a (S-101) files.

const FT = 0x1e
const UT = 0x1f

type Fmt =
  | { kind: 'A'; width?: number }
  | { kind: 'I'; width?: number }
  | { kind: 'R'; width?: number }
  | { kind: 'b'; type: number; bytes: number }

export interface FieldDef {
  tag: string
  name: string
  /** Subfields read once at the start of the field. */
  fixed: string[]
  /** Subfields repeated until the end of the field. */
  repeated: string[]
  formats: Fmt[]
}

export type Subfields = Partial<Record<string, string | number>>

export interface Field {
  tag: string
  /** The fixed subfields, or the first row of a purely repeating field. */
  head: Subfields
  rows: Subfields[]
}

export interface Record8211 {
  fields: Field[]
}

const utf8 = new TextDecoder('utf-8')

function ascii(b: Uint8Array, start: number, len: number): string {
  let s = ''
  for (let i = 0; i < len; i++) s += String.fromCharCode(b[start + i])
  return s
}

function expandFormats(src: string): Fmt[] {
  let s = src.trim()
  if (s.startsWith('(') && s.endsWith(')')) s = s.slice(1, -1)
  const out: Fmt[] = []
  let i = 0
  const readNum = (): number => {
    let n = ''
    while (i < s.length && /\d/.test(s[i])) n += s[i++]
    return n ? Number(n) : 1
  }
  const parseList = (end: string): Fmt[] => {
    const list: Fmt[] = []
    while (i < s.length && s[i] !== end) {
      if (s[i] === ',') {
        i++
        continue
      }
      const rep = /\d/.test(s[i]) ? readNum() : 1
      let items: Fmt[]
      if (s[i] === '(') {
        i++
        items = parseList(')')
        i++
      } else {
        const c = s[i++]
        if (c === 'b') {
          const type = Number(s[i++])
          const bytes = Number(s[i++])
          items = [{ kind: 'b', type, bytes }]
        } else if (c === 'A' || c === 'I' || c === 'R') {
          let width: number | undefined
          if (s[i] === '(') {
            i++
            let n = ''
            while (s[i] !== ')') n += s[i++]
            i++
            width = Number(n)
          }
          items = [{ kind: c, width }]
        } else {
          throw new Error(`Unsupported format ${c} in ${src}`)
        }
      }
      for (let r = 0; r < rep; r++) list.push(...items)
    }
    return list
  }
  out.push(...parseList('\u0000'))
  return out
}

interface Leader {
  recordLength: number
  fieldControlLength: number
  baseAddress: number
  sizeLen: number
  sizePos: number
  sizeTag: number
}

function readLeader(b: Uint8Array, off: number): Leader {
  return {
    recordLength: Number(ascii(b, off, 5)),
    fieldControlLength: Number(ascii(b, off + 10, 2)) || 0,
    baseAddress: Number(ascii(b, off + 12, 5)),
    sizeLen: Number(ascii(b, off + 20, 1)),
    sizePos: Number(ascii(b, off + 21, 1)),
    sizeTag: Number(ascii(b, off + 23, 1))
  }
}

function readDirectory(b: Uint8Array, off: number, l: Leader) {
  const entries: { tag: string; len: number; pos: number }[] = []
  let p = off + 24
  const entrySize = l.sizeTag + l.sizeLen + l.sizePos
  while (b[p] !== FT) {
    const tag = ascii(b, p, l.sizeTag)
    const len = Number(ascii(b, p + l.sizeTag, l.sizeLen))
    const pos = Number(ascii(b, p + l.sizeTag + l.sizeLen, l.sizePos))
    entries.push({ tag, len, pos })
    p += entrySize
  }
  return entries
}

export class Iso8211Reader {
  readonly defs = new Map<string, FieldDef>()
  private readonly view: DataView
  private readonly b: Uint8Array

  constructor(b: Uint8Array) {
    this.b = b
    this.view = new DataView(b.buffer, b.byteOffset, b.byteLength)
  }

  *records(): Generator<Record8211> {
    const b = this.b
    const ddr = readLeader(b, 0)
    for (const e of readDirectory(b, 0, ddr)) {
      const start = ddr.baseAddress + e.pos
      const body = b.subarray(start, start + e.len)
      const fc = ddr.fieldControlLength
      const parts: string[] = []
      let cur: number[] = []
      for (let i = fc; i < body.length; i++) {
        if (body[i] === UT || body[i] === FT) {
          parts.push(utf8.decode(Uint8Array.from(cur)))
          cur = []
          if (body[i] === FT) break
        } else cur.push(body[i])
      }
      const [name = '', arr = '', fmt = ''] = parts
      const star = arr.indexOf('*')
      const split = (x: string) => x.replace(/\\+$/, '').split('!').filter(Boolean)
      const fixed = star < 0 ? split(arr) : split(arr.slice(0, star))
      const repeated = star < 0 ? [] : split(arr.slice(star + 1))
      this.defs.set(e.tag, {
        tag: e.tag,
        name,
        fixed,
        repeated,
        formats: fmt ? expandFormats(fmt) : []
      })
    }
    let off = ddr.recordLength
    while (off < b.length) {
      const l = readLeader(b, off)
      if (!l.recordLength) break
      const fields: Field[] = []
      for (const e of readDirectory(b, off, l)) {
        const def = this.defs.get(e.tag)
        const start = off + l.baseAddress + e.pos
        if (def) fields.push(this.decode(def, start, start + e.len))
      }
      yield { fields }
      off += l.recordLength
    }
  }

  private decode(def: FieldDef, start: number, end: number): Field {
    const { fixed, repeated, formats } = def
    const limit = end - 1
    const state = { p: start }
    let fi = 0
    const head: Subfields = {}
    for (const label of fixed)
      head[label] = this.value(formats[fi++] ?? formats[formats.length - 1], state, limit)
    const rows: Subfields[] = []
    if (repeated.length) {
      const base = fi
      while (state.p < limit) {
        const row: Subfields = {}
        for (let k = 0; k < repeated.length; k++) {
          row[repeated[k]] = this.value(
            formats[base + k] ?? formats[formats.length - 1],
            state,
            limit
          )
        }
        rows.push(row)
      }
    }
    return { tag: def.tag, head: fixed.length ? head : (rows[0] ?? {}), rows }
  }

  private value(f: Fmt, state: { p: number }, limit: number): string | number {
    const p = state.p
    if (f.kind === 'b') {
      let v: number
      const dv = this.view
      if (f.type === 1)
        v =
          f.bytes === 1
            ? dv.getUint8(p)
            : f.bytes === 2
              ? dv.getUint16(p, true)
              : dv.getUint32(p, true)
      else if (f.type === 2)
        v =
          f.bytes === 1
            ? dv.getInt8(p)
            : f.bytes === 2
              ? dv.getInt16(p, true)
              : dv.getInt32(p, true)
      else if (f.type === 4) v = f.bytes === 4 ? dv.getFloat32(p, true) : dv.getFloat64(p, true)
      else throw new Error(`b${f.type}${f.bytes}`)
      state.p = p + f.bytes
      return v
    }
    let s: string
    if (f.width !== undefined) {
      s = utf8.decode(this.b.subarray(p, p + f.width))
      state.p = p + f.width
    } else {
      let q = p
      while (q < limit && this.b[q] !== UT) q++
      s = utf8.decode(this.b.subarray(p, q))
      state.p = q + 1
    }
    return f.kind === 'A' ? s : Number(s)
  }
}
