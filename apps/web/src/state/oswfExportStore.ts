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
  /** Whether to embed `workspace` view & cursor state in `.oswf` (ON by default, `#290`). */
  includeWorkspace: boolean;
  /** Whether to bundle active File 2 Reference Capture + aligned Δt (`#290`). */
  includeReference: boolean;
  setCustomFileName: (name: string) => void;
  setIncludeWorkspace: (include: boolean) => void;
  setIncludeReference: (include: boolean) => void;
  reset: () => void;
}

export function createOswfExportStore() {
  return create<OswfExportStoreState>((set) => ({
    customFileName: "",
    includeWorkspace: true,
    includeReference: true,
    setCustomFileName: (name) =>
      set({ customFileName: sanitizeFileNameDraft(name) }),
    setIncludeWorkspace: (includeWorkspace) => set({ includeWorkspace }),
    setIncludeReference: (includeReference) => set({ includeReference }),
    reset: () =>
      set({
        customFileName: "",
        includeWorkspace: true,
        includeReference: true,
      }),
  }));
}

export const useOswfExportStore = createOswfExportStore();
