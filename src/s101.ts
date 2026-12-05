// S-101 (S-100 Part 10a) dataset as plain records, keyed the way the portrayal host asks for them.
import { Iso8211Reader, type Field, type Subfields } from './iso8211.ts';

export interface AttrNode {
  code: string;
  value: string;
  children: AttrNode[];
}

export interface InfoAssoc {
  rrnm: number;
  rrid: number;
  association: string;
  role: string;
}

export interface FeatureAssoc {
  rrid: number;
  association: string;
  role: string;
}

export interface SpatialRef {
  rrnm: number;
  rrid: number;
  ornt: number;
  smin?: number;
  smax?: number;
  usag?: number;
}

export interface Feature {
  id: number;
  code: string;
  attrs: AttrNode[];
  inas: InfoAssoc[];
  spas: SpatialRef[];
  fasc: FeatureAssoc[];
}

export interface Information {
  id: number;
  code: string;
  attrs: AttrNode[];
  inas: InfoAssoc[];
}

export interface Curve {
  begin?: number;
  end?: number;
  /** lon, lat pairs */
  coords: number[];
  inas: InfoAssoc[];
}

export interface S101Dataset {
  name: string;
  cmfx: number;
  cmfy: number;
  cmfz: number;
  features: Map<number, Feature>;
  information: Map<number, Information>;
  points: Map<number, { x: number; y: number; z?: number; inas: InfoAssoc[] }>;
  multipoints: Map<number, { pts: number[]; inas: InfoAssoc[] }>;
  curves: Map<number, Curve>;
  composites: Map<number, { refs: SpatialRef[]; inas: InfoAssoc[] }>;
  surfaces: Map<number, { refs: SpatialRef[]; inas: InfoAssoc[] }>;
}

export const RCNM = { feature: 100, information: 150, point: 110, multipoint: 115, curve: 120, composite: 125, surface: 130 } as const;

const NULL_U32 = 0xffffffff;

export function readS101(bytes: Uint8Array): S101Dataset {
  const reader = new Iso8211Reader(bytes);
  const atcs = new Map<number, string>();
  const itcs = new Map<number, string>();
  const ftcs = new Map<number, string>();
  const iacs = new Map<number, string>();
  const facs = new Map<number, string>();
  const arcs = new Map<number, string>();
  const ds: S101Dataset = {
    name: '',
    cmfx: 1e7,
    cmfy: 1e7,
    cmfz: 10,
    features: new Map(),
    information: new Map(),
    points: new Map(),
    multipoints: new Map(),
    curves: new Map(),
    composites: new Map(),
    surfaces: new Map()
  };

  const codeTable = (f: Field, into: Map<number, string>, text: string, num: string) => {
    for (const r of f.rows) into.set(Number(r[num]), String(r[text]));
  };

  const attrs = (rows: Subfields[]): AttrNode[] => {
    const nodes: AttrNode[] = [];
    const top: AttrNode[] = [];
    for (const r of rows) {
      const node: AttrNode = { code: atcs.get(Number(r.NATC)) ?? `#${r.NATC}`, value: String(r.ATVL ?? ''), children: [] };
      nodes.push(node);
      const parent = Number(r.PAIX);
      if (parent > 0 && nodes[parent - 1]) nodes[parent - 1].children.push(node);
      else top.push(node);
    }
    return top;
  };

  const inas = (f: Field): InfoAssoc => ({
    rrnm: Number(f.head.RRNM),
    rrid: Number(f.head.RRID),
    association: iacs.get(Number(f.head.NIAC)) ?? '',
    role: arcs.get(Number(f.head.NARC)) ?? ''
  });

  const coords2 = (rows: Subfields[], out: number[]) => {
    for (const r of rows) out.push(Number(r.XCOO) / ds.cmfx, Number(r.YCOO) / ds.cmfy);
  };

  for (const rec of reader.records()) {
    const first = rec.fields.find((f) => f.tag !== '0001');
    if (!first) continue;
    const get = (tag: string) => rec.fields.filter((f) => f.tag === tag);
    const rcid = Number(first.head.RCID);
    const recInas = get('INAS').map(inas);
    switch (first.tag) {
      case 'DSID': {
        ds.name = String(first.head.DSNM ?? '');
        const dssi = get('DSSI')[0];
        if (dssi) {
          ds.cmfx = Number(dssi.head.CMFX);
          ds.cmfy = Number(dssi.head.CMFY);
          ds.cmfz = Number(dssi.head.CMFZ);
        }
        for (const f of get('ATCS')) codeTable(f, atcs, 'ATCD', 'ANCD');
        for (const f of get('ITCS')) codeTable(f, itcs, 'ITCD', 'ITNC');
        for (const f of get('FTCS')) codeTable(f, ftcs, 'FTCD', 'FTNC');
        for (const f of get('IACS')) codeTable(f, iacs, 'IACD', 'IANC');
        for (const f of get('FACS')) codeTable(f, facs, 'FACD', 'FANC');
        for (const f of get('ARCS')) codeTable(f, arcs, 'ARCD', 'ARNC');
        break;
      }
      case 'IRID':
        ds.information.set(rcid, {
          id: rcid,
          code: itcs.get(Number(first.head.NITC)) ?? '',
          attrs: attrs(get('ATTR').flatMap((f) => f.rows)),
          inas: recInas
        });
        break;
      case 'PRID': {
        const c2 = get('C2IT')[0];
        const c3 = get('C3IT')[0];
        const h = (c2 ?? c3)?.head;
        if (h) {
          ds.points.set(rcid, {
            x: Number(h.XCOO) / ds.cmfx,
            y: Number(h.YCOO) / ds.cmfy,
            z: c3 ? Number(h.ZCOO) / ds.cmfz : undefined,
            inas: recInas
          });
        }
        break;
      }
      case 'MRID': {
        const pts: number[] = [];
        for (const f of get('C2IL')) for (const r of f.rows) pts.push(Number(r.XCOO) / ds.cmfx, Number(r.YCOO) / ds.cmfy, NaN);
        for (const f of get('C3IL')) for (const r of f.rows) pts.push(Number(r.XCOO) / ds.cmfx, Number(r.YCOO) / ds.cmfy, Number(r.ZCOO) / ds.cmfz);
        ds.multipoints.set(rcid, { pts, inas: recInas });
        break;
      }
      case 'CRID': {
        const curve: Curve = { coords: [], inas: recInas };
        for (const f of get('PTAS')) {
          for (const r of f.rows) {
            const topi = Number(r.TOPI);
            if (topi === 1 || topi === 3) curve.begin = Number(r.RRID);
            if (topi === 2 || topi === 3) curve.end = Number(r.RRID);
          }
        }
        for (const f of get('C2IL')) coords2(f.rows, curve.coords);
        ds.curves.set(rcid, curve);
        break;
      }
      case 'CCID':
        ds.composites.set(rcid, {
          refs: get('CUCO').flatMap((f) => f.rows.map((r) => ({ rrnm: Number(r.RRNM), rrid: Number(r.RRID), ornt: Number(r.ORNT) }))),
          inas: recInas
        });
        break;
      case 'SRID':
        ds.surfaces.set(rcid, {
          refs: get('RIAS').flatMap((f) =>
            f.rows.map((r) => ({ rrnm: Number(r.RRNM), rrid: Number(r.RRID), ornt: Number(r.ORNT), usag: Number(r.USAG) }))
          ),
          inas: recInas
        });
        break;
      case 'FRID':
        ds.features.set(rcid, {
          id: rcid,
          code: ftcs.get(Number(first.head.NFTC)) ?? '',
          attrs: attrs(get('ATTR').flatMap((f) => f.rows)),
          inas: recInas,
          spas: get('SPAS').flatMap((f) =>
            f.rows.map((r) => ({
              rrnm: Number(r.RRNM),
              rrid: Number(r.RRID),
              ornt: Number(r.ORNT),
              smin: Number(r.SMIN) === NULL_U32 ? undefined : Number(r.SMIN),
              smax: Number(r.SMAX) === NULL_U32 ? undefined : Number(r.SMAX)
            }))
          ),
          fasc: get('FASC').map((f) => ({
            rrid: Number(f.head.RRID),
            association: facs.get(Number(f.head.NFAC)) ?? '',
            role: arcs.get(Number(f.head.NARC)) ?? ''
          }))
        });
        break;
    }
  }
  return ds;
}
