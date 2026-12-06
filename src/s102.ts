// S-102 bathymetric surface (HDF5, S-100 Part 10c): the depth grid of each coverage instance.
import h5wasm from 'h5wasm'
import type { Dataset, Group } from 'h5wasm'

type H5Module = Awaited<typeof h5wasm.ready>

export interface S102Grid {
  /** West, south, east, north in degrees. */
  bounds: [number, number, number, number]
  /** Longitude and latitude of the first node, the south-west corner. */
  origin: [number, number]
  /** Degrees between nodes, east and north. */
  spacing: [number, number]
  columns: number
  rows: number
  /** Metres below the vertical datum, row by row from the south; NaN where there is no data. */
  depth: Float32Array
  /** Metres; NaN where unknown. */
  uncertainty: Float32Array
}

export interface S102Dataset {
  productSpecification: string
  issueDate: string
  /** The S-100 vertical datum code (12 is LAT). */
  verticalDatum: number
  grids: S102Grid[]
}

const COVERAGE = 'BathymetryCoverage'
const DEFAULT_FILL = 1000000

let files = 0

/** Reads an S-102 dataset from its bytes; each call works on its own file in h5wasm's memory. */
export async function readS102(bytes: Uint8Array): Promise<S102Dataset> {
  const module = await h5wasm.ready
  const { FS } = module
  const path = `/s102-${String(++files)}.h5`
  FS.writeFile(path, bytes)
  const file = new h5wasm.File(path, 'r')
  try {
    const fill = fillValue(file)
    const coverage = file.get(COVERAGE) as Group | null
    if (!coverage) {
      throw new Error('not an S-102 dataset: no BathymetryCoverage')
    }
    const grids = coverage
      .keys()
      .filter((k) => k.startsWith(`${COVERAGE}.`))
      .sort()
      .map((k) => grid(module, coverage.get(k) as Group, fill))
    return {
      productSpecification: text(attr(file.attrs, 'productSpecification')),
      issueDate: text(attr(file.attrs, 'issueDate')),
      verticalDatum: number(attr(file.attrs, 'verticalDatum')),
      grids
    }
  } finally {
    file.close()
    FS.unlink(path)
  }
}

function grid(module: H5Module, instance: Group, fill: number): S102Grid {
  const a = (name: string) => number(attr(instance.attrs, name))
  const columns = a('numPointsLongitudinal')
  const rows = a('numPointsLatitudinal')
  const values = instance.get('Group_001/values') as Dataset | null
  if (!values || values.metadata.total_size !== columns * rows) {
    throw new Error(`S-102 grid: expected ${String(columns * rows)} nodes`)
  }
  const { depth, uncertainty } = nodes(module, values)
  for (let i = 0; i < depth.length; i++) {
    if (depth[i] === fill) depth[i] = NaN
    if (uncertainty[i] === fill) uncertainty[i] = NaN
  }
  return {
    bounds: [
      a('westBoundLongitude'),
      a('southBoundLatitude'),
      a('eastBoundLongitude'),
      a('northBoundLatitude')
    ],
    origin: [a('gridOriginLongitude'), a('gridOriginLatitude')],
    spacing: [a('gridSpacingLongitudinal'), a('gridSpacingLatitudinal')],
    columns,
    rows,
    depth,
    uncertainty
  }
}

const FLOAT_CLASS = 1
const FLOAT_BYTES = 4

/**
 * The depth and uncertainty of every node. Read as raw bytes: h5wasm's own
 * reading makes an array per node, which takes seconds for a million nodes.
 */
function nodes(
  module: H5Module,
  values: Dataset
): { depth: Float32Array; uncertainty: Float32Array } {
  const meta = values.metadata
  const member = (name: string) => {
    const m = meta.compound_type?.members.find((x) => x.name === name)
    if (!m || m.type !== FLOAT_CLASS || m.size !== FLOAT_BYTES) {
      throw new Error(`S-102 grid: no 32-bit float ${name}`)
    }
    return m
  }
  const d = member('depth')
  const u = member('uncertainty')
  const count = meta.total_size
  const nbytes = meta.size * count
  const ptr = module._malloc(nbytes)
  let bytes: Uint8Array
  try {
    module.get_dataset_data(values.file_id, values.path, null, null, null, BigInt(ptr))
    bytes = module.HEAPU8.slice(ptr, ptr + nbytes)
  } finally {
    module._free(ptr)
  }
  const view = new DataView(bytes.buffer)
  const depth = new Float32Array(count)
  const uncertainty = new Float32Array(count)
  for (let i = 0, at = 0; i < count; i++, at += meta.size) {
    depth[i] = view.getFloat32(at + d.offset, d.littleEndian)
    uncertainty[i] = view.getFloat32(at + u.offset, u.littleEndian)
  }
  return { depth, uncertainty }
}

/** The depth's fill value from the feature information (Group_F), as text there. */
function fillValue(file: InstanceType<typeof h5wasm.File>): number {
  const info = (file.get(`Group_F/${COVERAGE}`) as Dataset | null)?.value
  if (Array.isArray(info)) {
    for (const row of info) {
      if (Array.isArray(row) && row[0] === 'depth') {
        const fill = Number(row[3])
        if (Number.isFinite(fill)) {
          return fill
        }
      }
    }
  }
  return DEFAULT_FILL
}

// h5wasm types its attribute maps as complete; a dataset may leave any attribute out.
function attr(attrs: Partial<Record<string, { value: unknown }>>, name: string): unknown {
  return attrs[name]?.value
}

function number(value: unknown): number {
  if (ArrayBuffer.isView(value) || Array.isArray(value)) {
    return Number((value as ArrayLike<unknown>)[0])
  }
  return Number(value)
}

function text(value: unknown): string {
  if (Array.isArray(value)) {
    return String(value[0] ?? '')
  }
  return typeof value === 'string' ? value : ''
}
