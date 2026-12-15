// The Markdown worker (docs/M3-DESIGN.md Section 7.9). The client makes it as a module worker from
// the origin of the application. Each message is one request. The worker answers each request in order.

import { errorMessage, handleRequest } from './handlers';
import type { WorkerRequest, WorkerResponse } from './protocol';

interface WorkerScope {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(message: WorkerResponse): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (event) => {
  const request = event.data;
  const id = typeof request?.id === 'number' ? request.id : -1;
  const start = performance.now();
  try {
    const result = handleRequest(request);
    scope.postMessage({ id, ok: true, result, ms: performance.now() - start });
  } catch (error) {
    scope.postMessage({
      id,
      ok: false,
      error: { kind: 'exception', message: errorMessage(error) },
    });
  }
};
