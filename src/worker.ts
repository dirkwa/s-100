// Web Worker that parses S-101 cells and runs the portrayal off the main thread.
import { readS101, type S101Dataset } from './s101.ts'
import { datasetToLua, gmlDatasetToLua } from './lua-data.ts'
import { readGml, type GmlDataset } from './gml.ts'
import { Portrayer, type ContextParameter } from './portray.ts'

export type WorkerRequest =
  | { type: 'init'; rules: Record<string, string>; hostLua: string; wasmUri: string }
  | {
      type: 'load'
      bytes: Uint8Array
      updates: Uint8Array[]
      fcLua: string
      params: ContextParameter[]
    }
  | { type: 'loadGml'; text: string; fcLua: string; params: ContextParameter[] }
  | { type: 'rerun'; params: ContextParameter[] }
  | { type: 'parse'; bytes: Uint8Array; updates: Uint8Array[] }
  | { type: 'release' }

export type WorkerResponse =
  | { type: 'ready' }
  | {
      type: 'loaded'
      ds: S101Dataset
      instructions: Map<string, string>
      errors: string[]
      ms: Record<string, number>
    }
  | {
      type: 'loadedGml'
      ds: GmlDataset
      instructions: Map<string, string>
      errors: string[]
      ms: Record<string, number>
    }
  | {
      type: 'portrayed'
      instructions: Map<string, string>
      errors: string[]
      ms: Record<string, number>
    }
  | { type: 'parsed'; ds: S101Dataset; ms: Record<string, number> }
  | { type: 'released' }
  | { type: 'error'; message: string }

let setup: Extract<WorkerRequest, { type: 'init' }> | undefined
let portrayer: Promise<Portrayer> | undefined

// The engine starts on the first portrayal after init or a release, so a
// page that only parses cells (their portrayal kept) never pays for it.
function engine(): Promise<Portrayer> {
  if (!setup) throw new Error('init first')
  if (!portrayer) {
    const p = new Portrayer({ rules: setup.rules, host: setup.hostLua }, setup.wasmUri)
    portrayer = p.init().then(() => p)
    portrayer.catch(() => (portrayer = undefined))
  }
  return portrayer
}

async function handle(req: WorkerRequest): Promise<WorkerResponse> {
  switch (req.type) {
    case 'init':
      if (portrayer) (await portrayer.catch(() => undefined))?.close()
      portrayer = undefined
      setup = req
      return { type: 'ready' }
    case 'parse': {
      const t = performance.now()
      const ds = readS101(req.bytes, req.updates)
      return { type: 'parsed', ds, ms: { parse: performance.now() - t } }
    }
    case 'release':
      if (portrayer) (await portrayer).close()
      portrayer = undefined
      return { type: 'released' }
    case 'load': {
      const p = await engine()
      let t = performance.now()
      const ds = readS101(req.bytes, req.updates)
      const parse = performance.now() - t
      t = performance.now()
      const lua = datasetToLua(ds)
      const toLua = performance.now() - t
      const r = await p.portray(lua, req.fcLua, req.params)
      return {
        type: 'loaded',
        ds,
        instructions: r.instructions,
        errors: r.errors,
        ms: { parse, toLua, luaLoad: r.ms.load, portray: r.ms.portray }
      }
    }
    case 'loadGml': {
      const p = await engine()
      let t = performance.now()
      const ds = readGml(req.text)
      const parse = performance.now() - t
      t = performance.now()
      const lua = gmlDatasetToLua(ds)
      const toLua = performance.now() - t
      const r = await p.portray(lua, req.fcLua, req.params)
      return {
        type: 'loadedGml',
        ds,
        instructions: r.instructions,
        errors: [...ds.errors, ...r.errors],
        ms: { parse, toLua, luaLoad: r.ms.load, portray: r.ms.portray }
      }
    }
    case 'rerun': {
      const r = await (await engine()).rerun(req.params)
      return {
        type: 'portrayed',
        instructions: r.instructions,
        errors: r.errors,
        ms: { portray: r.ms.portray }
      }
    }
  }
}

const scope = self as unknown as {
  onmessage: (e: MessageEvent<WorkerRequest>) => void
  postMessage: (m: WorkerResponse) => void
}
let queue = Promise.resolve()
scope.onmessage = (e) => {
  queue = queue.then(async () => {
    try {
      scope.postMessage(await handle(e.data))
    } catch (err) {
      scope.postMessage({ type: 'error', message: String(err) })
    }
  })
}
