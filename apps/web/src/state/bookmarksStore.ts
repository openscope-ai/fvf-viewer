/**
 * Sample-pinned waveform bookmarks store (issue #289):
 * - Stores bookmarks per capture identity (`fileKey`) in `localStorage` under
 *   `fvf.bookmarks` via the shared `#358` storage adapter (`readPerFileMap` /
 *   `writePerFileMap`).
 * - Enforces caps (max 100 per capture, label <= 64 chars, note <= 2,000 chars)
 *   and degrades gracefully on restricted/quota storage.
 * - Coordinates transient UI state: docked panel visibility, jump-to-sample
 *   requests, 1.5 s canvas highlight pulse, and anchored editor requests.
 */

import { create } from "zustand";
import {
  BOOKMARKS_MAX_COUNT,
  BOOKMARKS_STORAGE_KEY,
  createBookmarkId,
  sanitizeBookmarkChannelId,
  sanitizeBookmarkLabel,
  sanitizeBookmarkNote,
  sanitizeStoredBookmarks,
  sortBookmarks,
} from "../capture/bookmarks";
import type { CaptureBookmark } from "../types/capture";
import { readPerFileMap, writePerFileMap } from "./storage";

export { BOOKMARKS_STORAGE_KEY };

export type StoredBookmarksMap = Record<string, CaptureBookmark[]>;

export interface BookmarkJumpRequest {
  bookmarkId: string;
  sampleIndex: number;
  time: number;
  token: number;
}

export interface BookmarkEditorRequest {
  mode: "create" | "edit";
  bookmarkId?: string;
  sampleIndex: number;
  time: number;
  defaultChannelId?: string;
  anchorX: number;
  anchorY: number;
  token: number;
}

export interface AddBookmarkInput {
  sampleIndex: number;
  time: number;
  label?: string;
  note?: string;
  channelId?: string | null;
}

export interface UpdateBookmarkPatch {
  label?: string;
  note?: string;
  channelId?: string | null;
}

export interface BookmarksState {
  fileKey: string | null;
  bookmarks: CaptureBookmark[];
  isOpen: boolean;
  highlightedBookmarkId: string | null;
  jumpRequest: BookmarkJumpRequest | null;
  editorRequest: BookmarkEditorRequest | null;

  setFileKey: (fileKey: string | null) => void;
  replaceFromOswf: (
    fileKey: string | null,
    annotations: readonly CaptureBookmark[],
  ) => void;
  addBookmark: (input: AddBookmarkInput) => CaptureBookmark | null;
  updateBookmark: (id: string, patch: UpdateBookmarkPatch) => void;
  deleteBookmark: (id: string) => void;
  setOpen: (open: boolean) => void;
  toggleOpen: () => void;
  requestJump: (bookmark: CaptureBookmark) => void;
  setHighlightedBookmarkId: (id: string | null) => void;
  openEditor: (request: Omit<BookmarkEditorRequest, "token">) => void;
  closeEditor: () => void;
  reset: () => void;
}

const HIGHLIGHT_DURATION_MS = 1500;

function readStoredBookmarks(): StoredBookmarksMap {
  return readPerFileMap(BOOKMARKS_STORAGE_KEY, sanitizeStoredBookmarks);
}

function writeStoredBookmarks(map: StoredBookmarksMap): void {
  writePerFileMap(BOOKMARKS_STORAGE_KEY, map);
}

function persistBookmarksForKey(
  fileKey: string | null,
  bookmarks: CaptureBookmark[],
): void {
  if (!fileKey) return;
  const stored = readStoredBookmarks();
  if (bookmarks.length === 0) {
    delete stored[fileKey];
  } else {
    stored[fileKey] = bookmarks;
  }
  writeStoredBookmarks(stored);
}

function sanitizeIncomingOswfBookmarks(
  annotations: readonly CaptureBookmark[],
): CaptureBookmark[] {
  const seenIds = new Set<string>();
  const cleaned: CaptureBookmark[] = [];
  for (const item of annotations) {
    if (cleaned.length >= BOOKMARKS_MAX_COUNT) break;
    if (!item.id || seenIds.has(item.id)) continue;
    if (!Number.isInteger(item.sampleIndex) || item.sampleIndex < 0) continue;
    if (!Number.isFinite(item.time)) continue;
    seenIds.add(item.id);
    const label = sanitizeBookmarkLabel(item.label);
    const note = sanitizeBookmarkNote(item.note);
    const channelId = sanitizeBookmarkChannelId(item.channelId);
    cleaned.push({
      id: item.id,
      sampleIndex: item.sampleIndex,
      time: item.time,
      ...(label !== undefined ? { label } : {}),
      ...(note !== undefined ? { note } : {}),
      ...(channelId !== undefined ? { channelId } : {}),
      ...(item.createdAt !== undefined ? { createdAt: item.createdAt } : {}),
      ...(item.updatedAt !== undefined ? { updatedAt: item.updatedAt } : {}),
    });
  }
  return sortBookmarks(cleaned);
}

export function createBookmarksStore() {
  let nextToken = 1;
  let highlightTimer: ReturnType<typeof setTimeout> | null = null;

  const clearHighlightTimer = () => {
    if (highlightTimer !== null) {
      clearTimeout(highlightTimer);
      highlightTimer = null;
    }
  };

  return create<BookmarksState>((set, get) => ({
    fileKey: null,
    bookmarks: [],
    isOpen: false,
    highlightedBookmarkId: null,
    jumpRequest: null,
    editorRequest: null,

    setFileKey: (fileKey) => {
      clearHighlightTimer();
      if (!fileKey) {
        set({
          fileKey: null,
          bookmarks: [],
          highlightedBookmarkId: null,
          jumpRequest: null,
          editorRequest: null,
        });
        return;
      }
      const stored = readStoredBookmarks();
      const loaded = stored[fileKey] ? sortBookmarks(stored[fileKey]) : [];
      set({
        fileKey,
        bookmarks: loaded,
        highlightedBookmarkId: null,
        jumpRequest: null,
        editorRequest: null,
      });
    },

    replaceFromOswf: (fileKey, annotations) => {
      clearHighlightTimer();
      const next = sanitizeIncomingOswfBookmarks(annotations);
      set({
        fileKey,
        bookmarks: next,
        highlightedBookmarkId: null,
        jumpRequest: null,
        editorRequest: null,
      });
      persistBookmarksForKey(fileKey, next);
    },

    addBookmark: (input) => {
      const state = get();
      if (state.bookmarks.length >= BOOKMARKS_MAX_COUNT) {
        return null;
      }
      const sampleIndex = Math.max(0, Math.round(input.sampleIndex));
      const time = Number.isFinite(input.time) ? input.time : 0;
      const now = new Date().toISOString();
      const label = sanitizeBookmarkLabel(input.label);
      const note = sanitizeBookmarkNote(input.note);
      const channelId = sanitizeBookmarkChannelId(input.channelId);
      const created: CaptureBookmark = {
        id: createBookmarkId(),
        sampleIndex,
        time,
        ...(label !== undefined ? { label } : {}),
        ...(note !== undefined ? { note } : {}),
        ...(channelId !== undefined ? { channelId } : {}),
        createdAt: now,
        updatedAt: now,
      };
      const next = sortBookmarks([...state.bookmarks, created]);
      set({ bookmarks: next });
      persistBookmarksForKey(state.fileKey, next);
      return created;
    },

    updateBookmark: (id, patch) => {
      const state = get();
      const idx = state.bookmarks.findIndex((b) => b.id === id);
      if (idx < 0) return;
      const prev = state.bookmarks[idx]!;
      const label =
        patch.label !== undefined
          ? sanitizeBookmarkLabel(patch.label)
          : prev.label;
      const note =
        patch.note !== undefined ? sanitizeBookmarkNote(patch.note) : prev.note;
      const channelId =
        patch.channelId !== undefined
          ? sanitizeBookmarkChannelId(patch.channelId)
          : prev.channelId;
      const updated: CaptureBookmark = {
        id: prev.id,
        sampleIndex: prev.sampleIndex,
        time: prev.time,
        ...(label !== undefined ? { label } : {}),
        ...(note !== undefined ? { note } : {}),
        ...(channelId !== undefined ? { channelId } : {}),
        ...(prev.createdAt !== undefined ? { createdAt: prev.createdAt } : {}),
        updatedAt: new Date().toISOString(),
      };
      const next = sortBookmarks([
        ...state.bookmarks.slice(0, idx),
        updated,
        ...state.bookmarks.slice(idx + 1),
      ]);
      set({ bookmarks: next });
      persistBookmarksForKey(state.fileKey, next);
    },

    deleteBookmark: (id) => {
      const state = get();
      if (!state.bookmarks.some((b) => b.id === id)) return;
      const next = state.bookmarks.filter((b) => b.id !== id);
      const wasHighlighted = state.highlightedBookmarkId === id;
      if (wasHighlighted) {
        clearHighlightTimer();
      }
      set({
        bookmarks: next,
        ...(wasHighlighted ? { highlightedBookmarkId: null } : {}),
      });
      persistBookmarksForKey(state.fileKey, next);
    },

    setOpen: (isOpen) => set({ isOpen }),

    toggleOpen: () => set((state) => ({ isOpen: !state.isOpen })),

    requestJump: (bookmark) => {
      clearHighlightTimer();
      const token = nextToken;
      nextToken += 1;
      set({
        highlightedBookmarkId: bookmark.id,
        jumpRequest: {
          bookmarkId: bookmark.id,
          sampleIndex: bookmark.sampleIndex,
          time: bookmark.time,
          token,
        },
      });
      highlightTimer = setTimeout(() => {
        highlightTimer = null;
        set((state) =>
          state.highlightedBookmarkId === bookmark.id
            ? { highlightedBookmarkId: null }
            : state,
        );
      }, HIGHLIGHT_DURATION_MS);
    },

    setHighlightedBookmarkId: (highlightedBookmarkId) => {
      clearHighlightTimer();
      set({ highlightedBookmarkId });
    },

    openEditor: (request) => {
      const token = nextToken;
      nextToken += 1;
      set({
        editorRequest: {
          ...request,
          token,
        },
      });
    },

    closeEditor: () => set({ editorRequest: null }),

    reset: () => {
      clearHighlightTimer();
      set({
        fileKey: null,
        bookmarks: [],
        isOpen: false,
        highlightedBookmarkId: null,
        jumpRequest: null,
        editorRequest: null,
      });
    },
  }));
}

export const useBookmarksStore = createBookmarksStore();
