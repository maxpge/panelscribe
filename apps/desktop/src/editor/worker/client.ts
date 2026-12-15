// The client of a Markdown worker (docs/M3-DESIGN.md Section 7.9).
//
// The client sends one request at a time and starts the time limit when it sends the request. After
// the time limit, it stops the worker (terminate) and makes a new worker for the next request. The
// request fails with `timeLimit`. An `error` or `messageerror` event has the same effect, but the
// request fails with `worker`. The client ignores a message that is not the answer to the running
// request, or that has an unknown result type (rule S10).

import {
  RESULT_TYPES,
  WORKER_LIMITS,
  type WorkerRequest,
  type WorkerRequestType,
  type WorkerResponse,
  type WorkerResultByRequest,
} from './protocol';

/** The part of a `Worker` that the client uses. Tests give a fake worker. */
export interface WorkerLike {
  postMessage(message: WorkerRequest): void;
  terminate(): void;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
}

export type WorkerErrorKind = 'timeLimit' | 'worker' | 'exception' | 'disposed';

/** The error of a failed request. */
export class WorkerRequestError extends Error {
  readonly kind: WorkerErrorKind;

  constructor(kind: WorkerErrorKind, message: string) {
    super(message);
    this.name = 'WorkerRequestError';
    this.kind = kind;
  }
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** A request with no ID. The client gives the ID. */
export type RequestInput = DistributiveOmit<WorkerRequest, 'id'>;

interface Pending {
  id: number;
  message: WorkerRequest;
  resolve: (value: unknown) => void;
  reject: (error: WorkerRequestError) => void;
}

/** Make a module worker from the worker file. Vite makes a separate chunk for it. */
export function createMarkdownWorker(): WorkerLike {
  return new Worker(new URL('./markdown-worker.ts', import.meta.url), {
    type: 'module',
    name: 'panelscribe-markdown',
  }) as unknown as WorkerLike;
}

export class WorkerClient {
  private worker: WorkerLike | null = null;
  private readonly queue: Pending[] = [];
  private running: Pending | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private nextId = 1;
  private disposed = false;
  /** The worker time of the last answer, in milliseconds (the `ms` field). */
  lastMs = 0;
  /** The number of workers that the client made. Tests read it. */
  started = 0;

  constructor(
    private readonly factory: () => WorkerLike = createMarkdownWorker,
    private readonly timeLimitMs: number = WORKER_LIMITS.timeMs,
  ) {}

  /** Send a request. The promise rejects with a `WorkerRequestError`. */
  request<T extends WorkerRequestType>(
    input: Extract<RequestInput, { type: T }>,
  ): Promise<WorkerResultByRequest[T]> {
    if (this.disposed) {
      return Promise.reject(new WorkerRequestError('disposed', 'The worker client is stopped.'));
    }
    return new Promise<WorkerResultByRequest[T]>((resolve, reject) => {
      const id = this.nextId;
      this.nextId += 1;
      this.queue.push({
        id,
        message: { ...input, id } as WorkerRequest,
        resolve: resolve as (value: unknown) => void,
        reject,
      });
      this.pump();
    });
  }

  /** True if no request runs and no request waits. */
  get idle(): boolean {
    return this.running === null && this.queue.length === 0;
  }

  /** Stop the worker. Each waiting request fails with `disposed`. */
  dispose(): void {
    this.disposed = true;
    this.clearTimer();
    const pending = [...(this.running ? [this.running] : []), ...this.queue];
    this.running = null;
    this.queue.length = 0;
    this.stopWorker();
    for (const item of pending) {
      item.reject(new WorkerRequestError('disposed', 'The worker client is stopped.'));
    }
  }

  private ensureWorker(): WorkerLike {
    if (this.worker !== null) return this.worker;
    const worker = this.factory();
    this.started += 1;
    worker.onmessage = (event) => this.onMessage(worker, event.data);
    worker.onerror = (event) => {
      event.preventDefault?.();
      this.onCrash(worker, 'The worker stopped with an error.');
    };
    worker.onmessageerror = () =>
      this.onCrash(worker, 'The worker sent a message that cannot be read.');
    this.worker = worker;
    return worker;
  }

  private stopWorker(): void {
    const worker = this.worker;
    this.worker = null;
    if (worker === null) return;
    worker.onmessage = null;
    worker.onerror = null;
    worker.onmessageerror = null;
    worker.terminate();
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private pump(): void {
    if (this.running !== null || this.disposed) return;
    const next = this.queue.shift();
    if (next === undefined) return;
    this.running = next;
    let worker: WorkerLike;
    try {
      worker = this.ensureWorker();
    } catch (error) {
      this.finish(next, new WorkerRequestError('worker', String(error)));
      return;
    }
    this.timer = setTimeout(() => {
      if (this.running !== next) return;
      this.stopWorker();
      this.finish(next, new WorkerRequestError('timeLimit', 'The request took too long.'));
    }, this.timeLimitMs);
    try {
      worker.postMessage(next.message);
    } catch (error) {
      // For example a DataCloneError or a stack overflow for a deep document.
      this.finish(next, new WorkerRequestError('exception', String(error)));
    }
  }

  private finish(item: Pending, error: WorkerRequestError | null, value?: unknown): void {
    if (this.running !== item) return;
    this.clearTimer();
    this.running = null;
    if (error === null) item.resolve(value);
    else item.reject(error);
    this.pump();
  }

  private onMessage(worker: WorkerLike, data: unknown): void {
    if (worker !== this.worker) return;
    const running = this.running;
    if (running === null || typeof data !== 'object' || data === null) return;
    const response = data as WorkerResponse;
    if (response.id !== running.id) return;
    if (response.ok === true) {
      const type = (response.result as { type?: unknown } | null)?.type;
      const allowed = RESULT_TYPES[running.message.type] as readonly unknown[];
      if (!allowed.includes(type)) return;
      this.lastMs = typeof response.ms === 'number' ? response.ms : 0;
      this.finish(running, null, response.result);
    } else if (response.ok === false) {
      const text = typeof response.error?.message === 'string' ? response.error.message : '';
      this.finish(running, new WorkerRequestError('exception', text));
    }
  }

  private onCrash(worker: WorkerLike, text: string): void {
    if (worker !== this.worker) return;
    this.stopWorker();
    const running = this.running;
    if (running !== null) this.finish(running, new WorkerRequestError('worker', text));
  }
}
