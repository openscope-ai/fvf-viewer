/**
 * Measurements panel state store (issues #278, #280):
 * - Controls visibility of the automatic measurements table.
 * - Controls Gating Mode: "visible" (Visible Window) vs "full" (Full Record).
 * - Controls Statistics View: toggles running statistics table.
 * - Stores online accumulated statistics (Count, Min, Max, Mean, StdDev).
 * - Avoids spurious accumulation via per-metric signature deduplication (F-DEDUP-SCOPE-1).
 * - Persists the open/collapsed state in localStorage under `fvf.measurements-open`.
 */

import { create } from "zustand";
import type { WorkspaceMeasurementsState } from "../capture/workspaceState";
import {
  type MeasurementAccumulator,
  updateAccumulator,
} from "../components/measurements/measurementStats";
import { readString, writeString } from "./storage";

export const MEASUREMENTS_STORAGE_KEY = "fvf.measurements-open";

export function loadMeasurementsOpen(): boolean {
  return readString(MEASUREMENTS_STORAGE_KEY) === "true";
}

export function saveMeasurementsOpen(open: boolean): void {
  writeString(MEASUREMENTS_STORAGE_KEY, String(open));
}

export type MeasurementGatingMode = "visible" | "full";

export interface MeasurementBatchItem {
  key: string;
  value: number | null;
  signature: string;
  unit?: string;
}

export interface MeasurementsState {
  isOpen: boolean;
  gatingMode: MeasurementGatingMode;
  showStats: boolean;
  accumulators: Record<string, MeasurementAccumulator>;
  lastSignatures: Record<string, string>;

  setOpen: (open: boolean) => void;
  toggleOpen: () => void;
  setGatingMode: (mode: MeasurementGatingMode) => void;
  setShowStats: (show: boolean) => void;
  toggleShowStats: () => void;
  applyWorkspaceConfig: (
    config: WorkspaceMeasurementsState,
    options?: { persistOpen?: boolean },
  ) => void;
  rehydrateDefaultsFromStorage: () => void;
  accumulateBatch: (items: MeasurementBatchItem[]) => void;
  clearStats: () => void;
  reset: () => void;
}

export const useMeasurementsStore = create<MeasurementsState>((set) => ({
  isOpen: loadMeasurementsOpen(),
  gatingMode: "visible",
  showStats: false,
  accumulators: {},
  lastSignatures: {},

  setOpen: (isOpen: boolean) => {
    saveMeasurementsOpen(isOpen);
    set({ isOpen });
  },
  toggleOpen: () => {
    set((state) => {
      const next = !state.isOpen;
      saveMeasurementsOpen(next);
      return { isOpen: next };
    });
  },
  setGatingMode: (gatingMode: MeasurementGatingMode) => {
    set({ gatingMode });
  },
  setShowStats: (showStats: boolean) => {
    set({ showStats });
  },
  toggleShowStats: () => {
    set((state) => ({ showStats: !state.showStats }));
  },
  applyWorkspaceConfig: (config, options) => {
    if (options?.persistOpen) {
      saveMeasurementsOpen(config.open);
    }
    set({
      isOpen: config.open,
      gatingMode: config.gatingMode,
      showStats: config.showStats,
      accumulators: {},
      lastSignatures: {},
    });
  },
  rehydrateDefaultsFromStorage: () => {
    set({
      isOpen: loadMeasurementsOpen(),
      gatingMode: "visible",
      showStats: false,
      accumulators: {},
      lastSignatures: {},
    });
  },
  accumulateBatch: (items: MeasurementBatchItem[]) => {
    set((state) => {
      let changed = false;
      const nextAcc = { ...state.accumulators };
      const nextSignatures = { ...state.lastSignatures };

      for (const item of items) {
        if (item.value === null || !Number.isFinite(item.value)) continue;

        // F-DEDUP-SCOPE-1: Deduplicate per-metric based on its own input signature
        if (state.lastSignatures[item.key] === item.signature) {
          continue;
        }

        nextAcc[item.key] = updateAccumulator(
          nextAcc[item.key],
          item.value,
          item.unit ?? "",
        );
        nextSignatures[item.key] = item.signature;
        changed = true;
      }

      return changed
        ? { accumulators: nextAcc, lastSignatures: nextSignatures }
        : state;
    });
  },
  clearStats: () => {
    set((state) => ({
      accumulators: {},
      lastSignatures: { ...state.lastSignatures },
    }));
  },
  reset: () => {
    saveMeasurementsOpen(false);
    set({
      isOpen: false,
      gatingMode: "visible",
      showStats: false,
      accumulators: {},
      lastSignatures: {},
    });
  },
}));
