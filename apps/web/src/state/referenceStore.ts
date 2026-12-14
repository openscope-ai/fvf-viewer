/**
 * Reference capture store (issue #96): the File 2 comparison slot. Owns
 * the raw parsed reference capture (physical truth for stats/readouts),
 * the Wasm-resampled display lanes index-aligned with the PRIMARY
 * capture's time grid, per-reference-channel visibility, and its own
 * parse state machine — loading File 2 never touches File 1's capture,
 * tickets, or parse state in `captureStore`.
 *
 * Reference channels address by display name `Ref-A`…`Ref-D` (File 2's
 * channel tags prefixed); the raw capture keeps its original names.
 */

import { create } from "zustand";
import { parseCaptureBuffer, resampleToGrid } from "../workers/workerClient";
import { buildDisplayData } from "../capture/channelUnits";
import { makeChannelId } from "../capture/channelCatalog";
import { useCaptureStore, type CaptureError } from "./captureStore";
import {
  isKnownErrorCode,
  type ParseState,
  type ParsedCapture,
} from "../types/capture";

export interface ReferenceStoreState {
  /** Raw parsed File 2 capture (physical buffers, own time axis). */
  capture: ParsedCapture | null;
  fileName: string | null;
  /**
   * Resampled display lanes, index-aligned with `capture.channels` and
   * with the primary capture's timestamps grid (NaN outside the overlap).
   */
  lanes: Float32Array[] | null;
  /** Visible reference channel display names (default: all). */
  refActiveChannels: string[];
  parseState: ParseState;
  error: CaptureError | null;
  /**
   * Issue #97: horizontal time slip of File 2 in File 1 grid samples
   * (positive = shifted right). Fractional while dragging; the keyboard
   * nudge and Align-at-Cursors write exact integers. Session state —
   * reset by a new File 2 load and `clear()`, never persisted.
   */
  timeSlipSamples: number;
  /** Sets the time slip (grid samples; drag writes fractional values). */
  setTimeSlip: (samples: number) => void;
  /** Adds to the time slip (keyboard nudge, Align-at-Cursors delta). */
  nudgeTimeSlip: (deltaSamples: number) => void;
  /**
   * Parses and resamples File 2 onto File 1's time grid. Requires a
   * loaded primary capture; failures land in `error` (rendered by the
   * same ErrorModal surface, issue #11 taxonomy).
   */
  parseReferenceBuffer: (
    buffer: ArrayBuffer,
    fileName: string,
  ) => Promise<void>;
  /** Commits a pre-decoded & pre-resampled bundled Reference Capture atomically (`#290`). */
  commitBundledReference: (
    capture: ParsedCapture,
    fileName: string,
    lanes: Float32Array[],
    refActiveChannels: string[],
    timeSlipSamples: number,
  ) => void;
  toggleRefChannel: (name: string) => void;
  setRefActiveChannels: (names: string[]) => void;
  clearError: () => void;
  /** Drops File 2 entirely (File 1 replacement / back-to-landing). */
  clear: () => void;
}

/** Module-level monotonic ticket sequence, mirroring captureStore's. */
let referenceSequence = 0;

/**
 * Rail-clips and Wasm-resamples every channel of `reference` onto `primary`'s
 * trigger-relative time grid inside the parse worker (never on main thread).
 */
export async function resampleReferenceCapture(
  primary: ParsedCapture,
  reference: ParsedCapture,
): Promise<Float32Array[]> {
  return Promise.all(
    reference.channels.map(async (channel, index) => {
      const info = reference.metadata.channels[index];
      const physical = info && !info.derived ? info : undefined;
      const clipped = buildDisplayData(
        channel.data,
        channel.rawCounts,
        physical?.windowMin,
        physical?.windowMax,
        channel.overloadFlags,
      );
      return resampleToGrid(reference.timestamps, clipped, primary.timestamps);
    }),
  );
}

function finiteExtentLane(
  lane: Float32Array,
): { min: number; max: number } | null {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < lane.length; i += 1) {
    const v = lane[i];
    if (v == null || !Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return min <= max ? { min, max } : null;
}

/**
 * Zero-centered symmetric fit bounds for one resampled reference lane
 * (same shape as `computeCaptureFit`'s per-channel entries so the
 * reference traces frame exactly like primary ones at mount).
 */
export function refLaneFitBounds(lane: Float32Array): {
  min: number;
  max: number;
} {
  const extent = finiteExtentLane(lane);
  if (!extent) return { min: -1, max: 1 };
  const maxAbs = Math.max(Math.abs(extent.min), Math.abs(extent.max));
  const bound = maxAbs > 0 ? maxAbs * 1.05 : 1;
  return { min: -bound, max: bound };
}

export function createReferenceStore() {
  return create<ReferenceStoreState>((set) => ({
    capture: null,
    fileName: null,
    lanes: null,
    refActiveChannels: [],
    parseState: "idle",
    error: null,
    timeSlipSamples: 0,

    setTimeSlip: (samples) =>
      set(() => ({
        timeSlipSamples: Number.isFinite(samples) ? samples : 0,
      })),

    nudgeTimeSlip: (deltaSamples) =>
      set((state) => ({
        timeSlipSamples: Number.isFinite(deltaSamples)
          ? state.timeSlipSamples + deltaSamples
          : state.timeSlipSamples,
      })),

    parseReferenceBuffer: async (buffer, fileName) => {
      referenceSequence += 1;
      const ticket = referenceSequence;
      set({ parseState: "parsing", error: null });
      try {
        const reference = await parseCaptureBuffer(buffer);
        if (ticket !== referenceSequence) return; // superseded load
        const primary = useCaptureStore.getState().capture;
        if (!primary) {
          set({
            parseState: "error",
            error: {
              code: "worker_error",
              message: "No active capture to compare against.",
              details: "",
            },
          });
          return;
        }
        // Rail-clip (issue #106 semantics) then Wasm-resample each
        // physical channel onto File 1's trigger-relative time grid —
        // never on the main thread (issue #96 AC4).
        const lanes = await resampleReferenceCapture(primary, reference);
        if (ticket !== referenceSequence) return; // superseded while resampling
        set({
          capture: reference,
          fileName,
          lanes,
          refActiveChannels: reference.channels.map((channel) =>
            makeChannelId("reference", channel.name),
          ),
          parseState: "success",
          error: null,
          timeSlipSamples: 0,
        });
      } catch (error) {
        if (ticket !== referenceSequence) return;
        const raw =
          typeof error === "object" && error !== null
            ? (error as {
                code?: unknown;
                message?: unknown;
                details?: unknown;
              })
            : null;
        const parsedError: CaptureError =
          raw && isKnownErrorCode(raw.code)
            ? {
                code: raw.code,
                message:
                  typeof raw.message === "string"
                    ? raw.message
                    : String(raw.message ?? ""),
                details: typeof raw.details === "string" ? raw.details : "",
              }
            : {
                code: "worker_error",
                message: error instanceof Error ? error.message : String(error),
                details: "",
              };
        set({
          parseState: "error",
          error: parsedError,
        });
      }
    },

    commitBundledReference: (
      capture,
      fileName,
      lanes,
      refActiveChannels,
      timeSlipSamples,
    ) => {
      referenceSequence += 1;
      set({
        capture,
        fileName,
        lanes,
        refActiveChannels: [...refActiveChannels],
        parseState: "success",
        error: null,
        timeSlipSamples: Number.isFinite(timeSlipSamples) ? timeSlipSamples : 0,
      });
    },

    toggleRefChannel: (name) =>
      set((state) => ({
        refActiveChannels: state.refActiveChannels.includes(name)
          ? state.refActiveChannels.filter((n) => n !== name)
          : [...state.refActiveChannels, name],
      })),

    setRefActiveChannels: (names) =>
      set(() => ({ refActiveChannels: [...names] })),

    clearError: () => set({ error: null, parseState: "idle" }),

    clear: () => {
      referenceSequence += 1; // invalidate any in-flight load
      set({
        capture: null,
        fileName: null,
        lanes: null,
        refActiveChannels: [],
        parseState: "idle",
        error: null,
        timeSlipSamples: 0,
      });
    },
  }));
}

export const useReferenceStore = createReferenceStore();
