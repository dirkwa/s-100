// Main-thread side of the portrayal worker: one request at a time, answered in order.
import type { ContextParameter } from './portray.ts';
import type { WorkerRequest, WorkerResponse } from './worker.ts';

export class PortrayalClient {
  private readonly worker: Worker;
  private pending: ((r: WorkerResponse) => void)[] = [];

  constructor(workerUrl: string | URL) {
    this.worker = new Worker(workerUrl, { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<WorkerResponse>) => this.pending.shift()?.(e.data);
  }

  private send<T extends WorkerResponse['type']>(req: WorkerRequest, transfer: Transferable[] = []): Promise<Extract<WorkerResponse, { type: T }>> {
    return new Promise((resolve, reject) => {
      this.pending.push((r) => (r.type === 'error' ? reject(new Error(r.message)) : resolve(r as Extract<WorkerResponse, { type: T }>)));
      this.worker.postMessage(req, transfer);
    });
  }

  init(rules: Record<string, string>, hostLua: string, wasmUri: string) {
    return this.send<'ready'>({ type: 'init', rules, hostLua, wasmUri });
  }

  load(bytes: Uint8Array, fcLua: string, params: ContextParameter[]) {
    return this.send<'loaded'>({ type: 'load', bytes, fcLua, params }, [bytes.buffer]);
  }

  rerun(params: ContextParameter[]) {
    return this.send<'portrayed'>({ type: 'rerun', params });
  }
}
