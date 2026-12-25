// The ISO 8211 reader on files that are cut off or are no ISO 8211 files:
// each fails with an error, where it used to read past the end or loop
// until the heap ran out.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Iso8211Reader } from '../src/iso8211.ts'
import { readS101 } from '../src/s101.ts'

const cell = new Uint8Array(
  readFileSync(new URL('./data/gdal/feature_spas_mask_update.000', import.meta.url))
)
const read = (b: Uint8Array) => [...new Iso8211Reader(b).records()]

// Where each record ends, from the record lengths in their leaders.
function recordEnds(b: Uint8Array): number[] {
  const ends: number[] = []
  for (let off = 0; off < b.length; off = ends[ends.length - 1]) {
    ends.push(off + Number(new TextDecoder().decode(b.subarray(off, off + 5))))
  }
  return ends
}

// The cell with one of its DDR's field formats replaced by one as long.
function withFormat(from: string, to: string): Uint8Array {
  assert.equal(to.length, from.length)
  const text = new TextDecoder('latin1').decode(cell)
  const at = text.indexOf(from)
  assert.ok(at > 0 && at < recordEnds(cell)[0], from)
  const b = cell.slice()
  b.set(new TextEncoder().encode(to), at)
  return b
}

test('fails on bytes that are no ISO 8211 file', () => {
  const garbage = [
    new Uint8Array(0),
    new Uint8Array(3),
    new Uint8Array(64),
    new TextEncoder().encode('no cell at all. '.repeat(8))
  ]
  for (const b of garbage) assert.throws(() => readS101(b), /ISO 8211/)
})

test('fails on a cell cut off anywhere but between two records', () => {
  const ends = recordEnds(cell)
  assert.equal(ends[ends.length - 1], cell.length)
  const records = read(cell).length
  for (let cut = 1; cut < cell.length; cut++) {
    const part = cell.subarray(0, cut)
    const whole = ends.indexOf(cut)
    if (whole < 0) assert.throws(() => read(part), /ISO 8211: the record at byte \d+ is cut off/)
    // A cut between records leaves a shorter file of whole records, and the
    // DDR (the first record) is not a data record.
    else assert.equal(read(part).length, whole, `cut at ${cut} of ${records + 1} records`)
  }
})

test('fails on field formats that read nothing or never end', () => {
  // The attributes as five subfields of no bytes each.
  const attributes = '*NATC!ATIX!PAIX!ATIN!ATVL\x1f'
  assert.throws(
    () => read(withFormat(`${attributes}(3b12,b11,A)`, `${attributes}${'(5b10)'.padEnd(12)}`)),
    /no bytes/
  )
  assert.throws(
    () => read(withFormat('(b11,b14,7A,A(8),3A,(b11))', '(A(8                      ')),
    /malformed format/
  )
  // A width of a fraction would advance each row by next to nothing.
  assert.throws(
    () => read(withFormat(`${attributes}(3b12,b11,A)`, `${attributes}${'(5A(1e-9))'.padEnd(12)}`)),
    /malformed format/
  )
  assert.throws(
    () => read(withFormat(`${attributes}(3b12,b11,A)`, `${attributes}(999999999A)`)),
    /too many subfields/
  )
  // An empty group repeated, which takes no memory but would never end.
  assert.throws(
    () => read(withFormat(`${attributes}(3b12,b11,A)`, `${attributes}(99999999())`)),
    /malformed format/
  )
})

// The cell with `to` written over its bytes from `at` on.
function patched(at: number, to: string): Uint8Array {
  const b = cell.slice()
  b.set(new TextEncoder().encode(to), at)
  return b
}

test('fails on a record whose leader or directory cannot be right', () => {
  const ddr = new TextDecoder().decode(cell.subarray(0, 24))
  const base = Number(ddr.slice(12, 17))
  const sizeLen = Number(ddr[20])
  const sizeTag = Number(ddr[23])
  const sizePos = Number(ddr[21])
  assert.throws(() => read(patched(12, '00010')), /no record leader at byte 0/)
  assert.throws(() => read(patched(20, '0')), /no record leader at byte 0/)
  assert.throws(() => read(patched(base - 1, 'X')), /directory of the record at byte 0 has no end/)
  // The first directory entry's field position: past the end of the record.
  const pos = 24 + sizeTag + sizeLen
  assert.throws(
    () => read(patched(pos, '9'.repeat(sizePos))),
    /field \S+ of the record at byte 0 lies outside it/
  )
  assert.throws(() => read(patched(pos, 'x'.repeat(sizePos))), /has no length or position/)
})

test('reads past padding after the last record, and fails on anything else there', () => {
  const records = read(cell).length
  const after = (tail: string) => {
    const b = new Uint8Array(cell.length + tail.length)
    b.set(cell)
    b.set(new TextEncoder().encode(tail), cell.length)
    return b
  }
  for (const tail of ['\n', '\r\n', '\0'.repeat(30), ' ^^^'])
    assert.equal(read(after(tail)).length, records, JSON.stringify(tail))
  assert.throws(() => read(after('xyz')), /cut off/)
  assert.throws(() => read(after('x'.repeat(30))), /no record leader/)
})

test('fails on a record that gives its length as 0', () => {
  const ends = recordEnds(cell)
  const b = cell.slice()
  b.set(new TextEncoder().encode('00000'), ends[1])
  assert.throws(() => read(b), new RegExp(`the record at byte ${ends[1]} gives its length as 0`))
})
