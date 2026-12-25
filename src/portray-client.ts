// Main-thread side of the portrayal worker: one request at a time, answered in order.
import type { ContextParameter } from './portray.ts'
import type { WorkerRequest, WorkerResponse } from './worker.ts'

export class PortrayalClient {
  private readonly worker: Worker
  private pending: { answer: (r: WorkerResponse) => void; fail: (e: Error) => void }[] = []
  private failed: Error | undefined

  /**
   * Takes the worker's URL, or a worker already started: a bundler (Angular,
   * Vite, webpack) only bundles a worker it finds as `new Worker(new URL(...))`
   * in the app's own code, which then imports `s-100/worker`.
   */
  constructor(worker: string | URL | Worker) {
    // Duck-typed, not `instanceof URL`: a URL made in another realm (an iframe) is still a URL.
    this.worker = isWorker(worker) ? worker : new Worker(worker, { type: 'module' })
    this.worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      this.pending.shift()?.answer(e.data)
    }
    // A worker that cannot load or crashes answers nothing, so everything waiting on it fails here.
    this.worker.onerror = (e: ErrorEvent) => {
      this.failed = new Error(`portrayal worker failed: ${e.message || 'could not load'}`)
      for (const p of this.pending.splice(0)) p.fail(this.failed)
    }
  }

  private send<T extends WorkerResponse['type']>(
    expect: T,
    req: WorkerRequest,
    transfer: Transferable[] = []
  ): Promise<Extract<WorkerResponse, { type: T }>> {
    return new Promise((resolve, reject) => {
      if (this.failed) {
        reject(this.failed)
        return
      }
      const entry = {
        answer: (r: WorkerResponse) => {
          if (r.type === 'error') reject(new Error(r.message))
          else if (isType(r, expect)) resolve(r)
          else reject(new Error(`portrayal worker answered ${r.type}, expected ${expect}`))
        },
        fail: reject
      }
      this.pending.push(entry)
      try {
        this.worker.postMessage(req, transfer)
      } catch (err) {
        this.pending.splice(this.pending.indexOf(entry), 1)
        reject(err instanceof Error ? err : new Error(String(err)))
      }
    })
  }

  init(rules: Record<string, string>, hostLua: string, wasmUri: string) {
    return this.send('ready', { type: 'init', rules, hostLua, wasmUri })
  }

  /** Loads a base cell and its update files, given in order (.001, .002, ...). */
  load(bytes: Uint8Array, fcLua: string, params: ContextParameter[], updates: Uint8Array[] = []) {
    return this.send('loaded', { type: 'load', bytes, updates, fcLua, params }, [
      ...new Set([bytes.buffer, ...updates.map((u) => u.buffer)])
    ])
  }

  /** Loads a GML dataset (S-122, say) from its text and portrays it with a Lua catalogue. */
  loadGml(text: string, fcLua: string, params: ContextParameter[]) {
    return this.send('loadedGml', { type: 'loadGml', text, fcLua, params })
  }

  /**
   * Portrays the loaded dataset again, e.g. after a context parameter
   * changed. Fails when there is none: after a new `init`, a release, a
   * load whose portrayal failed, or a portrayal that broke the engine's Lua
   * state, after which the next portrayal starts a new engine.
   */
  rerun(params: ContextParameter[]) {
    return this.send('portrayed', { type: 'rerun', params })
  }

  /** Parses a cell and its updates without portraying it, for a page that kept its portrayal. */
  parse(bytes: Uint8Array, updates: Uint8Array[] = []) {
    return this.send('parsed', { type: 'parse', bytes, updates }, [
      ...new Set([bytes.buffer, ...updates.map((u) => u.buffer)])
    ])
  }

  /**
   * Stops the portrayal engine to give its memory back; the next portrayal
   * starts a new one. A dataset loaded before has to be loaded again.
   */
  release() {
    return this.send('released', { type: 'release' })
  }
}

function isType<T extends WorkerResponse['type']>(
  r: WorkerResponse,
  type: T
): r is Extract<WorkerResponse, { type: T }> {
  return r.type === type
}

function isWorker(worker: string | URL | Worker): worker is Worker {
  return typeof worker === 'object' && 'postMessage' in worker
}
