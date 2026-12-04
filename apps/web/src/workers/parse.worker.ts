/// <reference lib="webworker" />

/**
 * Dedicated parse worker (architecture.md 3.2): runs the Wasm engine off
 * the main thread, copies decoded sample vectors out of Wasm linear
 * memory (`assembleCapture`), and posts the standalone buffers back
 * through the transfer list. A Wasm-heap-aliasing ArrayBuffer never
 * enters a transfer list — transferring it would detach the entire Wasm
 * memory and kill every subsequent parse in this worker.
 */

import init, { parse_capture, resample_to_grid } from "@fvf/fvf-wasm";
import wasmUrl from "@fvf/fvf-wasm/fvf_wasm_bg.wasm?url";
import { decodeOswf } from "../oswf/decode";
import { detectCaptureFormat } from "../oswf/detect";
import { encodeOswf } from "../oswf/encode";
import { OswfError } from "../oswf/schema";
import {
  assembleCapture,
  collectCaptureTransferBuffers,
} from "./capturePayload";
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
  isParseErrorPayload,
} from "./protocol";
import type {
  EncodeOswfRequest,
  ParseFvfRequest,
  ResampleToGridRequest,
  WorkerErrorResponsePayload,
  WorkerRequest,
} from "./protocol";
import type { ParseErrorPayload, TimestampArray } from "../types/capture";

let engine: Promise<WebAssembly.Memory> | null = null;

function ensureEngine(): Promise<WebAssembly.Memory> {
  engine ??= fetch(wasmUrl)
    .then((response) => response.arrayBuffer())
    .then((bytes) => init(new Uint8Array(bytes)))
    .then((output) => output.memory);
  return engine;
}

function post(message: unknown, transfer?: Transferable[]): void {
  (self as unknown as Worker).postMessage(message, transfer ?? []);
}

/**
 * Decodes the JSON-string error the Wasm boundary throws back into a
 * typed payload; non-parser failures (engine boot, fetch) collapse into
 * the `worker_error` infrastructure code.
 */
function toErrorPayload(
  error: unknown,
): ParseErrorPayload | WorkerErrorResponsePayload {
  if (error instanceof OswfError) {
    return {
      code: error.code,
      message: error.message,
      details: error.details,
    };
  }
  if (isParseErrorPayload(error)) {
    return error;
  }
  if (typeof error === "string") {
    try {
      const parsed: unknown = JSON.parse(error);
      if (isParseErrorPayload(parsed)) {
        return parsed;
      }
    } catch {
      // Not a parser payload — fall through to the opaque report.
    }
  }
  return {
    code: "worker_error",
    message: error instanceof Error ? error.message : String(error),
    details: "",
  };
}

self.addEventListener("message", (event: MessageEvent<WorkerRequest>) => {
  const message = event.data;
  if (!message) {
    return;
  }
  if (message.type === PARSE_FVF) {
    handleParse(message);
  } else if (message.type === RESAMPLE_TO_GRID) {
    handleResample(message);
  } else if (message.type === ENCODE_OSWF) {
    handleEncodeOswf(message);
  }
});

function handleParse(message: ParseFvfRequest): void {
  const format = detectCaptureFormat(message.buffer);
  if (format === "oswf") {
    decodeOswf(message.buffer)
      .then((capture) => {
        const transfer = collectCaptureTransferBuffers(capture);
        post(
          {
            type: PARSE_SUCCESS,
            id: message.id,
            capture,
            transferCount: transfer.length,
          },
          transfer,
        );
      })
      .catch((error: unknown) => {
        post({ type: PARSE_ERROR, id: message.id, ...toErrorPayload(error) });
      });
    return;
  }

  ensureEngine()
    .then((memory) => {
      const { capture, transfer } = assembleCapture(
        memory,
        parse_capture(new Uint8Array(message.buffer)),
      );
      post(
        {
          type: PARSE_SUCCESS,
          id: message.id,
          capture,
          transferCount: transfer.length,
        },
        transfer,
      );
    })
    .catch((error: unknown) => {
      post({ type: PARSE_ERROR, id: message.id, ...toErrorPayload(error) });
    });
}

function isMonotonicFinite(values: TimestampArray): boolean {
  if (values.length === 0 || !Number.isFinite(values[0]!)) {
    return false;
  }
  for (let i = 1; i < values.length; i += 1) {
    const prev = values[i - 1]!;
    const curr = values[i]!;
    if (!Number.isFinite(curr) || curr < prev) {
      return false;
    }
  }
  return true;
}

function resampleFloat64Grid(
  timestamps: TimestampArray,
  values: Float32Array,
  grid: TimestampArray,
): Float32Array {
  if (
    timestamps.length !== values.length ||
    timestamps.length === 0 ||
    grid.length === 0 ||
    !isMonotonicFinite(timestamps)
  ) {
    return new Float32Array(grid.length).fill(Number.NaN);
  }
  const out = new Float32Array(grid.length);
  const firstT = timestamps[0]!;
  const lastT = timestamps[timestamps.length - 1]!;
  let idx = 0;
  for (let g = 0; g < grid.length; g += 1) {
    const t = grid[g]!;
    if (!Number.isFinite(t) || t < firstT || t > lastT) {
      out[g] = Number.NaN;
      continue;
    }
    while (idx + 1 < timestamps.length && timestamps[idx + 1]! <= t) {
      idx += 1;
    }
    const t0 = timestamps[idx]!;
    const v0 = values[idx]!;
    if (t === t0) {
      out[g] = v0;
      continue;
    }
    const nextIdx = Math.min(idx + 1, timestamps.length - 1);
    const t1 = timestamps[nextIdx]!;
    const v1 = values[nextIdx]!;
    if (!(t > t0 && t < t1)) {
      out[g] = v0;
      continue;
    }
    const span = t1 - t0;
    const alpha = span > 0 ? (t - t0) / span : 0;
    out[g] = v0 + (v1 - v0) * alpha;
  }
  return out;
}

/**
 * Issue #96: resamples one reference lane onto the primary time grid in
 * the Wasm engine (or precision Float64 JS fallback when Float64 timestamps
 * are present). The output buffer enters the transfer list.
 */
function handleResample(message: ResampleToGridRequest): void {
  if (
    message.timestamps instanceof Float64Array ||
    message.grid instanceof Float64Array
  ) {
    try {
      const values = resampleFloat64Grid(
        message.timestamps,
        message.values,
        message.grid,
      );
      post(
        { type: RESAMPLE_SUCCESS, id: message.id, values, transferCount: 1 },
        [values.buffer as ArrayBuffer],
      );
    } catch (error: unknown) {
      post({
        type: RESAMPLE_ERROR,
        id: message.id,
        ...toErrorPayload(error),
      });
    }
    return;
  }

  const timestamps = message.timestamps as Float32Array;
  const grid = message.grid as Float32Array;
  ensureEngine()
    .then((memory) => {
      const result = resample_to_grid(timestamps, message.values, grid);
      const len = result.values_len;
      let values: Float32Array;
      if (len === 0 || len !== grid.length) {
        values = new Float32Array(grid.length).fill(Number.NaN);
      } else {
        // View aliasing Wasm linear memory — copied immediately and never
        // exposed further (same guard as the parse path).
        const view = new Float32Array(memory.buffer, result.values_ptr, len);
        values = new Float32Array(view);
      }
      result.free();
      post(
        { type: RESAMPLE_SUCCESS, id: message.id, values, transferCount: 1 },
        [values.buffer as ArrayBuffer],
      );
    })
    .catch((error: unknown) => {
      post({
        type: RESAMPLE_ERROR,
        id: message.id,
        ...toErrorPayload(error),
      });
    });
}

function handleEncodeOswf(message: EncodeOswfRequest): void {
  encodeOswf(message.capture, message.userEdits, message.options)
    .then((buffer) => {
      post(
        {
          type: ENCODE_SUCCESS,
          id: message.id,
          buffer,
          transferCount: 1,
        },
        [buffer],
      );
    })
    .catch((error: unknown) => {
      post({
        type: ENCODE_ERROR,
        id: message.id,
        ...toErrorPayload(error),
      });
    });
}
