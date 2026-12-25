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
// Whether the engine holds the dataset the page last loaded, for a rerun to
// portray again: a new engine holds none, and neither does one whose last
// load's portrayal failed, as that portrayal forgot the dataset first. A load
// that fails to parse leaves the dataset before.
let loaded = false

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

// A portrayal that fails can leave the engine's Lua state unusable: one that
// lost its globals fails every later call (`attempt to index a nil value
// (upvalue '_ENV')`), and the worker would keep that engine for its life. So
// after a failed portrayal the worker drops an engine whose memory was
// overrun or whose state no longer runs, and the next portrayal starts a new
// one; the dataset is gone with it, as after a release. An engine that still
// runs stays, as a context parameter the rules reject leaves it: after a
// failed rerun with the dataset it held, after a failed load with none to
// rerun. Errors of single features reach `errors` without failing the
// portrayal.
async function portraying<T>(run: (p: Portrayer) => Promise<T>): Promise<T> {
  const p = await engine()
  try {
    return await run(p)
  } catch (err) {
    const trapped = err instanceof WebAssembly.RuntimeError
    if (trapped || !(await p.usable())) {
      portrayer = undefined
      loaded = false
      // After a trap, Lua's own shutdown would walk the memory the trap found
      // broken: dropping the Portrayer frees that memory all the same.
      if (!trapped) {
        try {
          p.close()
        } catch {
          // A broken state may not close; the worker drops it all the same.
        }
      }
    }
    throw err
  }
}

async function handle(req: WorkerRequest): Promise<WorkerResponse> {
  switch (req.type) {
    case 'init':
      if (portrayer) (await portrayer.catch(() => undefined))?.close()
      portrayer = undefined
      loaded = false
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
      loaded = false
      return { type: 'released' }
    case 'load': {
      await engine()
      let t = performance.now()
      const ds = readS101(req.bytes, req.updates)
      const parse = performance.now() - t
      t = performance.now()
      const lua = datasetToLua(ds)
      const toLua = performance.now() - t
      loaded = false
      const r = await portraying((p) => p.portray(lua, req.fcLua, req.params))
      loaded = true
      return {
        type: 'loaded',
        ds,
        instructions: r.instructions,
        errors: r.errors,
        ms: { parse, toLua, luaLoad: r.ms.load, portray: r.ms.portray }
      }
    }
    case 'loadGml': {
      await engine()
      let t = performance.now()
      const ds = readGml(req.text)
      const parse = performance.now() - t
      t = performance.now()
      const lua = gmlDatasetToLua(ds)
      const toLua = performance.now() - t
      loaded = false
      const r = await portraying((p) => p.portray(lua, req.fcLua, req.params))
      loaded = true
      return {
        type: 'loadedGml',
        ds,
        instructions: r.instructions,
        errors: [...ds.errors, ...r.errors],
        ms: { parse, toLua, luaLoad: r.ms.load, portray: r.ms.portray }
      }
    }
    case 'rerun': {
      if (!setup) throw new Error('init first')
      // After an init, a release, a load whose portrayal failed or a dropped
      // engine there is no dataset: the page loads the cell again, and no
      // engine starts for nothing.
      if (!loaded) throw new Error('no dataset loaded: load the cell again')
      const r = await portraying((p) => p.rerun(req.params))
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
