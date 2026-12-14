/**
 * Zustand cursor store (Issue #14): tracks state for dual measurement cursors
 * C1 (#E040FB) and C2 (#B0B0B0).
 *
 * Cursors snap strictly to discrete sample indices [0, N-1].
 * Defaults: C1 at 25%, C2 at 75% of total capture sample length.
 * When a capture is ingested or replaced, cursors reset to deactivated (off)
 * and positions re-initialize to 25% and 75%.
 */

import { create } from "zustand";
import type { WorkspaceCursorsState } from "../capture/workspaceState";
import { useCursorDisplayStore } from "./cursorDisplayStore";

export type CursorId = "C1" | "C2";
export type HorizontalCursorId = "Y1" | "Y2";

export interface CursorStoreState {
  c1Active: boolean;
  c2Active: boolean;
  selectedCursor: CursorId | null;
  c1SampleIndex: number;
  c2SampleIndex: number;

  // Horizontal (Y) cursors (issue #281)
  y1Active: boolean;
  y2Active: boolean;
  selectedYCursor: HorizontalCursorId | null;
  y1Value: number | null;
  y2Value: number | null;
  boundChannel: string | null;

  toggleCursor: (id: CursorId, totalSamples?: number) => void;
  setCursorActive: (
    id: CursorId,
    active: boolean,
    totalSamples?: number,
  ) => void;
  selectCursor: (id: CursorId | null) => void;
  setCursorSample: (id: CursorId, index: number, totalSamples: number) => void;
  stepCursor: (id: CursorId, delta: number, totalSamples: number) => void;
  /**
   * Sets both cursor positions atomically (issue #225): the pair-slip
   * composition of locked Δt never fires here, so an alignment action
   * (#97 Align-at-Cursors) places both cursors exactly and the lock then
   * preserves the newly aligned separation on subsequent moves.
   */
  setCursorPositions: (
    c1Index: number,
    c2Index: number,
    totalSamples: number,
  ) => void;
  /**
   * Dedicated atomic action for feature jump navigation (issue #314):
   * activates and selects the target cursor and positions it at index
   * in a single update, bypassing deltaLocked pair-sliding and sample-0
   * default substitution.
   */
  jumpCursorToSample: (
    id: CursorId,
    index: number,
    totalSamples: number,
  ) => void;

  // Horizontal cursor actions (issue #281)
  toggleHorizontalCursor: (id: HorizontalCursorId, defaultVal?: number) => void;
  setHorizontalCursorActive: (
    id: HorizontalCursorId,
    active: boolean,
    defaultVal?: number,
  ) => void;
  selectHorizontalCursor: (id: HorizontalCursorId | null) => void;
  setHorizontalCursorValue: (id: HorizontalCursorId, value: number) => void;
  stepHorizontalCursor: (id: HorizontalCursorId, delta: number) => void;
  rebindHorizontalCursors: (
    prevMin: number,
    prevMax: number,
    nextMin: number,
    nextMax: number,
    nextChannel: string,
  ) => void;

  applyWorkspaceCursors: (
    cursors: WorkspaceCursorsState,
    totalSamples: number,
    validChannels: readonly string[],
  ) => void;
  initForCapture: (totalSamples: number) => void;
  reset: () => void;
}

function clampIndex(index: number, totalSamples: number): number {
  return Math.max(0, Math.min(Math.round(index), totalSamples - 1));
}

export function computeDefaultSampleIndices(totalSamples: number): {
  c1Index: number;
  c2Index: number;
} {
  if (totalSamples <= 1) {
    return { c1Index: 0, c2Index: 0 };
  }
  const maxIdx = totalSamples - 1;
  return {
    c1Index: Math.floor(0.25 * maxIdx),
    c2Index: Math.floor(0.75 * maxIdx),
  };
}

export const useCursorStore = create<CursorStoreState>((set) => ({
  c1Active: false,
  c2Active: false,
  selectedCursor: null,
  c1SampleIndex: 0,
  c2SampleIndex: 0,

  y1Active: false,
  y2Active: false,
  selectedYCursor: null,
  y1Value: null,
  y2Value: null,
  boundChannel: null,

  toggleCursor: (id, totalSamples = 0) =>
    set((state) => {
      const activeKey = id === "C1" ? "c1Active" : "c2Active";
      const nowActive = !state[activeKey];
      const otherId: CursorId = id === "C1" ? "C2" : "C1";
      const otherActive = id === "C1" ? state.c2Active : state.c1Active;

      // Handle selection change
      let newSelected = state.selectedCursor;
      if (nowActive) {
        newSelected = id;
      } else if (state.selectedCursor === id) {
        newSelected = otherActive ? otherId : null;
      }

      // If activating and indices are 0 while totalSamples > 0, ensure 25%/75% defaults
      const defaults = computeDefaultSampleIndices(totalSamples);
      const c1Index =
        id === "C1" &&
        nowActive &&
        state.c1SampleIndex === 0 &&
        totalSamples > 1
          ? defaults.c1Index
          : state.c1SampleIndex;
      const c2Index =
        id === "C2" &&
        nowActive &&
        state.c2SampleIndex === 0 &&
        totalSamples > 1
          ? defaults.c2Index
          : state.c2SampleIndex;

      return {
        [activeKey]: nowActive,
        selectedCursor: newSelected,
        c1SampleIndex: c1Index,
        c2SampleIndex: c2Index,
      };
    }),

  setCursorActive: (id, active, totalSamples = 0) =>
    set((state) => {
      const activeKey = id === "C1" ? "c1Active" : "c2Active";
      if (state[activeKey] === active) return state;

      const otherId: CursorId = id === "C1" ? "C2" : "C1";
      const otherActive = id === "C1" ? state.c2Active : state.c1Active;

      let newSelected = state.selectedCursor;
      if (active) {
        newSelected = id;
      } else if (state.selectedCursor === id) {
        newSelected = otherActive ? otherId : null;
      }

      const defaults = computeDefaultSampleIndices(totalSamples);
      const c1Index =
        id === "C1" && active && state.c1SampleIndex === 0 && totalSamples > 1
          ? defaults.c1Index
          : state.c1SampleIndex;
      const c2Index =
        id === "C2" && active && state.c2SampleIndex === 0 && totalSamples > 1
          ? defaults.c2Index
          : state.c2SampleIndex;

      return {
        [activeKey]: active,
        selectedCursor: newSelected,
        c1SampleIndex: c1Index,
        c2SampleIndex: c2Index,
      };
    }),

  selectCursor: (id) =>
    set((state) => {
      if (id === null) return { selectedCursor: null };
      const isActive = id === "C1" ? state.c1Active : state.c2Active;
      return isActive ? { selectedCursor: id } : state;
    }),

  setCursorSample: (id, index, totalSamples) =>
    set((state) => {
      if (totalSamples <= 0) return state;
      const clamped = clampIndex(index, totalSamples);
      // Issue #225: while Δt is locked, moving one cursor slides the pair
      // by the same sample delta — the separation is preserved exactly,
      // including at the sample-range boundaries (the dragged cursor is
      // constrained to the window where the partner stays in range).
      if (useCursorDisplayStore.getState().deltaLocked) {
        const own = id === "C1" ? state.c1SampleIndex : state.c2SampleIndex;
        const rel =
          (id === "C1" ? state.c2SampleIndex : state.c1SampleIndex) - own;
        const lo = Math.max(0, -rel);
        const hi = Math.min(totalSamples - 1, totalSamples - 1 - rel);
        const x = Math.max(lo, Math.min(clamped, hi));
        return id === "C1"
          ? { c1SampleIndex: x, c2SampleIndex: x + rel }
          : { c1SampleIndex: x + rel, c2SampleIndex: x };
      }
      return id === "C1"
        ? { c1SampleIndex: clamped }
        : { c2SampleIndex: clamped };
    }),

  stepCursor: (id, delta, totalSamples) =>
    set((state) => {
      if (totalSamples <= 0) return state;
      const current = id === "C1" ? state.c1SampleIndex : state.c2SampleIndex;
      // Issue #225: keyboard/mousewheel stepping composes with the lock
      // exactly like a drag (equal sample deltas for both cursors).
      if (useCursorDisplayStore.getState().deltaLocked) {
        const rel =
          (id === "C1" ? state.c2SampleIndex : state.c1SampleIndex) - current;
        const lo = Math.max(0, -rel);
        const hi = Math.min(totalSamples - 1, totalSamples - 1 - rel);
        const x = Math.max(lo, Math.min(current + delta, hi));
        return id === "C1"
          ? { c1SampleIndex: x, c2SampleIndex: x + rel }
          : { c1SampleIndex: x + rel, c2SampleIndex: x };
      }
      const next = Math.max(0, Math.min(current + delta, totalSamples - 1));
      return id === "C1" ? { c1SampleIndex: next } : { c2SampleIndex: next };
    }),

  setCursorPositions: (c1Index, c2Index, totalSamples) =>
    set(() => {
      if (totalSamples <= 0) return {};
      return {
        c1SampleIndex: clampIndex(c1Index, totalSamples),
        c2SampleIndex: clampIndex(c2Index, totalSamples),
      };
    }),

  jumpCursorToSample: (id, index, totalSamples) =>
    set((state) => {
      if (totalSamples <= 0) return state;
      const activeKey = id === "C1" ? "c1Active" : "c2Active";
      const sampleKey = id === "C1" ? "c1SampleIndex" : "c2SampleIndex";
      return {
        [activeKey]: true,
        selectedCursor: id,
        [sampleKey]: clampIndex(index, totalSamples),
      };
    }),

  toggleHorizontalCursor: (id, defaultVal) =>
    set((state) => {
      const activeKey = id === "Y1" ? "y1Active" : "y2Active";
      const nowActive = !state[activeKey];
      const otherId: HorizontalCursorId = id === "Y1" ? "Y2" : "Y1";
      const otherActive = id === "Y1" ? state.y2Active : state.y1Active;

      let newSelected = state.selectedYCursor;
      if (nowActive) {
        newSelected = id;
      } else if (state.selectedYCursor === id) {
        newSelected = otherActive ? otherId : null;
      }

      const valKey = id === "Y1" ? "y1Value" : "y2Value";
      const currentVal = state[valKey];
      const newVal =
        currentVal !== null
          ? currentVal
          : defaultVal !== undefined
            ? defaultVal
            : null;

      return {
        [activeKey]: nowActive,
        selectedYCursor: newSelected,
        [valKey]: newVal,
      };
    }),

  setHorizontalCursorActive: (id, active, defaultVal) =>
    set((state) => {
      const activeKey = id === "Y1" ? "y1Active" : "y2Active";
      if (state[activeKey] === active) return state;

      const otherId: HorizontalCursorId = id === "Y1" ? "Y2" : "Y1";
      const otherActive = id === "Y1" ? state.y2Active : state.y1Active;

      let newSelected = state.selectedYCursor;
      if (active) {
        newSelected = id;
      } else if (state.selectedYCursor === id) {
        newSelected = otherActive ? otherId : null;
      }

      const valKey = id === "Y1" ? "y1Value" : "y2Value";
      const currentVal = state[valKey];
      const newVal =
        currentVal !== null
          ? currentVal
          : defaultVal !== undefined
            ? defaultVal
            : null;

      return {
        [activeKey]: active,
        selectedYCursor: newSelected,
        [valKey]: newVal,
      };
    }),

  selectHorizontalCursor: (id) =>
    set((state) => {
      if (id === null) return { selectedYCursor: null };
      const isActive = id === "Y1" ? state.y1Active : state.y2Active;
      return isActive ? { selectedYCursor: id } : state;
    }),

  setHorizontalCursorValue: (id, value) =>
    set(id === "Y1" ? { y1Value: value } : { y2Value: value }),

  stepHorizontalCursor: (id, delta) =>
    set((state) => {
      const current = (id === "Y1" ? state.y1Value : state.y2Value) ?? 0;
      return id === "Y1"
        ? { y1Value: current + delta }
        : { y2Value: current + delta };
    }),

  rebindHorizontalCursors: (prevMin, prevMax, nextMin, nextMax, nextChannel) =>
    set((state) => {
      const prevSpan = prevMax - prevMin;
      const nextSpan = nextMax - nextMin;
      if (
        prevSpan <= 0 ||
        nextSpan <= 0 ||
        !Number.isFinite(prevSpan) ||
        !Number.isFinite(nextSpan)
      ) {
        return {
          boundChannel: nextChannel,
          y1Value: state.y1Value !== null ? nextMin + 0.75 * nextSpan : null,
          y2Value: state.y2Value !== null ? nextMin + 0.25 * nextSpan : null,
        };
      }
      const r1 =
        state.y1Value !== null ? (state.y1Value - prevMin) / prevSpan : null;
      const r2 =
        state.y2Value !== null ? (state.y2Value - prevMin) / prevSpan : null;
      return {
        boundChannel: nextChannel,
        y1Value: r1 !== null ? nextMin + r1 * nextSpan : null,
        y2Value: r2 !== null ? nextMin + r2 * nextSpan : null,
      };
    }),

  applyWorkspaceCursors: (cursors, totalSamples, validChannels) =>
    set(() => {
      const defaults = computeDefaultSampleIndices(totalSamples);
      const c1SampleIndex =
        totalSamples > 0
          ? clampIndex(cursors.c1SampleIndex, totalSamples)
          : defaults.c1Index;
      const c2SampleIndex =
        totalSamples > 0
          ? clampIndex(cursors.c2SampleIndex, totalSamples)
          : defaults.c2Index;
      let selectedCursor: CursorId | null = cursors.selectedCursor;
      if (selectedCursor === "C1" && !cursors.c1Active) {
        selectedCursor = cursors.c2Active ? "C2" : null;
      } else if (selectedCursor === "C2" && !cursors.c2Active) {
        selectedCursor = cursors.c1Active ? "C1" : null;
      }
      let selectedYCursor: HorizontalCursorId | null = cursors.selectedYCursor;
      if (selectedYCursor === "Y1" && !cursors.y1Active) {
        selectedYCursor = cursors.y2Active ? "Y2" : null;
      } else if (selectedYCursor === "Y2" && !cursors.y2Active) {
        selectedYCursor = cursors.y1Active ? "Y1" : null;
      }
      const boundChannel =
        cursors.boundChannel && validChannels.includes(cursors.boundChannel)
          ? cursors.boundChannel
          : null;
      return {
        c1Active: cursors.c1Active,
        c2Active: cursors.c2Active,
        selectedCursor,
        c1SampleIndex,
        c2SampleIndex,
        y1Active: cursors.y1Active,
        y2Active: cursors.y2Active,
        selectedYCursor,
        y1Value:
          typeof cursors.y1Value === "number" &&
          Number.isFinite(cursors.y1Value)
            ? cursors.y1Value
            : null,
        y2Value:
          typeof cursors.y2Value === "number" &&
          Number.isFinite(cursors.y2Value)
            ? cursors.y2Value
            : null,
        boundChannel,
      };
    }),

  initForCapture: (totalSamples) =>
    set(() => {
      const { c1Index, c2Index } = computeDefaultSampleIndices(totalSamples);
      return {
        c1Active: false,
        c2Active: false,
        selectedCursor: null,
        c1SampleIndex: c1Index,
        c2SampleIndex: c2Index,
        y1Active: false,
        y2Active: false,
        selectedYCursor: null,
        y1Value: null,
        y2Value: null,
        boundChannel: null,
      };
    }),

  reset: () =>
    set({
      c1Active: false,
      c2Active: false,
      selectedCursor: null,
      c1SampleIndex: 0,
      c2SampleIndex: 0,
      y1Active: false,
      y2Active: false,
      selectedYCursor: null,
      y1Value: null,
      y2Value: null,
      boundChannel: null,
    }),
}));
