const UNAVAILABLE = 'Regex search unavailable. Turn off Regex to search literally.';
const TIMEOUT = 'Regex search timed out. Simplify the pattern or turn off Regex.';

// A timeout cannot interrupt synchronous matching. Dispose of the worker
// itself on timeout, cancellation, error or success.
export async function runWorker<T>(worker: Worker, input: unknown, signal?: AbortSignal): Promise<T> {
  let timer: number | undefined;
  let abort: (() => void) | undefined;
  try {
    signal?.throwIfAborted();
    return await new Promise<T>((resolve, reject) => {
      abort = () => reject(signal?.reason);
      signal?.addEventListener('abort', abort, { once: true });
      timer = window.setTimeout(() => reject(new Error(TIMEOUT)), 1000);
      worker.onmessage = ({ data }: MessageEvent<{ result: T } | { error: string }>) => {
        if ('error' in data) reject(new Error(data.error));
        else resolve(data.result);
      };
      worker.onerror = worker.onmessageerror = () => reject(new Error(UNAVAILABLE));
      worker.postMessage(input);
    });
  } finally {
    window.clearTimeout(timer);
    if (abort) signal?.removeEventListener('abort', abort);
    worker.terminate();
  }
}
