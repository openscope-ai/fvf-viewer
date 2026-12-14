/**
 * Unit tests for browser-local recent-captures MRU cache and per-capture
 * continuity storage (issue #290).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ParsedCapture } from "../types/capture";
import {
  createMemoryStorageAdapter,
  resetStorageAdapter,
  setStorageAdapter,
} from "./storage";
import {
  RECENT_CAPTURES_MAX_FILE_BYTES,
  RECENT_CAPTURES_MAX_ITEMS,
  RECENT_CAPTURES_MAX_TOTAL_BYTES,
  createMemoryBlobStore,
  resetRecentCapturesBlobStore,
  setRecentCapturesBlobStore,
  type MemoryBlobStore,
  type RecentCapturesBlobStore,
} from "./recentCapturesDb";
import {
  LOCAL_SESSIONS_MAX_ENTRIES,
  LOCAL_SESSIONS_STORAGE_KEY,
  RECENT_CAPTURES_STORAGE_KEY,
  clearAllRecentCaptures,
  loadLocalSession,
  recordRecentCapture,
  removeRecentCapture,
  saveLocalSession,
  useRecentCapturesStore,
} from "./localSessionStore";

function makeStubCapture(name = "cap", sampleCount = 8): ParsedCapture {
  const timestamps = new Float32Array(sampleCount);
  const data = new Float32Array(sampleCount);
  return {
    timestamps,
    channels: [
      {
        id: "A",
        name: "A",
        label: "Input A",
        derived: false,
        kind: "analog",
        data,
      },
      {
        id: "B",
        name: "B",
        label: "Input B",
        derived: false,
        kind: "analog",
        data: new Float32Array(sampleCount),
      },
    ],
    derivedChannels: [],
    warnings: [],
    metadata: {
      capturedAt: "2026-12-14T10:00:00Z",
      timeAxis: {
        kind: "uniform",
        t0: 0,
        dt: 0.001,
        sampleCount,
        unit: "s",
      },
      samples: sampleCount,
      deltaT: 0.001,
      channels: [
        {
          id: "A",
          name: "A",
          label: "Input A",
          derived: false,
          kind: "analog",
          samples: sampleCount,
          deltaT: 0.001,
          unit: "V",
        },
        {
          id: "B",
          name: "B",
          label: "Input B",
          derived: false,
          kind: "analog",
          samples: sampleCount,
          deltaT: 0.001,
          unit: "V",
        },
      ],
      provenance: {
        sourceFormat: "fluke-fvf",
        originalFileName: `${name}.fvf`,
      },
    },
  };
}

describe("localSessionStore (#290)", () => {
  let memoryStorage: ReturnType<typeof createMemoryStorageAdapter>;
  let blobStore: MemoryBlobStore;

  beforeEach(() => {
    memoryStorage = createMemoryStorageAdapter();
    setStorageAdapter(memoryStorage);
    blobStore = createMemoryBlobStore();
    setRecentCapturesBlobStore(blobStore);
    useRecentCapturesStore.getState().refresh();
  });

  afterEach(() => {
    vi.useRealTimers();
    resetStorageAdapter();
    resetRecentCapturesBlobStore();
    useRecentCapturesStore.getState().setEntries([]);
  });

  it("maintains MRU ordering and promotes reopened entries to the top", async () => {
    const cap = makeStubCapture();
    await recordRecentCapture({
      fileKey: "key-1",
      fileName: "one.fvf",
      capture: cap,
      rawBytes: new ArrayBuffer(1024),
      bookmarkCount: 1,
      hasComparison: false,
    });
    await recordRecentCapture({
      fileKey: "key-2",
      fileName: "two.fvf",
      capture: cap,
      rawBytes: new ArrayBuffer(2048),
      bookmarkCount: 0,
      hasComparison: false,
    });
    await recordRecentCapture({
      fileKey: "key-1",
      fileName: "one.fvf",
      capture: cap,
      rawBytes: new ArrayBuffer(1024),
      bookmarkCount: 3,
      hasComparison: true,
    });

    const entries = useRecentCapturesStore.getState().entries;
    expect(entries.map((e) => e.fileKey)).toEqual(["key-1", "key-2"]);
    expect(entries[0]?.bookmarkCount).toBe(3);
    expect(entries[0]?.hasComparison).toBe(true);
  });

  it("enforces the 8-item cap with silent LRU eviction", async () => {
    const cap = makeStubCapture();
    for (let i = 1; i <= RECENT_CAPTURES_MAX_ITEMS + 2; i += 1) {
      const ok = await recordRecentCapture({
        fileKey: `k-${i}`,
        fileName: `file-${i}.fvf`,
        capture: cap,
        rawBytes: new ArrayBuffer(1024),
        bookmarkCount: 0,
        hasComparison: false,
      });
      expect(ok).toBe(true);
    }

    const entries = useRecentCapturesStore.getState().entries;
    expect(entries).toHaveLength(RECENT_CAPTURES_MAX_ITEMS);
    expect(entries[0]?.fileKey).toBe(`k-${RECENT_CAPTURES_MAX_ITEMS + 2}`);
    expect(entries[entries.length - 1]?.fileKey).toBe("k-3");
    expect(blobStore.keys().sort()).toEqual(
      entries.map((e) => e.fileKey).sort(),
    );
    expect(await blobStore.get("k-1")).toBeNull();
    expect(await blobStore.get("k-2")).toBeNull();
  });

  it("evicts oldest IndexedDB blobs above the 50 MiB budget while local-sessions keeps up to 20 entries", async () => {
    const cap = makeStubCapture();
    const elevenMiB = 11 * 1024 * 1024;
    for (let i = 1; i <= 5; i += 1) {
      await recordRecentCapture({
        fileKey: `big-${i}`,
        fileName: `big-${i}.fvf`,
        capture: cap,
        rawBytes: new ArrayBuffer(elevenMiB),
        bookmarkCount: 0,
        hasComparison: false,
      });
    }

    const entries = useRecentCapturesStore.getState().entries;
    expect(entries.map((e) => e.fileKey)).toEqual([
      "big-5",
      "big-4",
      "big-3",
      "big-2",
    ]);
    expect(blobStore.totalBytes()).toBeLessThanOrEqual(
      RECENT_CAPTURES_MAX_TOTAL_BYTES,
    );
    expect(await blobStore.get("big-1")).toBeNull();

    // fvf.local-sessions keeps up to 20 entries with LRU eviction on timestamps.
    vi.useFakeTimers();
    const baseTime = new Date("2026-12-14T12:00:00Z").getTime();
    for (let i = 1; i <= LOCAL_SESSIONS_MAX_ENTRIES + 3; i += 1) {
      vi.setSystemTime(baseTime + i * 1000);
      saveLocalSession(`sess-${i}`, {
        activeChannels: ["A"],
        selectedChannel: "A",
      });
    }
    const storedRaw = JSON.parse(
      memoryStorage.getItem(LOCAL_SESSIONS_STORAGE_KEY) ?? "{}",
    ) as Record<string, unknown>;
    expect(Object.keys(storedRaw)).toHaveLength(LOCAL_SESSIONS_MAX_ENTRIES);
    expect(storedRaw["sess-1"]).toBeUndefined();
    expect(storedRaw["sess-2"]).toBeUndefined();
    expect(storedRaw["sess-3"]).toBeUndefined();
    expect(storedRaw[`sess-${LOCAL_SESSIONS_MAX_ENTRIES + 3}`]).toBeDefined();
  });

  it("skips blobs larger than 15 MiB silently while retaining local-session continuity", async () => {
    const cap = makeStubCapture();
    const ok = await recordRecentCapture({
      fileKey: "huge-file",
      fileName: "huge.fvf",
      capture: cap,
      rawBytes: new ArrayBuffer(RECENT_CAPTURES_MAX_FILE_BYTES + 1),
      bookmarkCount: 0,
      hasComparison: false,
    });
    expect(ok).toBe(false);
    expect(useRecentCapturesStore.getState().entries).toHaveLength(0);
    expect(blobStore.keys()).toEqual([]);

    saveLocalSession("huge-file", {
      activeChannels: ["B"],
      selectedChannel: "B",
    });
    const loaded = loadLocalSession("huge-file", cap);
    expect(loaded?.activeChannels).toEqual(["B"]);
    expect(loaded?.selectedChannel).toBe("B");
  });

  it("retries once after oldest eviction when IndexedDB put rejects, and degrades cleanly on persistent failure", async () => {
    const cap = makeStubCapture();
    await recordRecentCapture({
      fileKey: "old-entry",
      fileName: "old.fvf",
      capture: cap,
      rawBytes: new ArrayBuffer(1024),
      bookmarkCount: 0,
      hasComparison: false,
    });

    let putCalls = 0;
    const flakyStore: RecentCapturesBlobStore = {
      get: (k) => blobStore.get(k),
      put: async (k, b) => {
        putCalls += 1;
        if (putCalls === 1) return false;
        return blobStore.put(k, b);
      },
      delete: (k) => blobStore.delete(k),
      clear: () => blobStore.clear(),
    };
    setRecentCapturesBlobStore(flakyStore);

    const recovered = await recordRecentCapture({
      fileKey: "new-entry",
      fileName: "new.fvf",
      capture: cap,
      rawBytes: new ArrayBuffer(2048),
      bookmarkCount: 1,
      hasComparison: false,
    });
    expect(recovered).toBe(true);
    expect(
      useRecentCapturesStore.getState().entries.map((e) => e.fileKey),
    ).toEqual(["new-entry"]);
    expect(await blobStore.get("old-entry")).toBeNull();

    saveLocalSession("local-survives", {
      activeChannels: ["A"],
      selectedChannel: "A",
    });

    // Persistent quota / unavailable failure never throws and leaves local-sessions intact.
    setRecentCapturesBlobStore({
      get: async () => null,
      put: async () => false,
      delete: async () => {},
      clear: async () => {},
    });
    const failed = await recordRecentCapture({
      fileKey: "blocked-entry",
      fileName: "blocked.fvf",
      capture: cap,
      rawBytes: new ArrayBuffer(512),
      bookmarkCount: 0,
      hasComparison: false,
    });
    expect(failed).toBe(false);
    expect(useRecentCapturesStore.getState().entries).toEqual([]);
    expect(loadLocalSession("local-survives", cap)?.activeChannels).toEqual([
      "A",
    ]);
  });

  it("removes individual captures and clears all local recent state cleanly", async () => {
    const cap = makeStubCapture();
    for (const name of ["alpha", "beta"]) {
      await recordRecentCapture({
        fileKey: name,
        fileName: `${name}.fvf`,
        capture: cap,
        rawBytes: new ArrayBuffer(512),
        bookmarkCount: 0,
        hasComparison: false,
      });
      saveLocalSession(name, { activeChannels: ["A"] });
    }

    await removeRecentCapture("alpha");
    expect(
      useRecentCapturesStore.getState().entries.map((e) => e.fileKey),
    ).toEqual(["beta"]);
    expect(loadLocalSession("alpha", cap)).toBeNull();
    expect(loadLocalSession("beta", cap)).not.toBeNull();
    expect(await blobStore.get("alpha")).toBeNull();
    expect(await blobStore.get("beta")).not.toBeNull();

    await clearAllRecentCaptures();
    expect(useRecentCapturesStore.getState().entries).toEqual([]);
    expect(memoryStorage.getItem(RECENT_CAPTURES_STORAGE_KEY)).toBeNull();
    expect(memoryStorage.getItem(LOCAL_SESSIONS_STORAGE_KEY)).toBeNull();
    expect(blobStore.keys()).toEqual([]);
  });
});
