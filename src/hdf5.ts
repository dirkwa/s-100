// What the HDF5 products (S-100 Part 10c: S-102, S-104, S-111) share: the
// file in h5wasm's memory, attributes, fill values and raw compound reads.
import h5wasm from 'h5wasm'
import type { Dataset } from 'h5wasm'

export type H5Module = Awaited<typeof h5wasm.ready>
export type H5File = InstanceType<typeof h5wasm.File>

export interface OpenH5 {
  module: H5Module
  file: H5File
  /** Closes the file and frees its memory; reading after it fails. */
  close: () => void
}

let files = 0

/** Opens a dataset from its bytes; each call works on its own file in h5wasm's memory. */
export async function openH5(bytes: Uint8Array): Promise<OpenH5> {
  const module = await h5wasm.ready
  const { FS } = module
  const path = `/s100-${String(++files)}.h5`
  FS.writeFile(path, bytes)
  let file: H5File
  try {
    file = new h5wasm.File(path, 'r')
  } catch (err) {
    FS.unlink(path)
    throw err
  }
  let open = true
  return {
    module,
    file,
    close: () => {
      if (open) {
        open = false
        file.close()
        FS.unlink(path)
      }
    }
  }
}

const INTEGER_CLASS = 0
const FLOAT_CLASS = 1
const ENUM_CLASS = 8

export type MemberKind = 'f32' | 'f64' | 'u8'

interface MemberArrays {
  f32: Float32Array
  f64: Float64Array
  u8: Uint8Array
}

const fits = (kind: MemberKind, type: number, size: number): boolean =>
  kind === 'u8'
    ? (type === INTEGER_CLASS || type === ENUM_CLASS) && size === 1
    : type === FLOAT_CLASS && size === (kind === 'f32' ? 4 : 8)

/**
 * Members of a compound dataset, each as one typed array over every record.
 * Read as raw bytes: h5wasm's own reading makes an array per record, which
 * takes seconds for a million of them.
 */
export function readMembers<const M extends Record<string, MemberKind>>(
  module: H5Module,
  values: Dataset,
  members: M
): { [K in keyof M]: MemberArrays[M[K]] } {
  const meta = values.metadata
  const count = meta.total_size
  const fields = Object.entries(members).map(([name, kind]) => {
    const m = meta.compound_type?.members.find((x) => x.name === name)
    if (!m || !fits(kind, m.type, m.size)) {
      throw new Error(`${values.path}: no ${kind} member ${name}`)
    }
    const array =
      kind === 'f32'
        ? new Float32Array(count)
        : kind === 'f64'
          ? new Float64Array(count)
          : new Uint8Array(count)
    return { name, kind, offset: m.offset, littleEndian: m.littleEndian, array }
  })
  const nbytes = meta.size * count
  const ptr = module._malloc(nbytes)
  let bytes: Uint8Array
  try {
    const status = module.get_dataset_data(
      values.file_id,
      values.path,
      null,
      null,
      null,
      BigInt(ptr)
    )
    if (status < 0) {
      throw new Error(`${values.path}: values not read (HDF5 status ${status})`)
    }
    bytes = module.HEAPU8.slice(ptr, ptr + nbytes)
  } finally {
    module._free(ptr)
  }
  const view = new DataView(bytes.buffer)
  for (const f of fields) {
    const { array, offset, littleEndian } = f
    for (let i = 0, at = offset; i < count; i++, at += meta.size) {
      array[i] =
        f.kind === 'f32'
          ? view.getFloat32(at, littleEndian)
          : f.kind === 'f64'
            ? view.getFloat64(at, littleEndian)
            : view.getUint8(at)
    }
  }
  return Object.fromEntries(fields.map((f) => [f.name, f.array])) as {
    [K in keyof M]: MemberArrays[M[K]]
  }
}

/** Each attribute's fill value from the feature information (Group_F/<feature>), given there as text. */
export function fillValues(file: H5File, feature: string): Map<string, number> {
  const fills = new Map<string, number>()
  const info = (file.get(`Group_F/${feature}`) as Dataset | null)?.value
  if (Array.isArray(info)) {
    for (const row of info) {
      if (Array.isArray(row) && typeof row[0] === 'string') {
        const fill = Number(row[3])
        if (row[3] !== '' && Number.isFinite(fill)) {
          fills.set(row[0], fill)
        }
      }
    }
  }
  return fills
}

/** Replaces `fill` with NaN, in place. */
export function fillToNaN(values: Float32Array, fill: number | undefined): void {
  if (fill === undefined) {
    return
  }
  // The fill is given as text, the values are float32: -9999.99 is only equal at their precision.
  const stored = Math.fround(fill)
  for (let i = 0; i < values.length; i++) {
    if (values[i] === stored) values[i] = NaN
  }
}

// h5wasm types its attribute maps as complete; a dataset may leave any attribute out.
export function attr(attrs: Partial<Record<string, { value: unknown }>>, name: string): unknown {
  return attrs[name]?.value
}

export function number(value: unknown): number {
  if (ArrayBuffer.isView(value) || Array.isArray(value)) {
    return Number((value as ArrayLike<unknown>)[0])
  }
  return Number(value)
}

export function text(value: unknown): string {
  if (Array.isArray(value)) {
    return String(value[0] ?? '')
  }
  return typeof value === 'string' ? value : ''
}
