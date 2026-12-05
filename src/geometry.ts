// Feature geometry in lon/lat from the dataset's spatial records.
import { RCNM, type S101Dataset, type SpatialRef } from './s101.ts';

export type Coord = [number, number];

export type Geom =
  | { type: 'Point'; coord: Coord }
  | { type: 'MultiPoint'; coords: Coord[]; z: number[] }
  | { type: 'LineString'; lines: Coord[][] }
  | { type: 'Polygon'; rings: Coord[][] };

function curveCoords(ds: S101Dataset, rrid: number): Coord[] {
  const c = ds.curves.get(rrid);
  if (!c) return [];
  const out: Coord[] = [];
  const begin = c.begin !== undefined ? ds.points.get(c.begin) : undefined;
  const end = c.end !== undefined ? ds.points.get(c.end) : undefined;
  if (begin) out.push([begin.x, begin.y]);
  for (let i = 0; i < c.coords.length; i += 2) out.push([c.coords[i], c.coords[i + 1]]);
  if (end) out.push([end.x, end.y]);
  return out;
}

export function lineCoords(ds: S101Dataset, ref: { rrnm: number; rrid: number; ornt: number }): Coord[] {
  let coords: Coord[];
  if (ref.rrnm === RCNM.curve) coords = curveCoords(ds, ref.rrid);
  else if (ref.rrnm === RCNM.composite) {
    coords = [];
    for (const r of ds.composites.get(ref.rrid)?.refs ?? []) {
      const part = lineCoords(ds, r);
      if (coords.length && part.length) part.shift();
      coords.push(...part);
    }
  } else coords = [];
  return ref.ornt === 2 ? coords.slice().reverse() : coords;
}

const KIND_RCNM: Record<string, number> = { Point: RCNM.point, MultiPoint: RCNM.multipoint, Curve: RCNM.curve, CompositeCurve: RCNM.composite, Surface: RCNM.surface };

export function parseSpatialId(id: string): { rrnm: number; rrid: number } {
  const [kind, rrid] = id.split('|');
  return { rrnm: KIND_RCNM[kind] ?? 0, rrid: Number(rrid) };
}

export function spatialGeom(ds: S101Dataset, ref: SpatialRef): Geom | undefined {
  switch (ref.rrnm) {
    case RCNM.point: {
      const p = ds.points.get(ref.rrid);
      return p ? { type: 'Point', coord: [p.x, p.y] } : undefined;
    }
    case RCNM.multipoint: {
      const m = ds.multipoints.get(ref.rrid);
      if (!m) return undefined;
      const coords: Coord[] = [];
      const z: number[] = [];
      for (let i = 0; i < m.pts.length; i += 3) {
        coords.push([m.pts[i], m.pts[i + 1]]);
        z.push(m.pts[i + 2]);
      }
      return { type: 'MultiPoint', coords, z };
    }
    case RCNM.curve:
    case RCNM.composite:
      return { type: 'LineString', lines: [lineCoords(ds, ref)] };
    case RCNM.surface: {
      const s = ds.surfaces.get(ref.rrid);
      if (!s) return undefined;
      const outer = s.refs.filter((r) => r.usag === 1).map((r) => lineCoords(ds, r));
      const inner = s.refs.filter((r) => r.usag !== 1).map((r) => lineCoords(ds, r));
      return { type: 'Polygon', rings: [...outer, ...inner] };
    }
  }
  return undefined;
}

export function featureGeom(ds: S101Dataset, spas: SpatialRef[]): Geom | undefined {
  if (!spas.length) return undefined;
  if (spas.length === 1) return spatialGeom(ds, spas[0]);
  const geoms = spas.map((r) => spatialGeom(ds, r)).filter((g): g is Geom => !!g);
  if (geoms.every((g) => g.type === 'LineString')) return { type: 'LineString', lines: geoms.flatMap((g) => (g.type === 'LineString' ? g.lines : [])) };
  return geoms[0];
}
