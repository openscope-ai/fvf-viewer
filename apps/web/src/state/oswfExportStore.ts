/**
 * Client-side `.oswf` export options store (issue #378).
 * Tracks the optional custom download filename draft cleanly separated from
 * raw capture state so #290 can extend it with workspace/reference toggles.
 */

import { create } from "zustand";
import { sanitizeFileNameDraft } from "./pngExportStore";

export interface OswfExportStoreState {
  /** Custom download filename draft; empty falls back to `<capture-stem>.oswf`. */
  customFileName: string;
  setCustomFileName: (name: string) => void;
  reset: () => void;
}

export function createOswfExportStore() {
  return create<OswfExportStoreState>((set) => ({
    customFileName: "",
    setCustomFileName: (name) =>
      set({ customFileName: sanitizeFileNameDraft(name) }),
    reset: () => set({ customFileName: "" }),
  }));
}

export const useOswfExportStore = createOswfExportStore();
