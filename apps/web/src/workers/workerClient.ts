/**
 * Main-thread client for the parse worker: request/response correlation
 * over the architecture.md 3.2 IPC protocol, transferring the input
 * ArrayBuffer to the worker on every request.
 */

import {
  ENCODE_ERROR,
  ENCODE_OSWF,
  ENCODE_SUCCESS,
  PARSE_ERROR,
  PARSE_FVF,
  PARSE_SUCCESS,
  RESAMPLE_ERROR,
  RESAMPLE_SUCCESS,
  RESAMPLE_TO_GRID,
} from "./protocol";
import type {
  EncodeOswfRequest,
  ParseFvfRequest,
  ResampleToGridRequest,
  WorkerResponse,
} from "./protocol";
import type { EncodeOswfOptions } from "../oswf/encode";
import type {
  CaptureUserEdits,
  ParsedCapture,
  StoreErrorCode,
  TimestampArray,
} from "../types/capture";

/** Typed parse failure raised into main-thread callers. */
export class ParseWorkerError extends Error {
  readonly code: StoreErrorCode;
  readonly details: string;

  constructor(code: StoreErrorCode, message: string, details: string) {
    super(message);
    this.name = "ParseWorkerError";
    this.code = code;
    this.details = details;
  }
}

/** Spawns a fresh parse worker (Vite resolves the module URL). */
export function createParseWorker(): Worker {
  return new Worker(new URL("./parse.worker.ts", import.meta.url), {
    type: "module",
  });
}

type PendingValue = ParsedCapture | Float32Array | ArrayBuffer;

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<
  number,
  {
    resolve: (value: PendingValue) => void;
    reject: (error: unknown) => void;
  }
>();

function rejectEntry(id: number, error: unknown): void {
  const entry = pending.get(id);
  if (!entry) {
    return;
  }
  pending.delete(id);
  entry.reject(error);
}

function ensureWorker(): Worker {
  if (worker) {
    return worker;
  }
  const instance = createParseWorker();

  instance.addEventListener(
    "message",
    (event: MessageEvent<WorkerResponse>) => {
      const message = event.data;
      if (!message) {
        return;
      }
      const entry = pending.get(message.id);
      if (!entry) {
        return;
      }
      pending.delete(message.id);

      if (message.type === PARSE_SUCCESS) {
        entry.resolve(message.capture);
      } else if (message.type === RESAMPLE_SUCCESS) {
        entry.resolve(message.values);
      } else if (message.type === ENCODE_SUCCESS) {
        entry.resolve(message.buffer);
      } else if (
        message.type === PARSE_ERROR ||
        message.type === RESAMPLE_ERROR ||
        message.type === ENCODE_ERROR
      ) {
        entry.reject(
          new ParseWorkerError(message.code, message.message, message.details),
        );
      }
    },
  );

  const failAll = (reason: string): void => {
    const failure = new ParseWorkerError("worker_error", reason, "");
    for (const id of [...pending.keys()]) {
      rejectEntry(id, failure);
    }
  };
  instance.addEventListener("error", (event: ErrorEvent) => {
    event.preventDefault();
    failAll(event.message || "parse worker crashed");
  });
  instance.addEventListener("messageerror", () => {
    failAll("parse worker received an unserializable message");
  });

  worker = instance;
  return instance;
}

/**
 * Parses one capture off the main thread. `buffer` (and anything else in
 * `transfer`) is transferred to the worker and therefore detached once
 * the request is posted.
 */
export function parseCaptureBuffer(
  buffer: ArrayBuffer,
  transfer: Transferable[] = [buffer],
): Promise<ParsedCapture> {
  const target = ensureWorker();
  const id = nextId;
  nextId += 1;
  return new Promise((resolve, reject) => {
    pending.set(id, {
      resolve: resolve as (value: PendingValue) => void,
      reject,
    });
    target.postMessage(
      { type: PARSE_FVF, id, buffer } satisfies ParseFvfRequest,
      transfer,
    );
  });
}

/**
 * Issue #96: resamples one reference lane onto the primary capture's
 * time grid inside the worker's Wasm engine (or Float64 fallback).
 */
export function resampleToGrid(
  timestamps: TimestampArray,
  values: Float32Array,
  grid: TimestampArray,
  transfer: Transferable[] = [],
): Promise<Float32Array> {
  const target = ensureWorker();
  const id = nextId;
  nextId += 1;
  return new Promise((resolve, reject) => {
    pending.set(id, {
      resolve: resolve as (value: PendingValue) => void,
      reject,
    });
    target.postMessage(
      {
        type: RESAMPLE_TO_GRID,
        id,
        timestamps,
        values,
        grid,
      } satisfies ResampleToGridRequest,
      transfer,
    );
  });
}

/**
 * Issue #378: encodes the active normalized capture and reversible `userEdits`
 * into an `.oswf` ZIP32 `ArrayBuffer` off the main thread.
 *
 * IMPORTANT: Never pass live `capture` buffers in the outbound `postMessage`
 * transfer list — uPlot holds direct references to `capture.timestamps` and
 * `channel.data`, so transferring them would detach live canvas data!
 * Only the freshly produced `.oswf` archive is transferred worker -> main.
 */
export function encodeCaptureToOswf(
  capture: ParsedCapture,
  userEdits?: CaptureUserEdits,
  options?: EncodeOswfOptions,
): Promise<ArrayBuffer> {
  const target = ensureWorker();
  const id = nextId;
  nextId += 1;
  return new Promise((resolve, reject) => {
    pending.set(id, {
      resolve: resolve as (value: PendingValue) => void,
      reject,
    });
    target.postMessage(
      {
        type: ENCODE_OSWF,
        id,
        capture,
        userEdits,
        options,
      } satisfies EncodeOswfRequest,
      [],
    );
  });
}
