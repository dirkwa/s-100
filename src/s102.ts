// S-102 bathymetric surface (HDF5, S-100 Part 10c): the depth grid of each coverage instance.
import type { Dataset, Group } from 'h5wasm'
import { attr, fillToNaN, fillValues, number, openH5, readMembers, text } from './hdf5.ts'
import type { H5File, H5Module } from './hdf5.ts'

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
  /** Metres; NaN where unknown, everywhere in a file without uncertainty (it is optional). */
  uncertainty: Float32Array
}

export interface S102Dataset {
  productSpecification: string
  issueDate: string
  /** The S-100 vertical datum code (23 is LAT, 12 mean lower low water). */
  verticalDatum: number
  grids: S102Grid[]
}

const COVERAGE = 'BathymetryCoverage'
const DEFAULT_FILL = 1000000

/** Reads an S-102 dataset from its bytes. */
export async function readS102(bytes: Uint8Array): Promise<S102Dataset> {
  const { module, file, close } = await openH5(bytes)
  try {
    const fill = fills(file)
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
    close()
  }
}

function grid(module: H5Module, instance: Group, fill: Fills): S102Grid {
  const a = (name: string) => number(attr(instance.attrs, name))
  const count = (name: string) => {
    const n = a(name)
    if (!Number.isInteger(n) || n <= 0) {
      throw new Error(`S-102 grid: ${name} is not a positive whole number`)
    }
    return n
  }
  const columns = count('numPointsLongitudinal')
  const rows = count('numPointsLatitudinal')
  const values = instance.get('Group_001/values') as Dataset | null
  if (!values || values.metadata.total_size !== columns * rows) {
    throw new Error(`S-102 grid: expected ${String(columns * rows)} nodes`)
  }
  const hasUncertainty = values.metadata.compound_type?.members.some(
    (m) => m.name === 'uncertainty'
  )
  let depth: Float32Array
  let uncertainty: Float32Array
  if (hasUncertainty) {
    ;({ depth, uncertainty } = readMembers(module, values, {
      depth: 'f32',
      uncertainty: 'f32'
    }))
    fillToNaN(uncertainty, fill.uncertainty)
  } else {
    ;({ depth } = readMembers(module, values, { depth: 'f32' }))
    uncertainty = new Float32Array(depth.length).fill(NaN)
  }
  fillToNaN(depth, fill.depth)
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

interface Fills {
  depth: number
  uncertainty: number
}

/**
 * Each value's fill from the feature information (Group_F). The product's
 * default stands only where a file has no feature information; one that
 * has it must give the depth's.
 */
function fills(file: H5File): Fills {
  if (!file.get(`Group_F/${COVERAGE}`)) {
    return { depth: DEFAULT_FILL, uncertainty: DEFAULT_FILL }
  }
  const given = fillValues(file, COVERAGE)
  const depth = given.get('depth')
  if (depth === undefined) {
    throw new Error(`S-102: Group_F/${COVERAGE} gives no fill value for depth`)
  }
  return { depth, uncertainty: given.get('uncertainty') ?? DEFAULT_FILL }
}
