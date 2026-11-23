import { framePixels } from "./frame";
import type { WorkerRequest, WorkerResponse } from "./reader-worker";
import type { ScaleReadResult, ScaleReader } from "./types";

const workerTimeout = 3000;

function unreadable(): ScaleReadResult {
  return { status: "unreadable", candidates: [] };
}

export async function createScaleReader(): Promise<ScaleReader> {
  const worker = new Worker(new URL("./reader-worker.ts", import.meta.url), {
    type: "module",
  });
  await new Promise<void>((resolve, reject) => {
    const ready = setTimeout(fail, workerTimeout);
    function fail() {
      clearTimeout(ready);
      worker.terminate();
      reject(new Error("Scale reader could not start"));
    }
    worker.onerror = fail;
    worker.onmessageerror = fail;
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      if ("ready" in event.data) {
        clearTimeout(ready);
        resolve();
      }
    };
  });

  let nextId = 0;
  let disposed = false;
  let pending:
    | {
        id: number;
        resolve: (result: ScaleReadResult) => void;
        timer: ReturnType<typeof setTimeout>;
      }
    | undefined;

  function finish(result: ScaleReadResult) {
    const request = pending;
    pending = undefined;
    if (!request) return;
    clearTimeout(request.timer);
    request.resolve(result);
  }

  function dispose() {
    disposed = true;
    worker.terminate();
    finish(unreadable());
  }

  worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
    if ("id" in event.data && event.data.id === pending?.id)
      finish(event.data.result);
  };
  worker.onerror = dispose;
  worker.onmessageerror = dispose;

  return {
    async read(frame, options) {
      if (disposed || pending) return unreadable();
      const id = ++nextId;
      try {
        const transfer: Transferable[] = [];
        let request: WorkerRequest;
        // The camera path keeps crop, resize and pixel readback in the worker.
        // Structured cloning leaves the caller's bitmap open and usable.
        if (
          typeof OffscreenCanvas !== "undefined" &&
          frame instanceof ImageBitmap
        ) {
          request = { id, bitmap: frame, region: options?.region };
        } else {
          const raster = framePixels(frame, options?.region);
          if (!raster) return unreadable();
          transfer.push(raster.pixels.buffer);
          request = { id, raster };
        }
        return await new Promise<ScaleReadResult>((resolve) => {
          pending = { id, resolve, timer: setTimeout(dispose, workerTimeout) };
          try {
            worker.postMessage(request, transfer);
          } catch {
            finish(unreadable());
          }
        });
      } catch {
        return unreadable();
      }
    },
    dispose,
  };
}
