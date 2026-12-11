import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BOOKMARKS_MAX_COUNT,
  BOOKMARKS_STORAGE_KEY,
  BOOKMARK_LABEL_MAX_LENGTH,
  BOOKMARK_NOTE_MAX_LENGTH,
} from "../capture/bookmarks";
import { createBookmarksStore, useBookmarksStore } from "./bookmarksStore";
import {
  resetSession,
  setBookmarksPanelOpen,
  setMeasurementsPanelOpen,
} from "./captureSession";
import { useMeasurementsStore } from "./measurementsStore";
import {
  createMemoryStorageAdapter,
  resetStorageAdapter,
  setStorageAdapter,
  type StorageAdapter,
} from "./storage";

describe("bookmarksStore (issue #289)", () => {
  beforeEach(() => {
    setStorageAdapter(createMemoryStorageAdapter());
    resetSession();
  });

  afterEach(() => {
    resetSession();
    resetStorageAdapter();
    vi.useRealTimers();
  });

  it("supports CRUD, chronological sorting, label/note caps, and 100-item cap", () => {
    const store = createBookmarksStore();
    store.getState().setFileKey("cap1.fvf::20260101120000");

    const second = store.getState().addBookmark({
      sampleIndex: 50,
      time: 0.05,
      label: `  ${"L".repeat(80)}  `,
      note: "N".repeat(2500),
      channelId: "B",
    });
    const first = store.getState().addBookmark({
      sampleIndex: 10,
      time: 0.01,
      label: "   ",
      note: "Line 1\nLine 2",
      channelId: null,
    });

    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    const list = store.getState().bookmarks;
    expect(list.map((b) => b.sampleIndex)).toEqual([10, 50]);
    expect(list[0]?.label).toBeUndefined();
    expect(list[0]?.channelId).toBeUndefined();
    expect(list[0]?.note).toBe("Line 1\nLine 2");
    expect(list[1]?.label).toHaveLength(BOOKMARK_LABEL_MAX_LENGTH);
    expect(list[1]?.note).toHaveLength(BOOKMARK_NOTE_MAX_LENGTH);
    expect(list[1]?.channelId).toBe("B");

    store.getState().updateBookmark(first!.id, {
      label: "Updated trigger",
      channelId: "A",
      note: "",
    });
    const updated = store.getState().bookmarks.find((b) => b.id === first!.id)!;
    expect(updated.label).toBe("Updated trigger");
    expect(updated.channelId).toBe("A");
    expect(updated.note).toBeUndefined();

    // Fill up to 100 bookmarks and verify the 101st returns null.
    for (let i = 2; i < BOOKMARKS_MAX_COUNT; i += 1) {
      expect(
        store.getState().addBookmark({ sampleIndex: i + 100, time: i * 1e-3 }),
      ).not.toBeNull();
    }
    expect(store.getState().bookmarks).toHaveLength(BOOKMARKS_MAX_COUNT);
    expect(
      store.getState().addBookmark({ sampleIndex: 999, time: 0.999 }),
    ).toBeNull();

    store.getState().deleteBookmark(second!.id);
    expect(store.getState().bookmarks).toHaveLength(BOOKMARKS_MAX_COUNT - 1);
  });

  it("persists per capture identity under fvf.bookmarks and degrades gracefully on storage errors", () => {
    const memory = createMemoryStorageAdapter();
    setStorageAdapter(memory);

    const storeA = createBookmarksStore();
    storeA.getState().setFileKey("alpha.fvf::1000");
    storeA
      .getState()
      .addBookmark({ sampleIndex: 5, time: 0.005, label: "Alpha" });

    storeA.getState().setFileKey("beta.fvf::2000");
    expect(storeA.getState().bookmarks).toEqual([]);
    storeA
      .getState()
      .addBookmark({ sampleIndex: 12, time: 0.012, label: "Beta" });

    // Switching back to null clears memory without deleting persisted records.
    storeA.getState().setFileKey(null);
    expect(storeA.getState().bookmarks).toEqual([]);
    expect(memory.snapshot()[BOOKMARKS_STORAGE_KEY]).toBeTruthy();

    // Rehydrating in a fresh store restores per-file records.
    const storeB = createBookmarksStore();
    storeB.getState().setFileKey("alpha.fvf::1000");
    expect(storeB.getState().bookmarks).toHaveLength(1);
    expect(storeB.getState().bookmarks[0]?.label).toBe("Alpha");

    // Corrupt entries or throwing storage never crash in-session CRUD.
    const throwingStorage: StorageAdapter = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota exceeded");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    };
    setStorageAdapter(throwingStorage);
    const storeC = createBookmarksStore();
    storeC.getState().setFileKey("gamma.fvf::3000");
    const created = storeC
      .getState()
      .addBookmark({ sampleIndex: 3, time: 0.003, label: "In-memory only" });
    expect(created?.label).toBe("In-memory only");
    expect(storeC.getState().bookmarks).toHaveLength(1);
  });

  it("replaceFromOswf overwrites and syncs local storage and requestJump pulses highlight", () => {
    vi.useFakeTimers();
    const memory = createMemoryStorageAdapter();
    setStorageAdapter(memory);

    const store = createBookmarksStore();
    store.getState().setFileKey("cap.oswf::1111");
    store
      .getState()
      .addBookmark({ sampleIndex: 1, time: 0.001, label: "Stale" });

    store
      .getState()
      .replaceFromOswf("cap.oswf::1111", [
        { id: "oswf-1", sampleIndex: 40, time: 0.04, label: "Portable" },
      ]);
    expect(store.getState().bookmarks).toHaveLength(1);
    expect(store.getState().bookmarks[0]?.id).toBe("oswf-1");

    const fresh = createBookmarksStore();
    fresh.getState().setFileKey("cap.oswf::1111");
    expect(fresh.getState().bookmarks[0]?.label).toBe("Portable");

    store.getState().requestJump(store.getState().bookmarks[0]!);
    expect(store.getState().highlightedBookmarkId).toBe("oswf-1");
    expect(store.getState().jumpRequest?.sampleIndex).toBe(40);

    vi.advanceTimersByTime(1600);
    expect(store.getState().highlightedBookmarkId).toBeNull();
  });

  it("enforces mutual exclusion between Bookmarks and Measurements panels", () => {
    setMeasurementsPanelOpen(true);
    expect(useMeasurementsStore.getState().isOpen).toBe(true);
    expect(useBookmarksStore.getState().isOpen).toBe(false);

    setBookmarksPanelOpen(true);
    expect(useBookmarksStore.getState().isOpen).toBe(true);
    expect(useMeasurementsStore.getState().isOpen).toBe(false);

    useMeasurementsStore.getState().setOpen(true);
    expect(useMeasurementsStore.getState().isOpen).toBe(true);
    expect(useBookmarksStore.getState().isOpen).toBe(false);
  });
});
