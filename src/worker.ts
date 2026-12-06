// Web Worker that parses S-101 cells and runs the portrayal off the main thread.
import { readS101, type S101Dataset } from './s101.ts'
import { datasetToLua } from './lua-data.ts'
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
  | { type: 'rerun'; params: ContextParameter[] }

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
      type: 'portrayed'
      instructions: Map<string, string>
      errors: string[]
      ms: Record<string, number>
    }
  | { type: 'error'; message: string }

let portrayer: Portrayer | undefined

async function handle(req: WorkerRequest): Promise<WorkerResponse> {
  switch (req.type) {
    case 'init':
      portrayer = new Portrayer({ rules: req.rules, host: req.hostLua }, req.wasmUri)
      await portrayer.init()
      return { type: 'ready' }
    case 'load': {
      if (!portrayer) throw new Error('init first')
      let t = performance.now()
      const ds = readS101(req.bytes, req.updates)
      const parse = performance.now() - t
      t = performance.now()
      const lua = datasetToLua(ds)
      const toLua = performance.now() - t
      const r = await portrayer.portray(lua, req.fcLua, req.params)
      return {
        type: 'loaded',
        ds,
        instructions: r.instructions,
        errors: r.errors,
        ms: { parse, toLua, luaLoad: r.ms.load, portray: r.ms.portray }
      }
    }
    case 'rerun': {
      if (!portrayer) throw new Error('init first')
      const r = await portrayer.rerun(req.params)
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
