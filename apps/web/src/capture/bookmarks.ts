/**
 * Pure bookmark/annotation constants, validation, sorting, and formatting
 * helpers (issue #289). Zero Zustand or DOM dependencies.
 */

import type {
  CaptureBookmark,
  ParsedCapture,
  TimestampArray,
} from "../types/capture";

export const BOOKMARKS_STORAGE_KEY = "fvf.bookmarks";
export const BOOKMARKS_MAX_COUNT = 100;
export const BOOKMARK_LABEL_MAX_LENGTH = 64;
export const BOOKMARK_NOTE_MAX_LENGTH = 2000;
export const BOOKMARK_CANVAS_LABEL_MAX_CHARS = 20;

let fallbackIdCounter = 0;

/** Generates a unique bookmark identifier client-side. */
export function createBookmarkId(): string {
  if (
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.randomUUID === "function"
  ) {
    return globalThis.crypto.randomUUID();
  }
  fallbackIdCounter += 1;
  return `bm-${Date.now().toString(36)}-${fallbackIdCounter.toString(36)}`;
}

/** Trims and bounds a bookmark label; returns undefined when blank. */
export function sanitizeBookmarkLabel(raw?: string): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim().slice(0, BOOKMARK_LABEL_MAX_LENGTH);
  return trimmed.length > 0 ? trimmed : undefined;
}

/** Bounds a multi-line bookmark note; returns undefined when blank. */
export function sanitizeBookmarkNote(raw?: string): string | undefined {
  if (typeof raw !== "string") return undefined;
  const bounded = raw.slice(0, BOOKMARK_NOTE_MAX_LENGTH);
  return bounded.trim().length > 0 ? bounded : undefined;
}

/** Normalizes an optional channel tag; blank/nullish maps to undefined (`All`). */
export function sanitizeBookmarkChannelId(
  raw?: string | null,
): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** Resolves finite trigger-relative seconds for a sample index. */
export function resolveBookmarkTime(
  timestamps: TimestampArray,
  sampleIndex: number,
): number {
  if (timestamps.length === 0) return 0;
  const clamped = Math.max(
    0,
    Math.min(Math.round(sampleIndex), timestamps.length - 1),
  );
  const t = Number(timestamps[clamped]);
  return Number.isFinite(t) ? t : 0;
}

/** Sorts bookmarks stably by ascending sampleIndex, creation time, and id. */
export function sortBookmarks(
  bookmarks: readonly CaptureBookmark[],
): CaptureBookmark[] {
  return [...bookmarks].sort((a, b) => {
    if (a.sampleIndex !== b.sampleIndex) return a.sampleIndex - b.sampleIndex;
    const ca = a.createdAt ?? "";
    const cb = b.createdAt ?? "";
    if (ca !== cb) return ca < cb ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/** Returns user label or `#1` / `#2` fallback title for a 1-based bookmark ordinal. */
export function bookmarkDisplayTitle(
  bookmark: CaptureBookmark,
  oneBasedIndex: number,
): string {
  const trimmed = bookmark.label?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : `#${oneBasedIndex}`;
}

/** Truncates a string to `maxChars` with a single-character ellipsis. */
export function truncateCanvasLabel(
  text: string,
  maxChars = BOOKMARK_CANVAS_LABEL_MAX_CHARS,
): string {
  if (text.length <= maxChars) return text;
  if (maxChars <= 1) return text.slice(0, maxChars);
  return `${text.slice(0, maxChars - 1)}…`;
}

/**
 * Validates and sanitizes an untrusted per-file bookmark list from `localStorage`.
 * Returns `undefined` when empty/non-array so `readPerFileMap` drops empty keys.
 */
export function sanitizeStoredBookmarks(
  raw: unknown,
): CaptureBookmark[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seenIds = new Set<string>();
  const cleaned: CaptureBookmark[] = [];
  for (const item of raw) {
    if (cleaned.length >= BOOKMARKS_MAX_COUNT) break;
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      continue;
    }
    const rec = item as Record<string, unknown>;
    if (typeof rec.id !== "string" || rec.id.trim() === "") continue;
    if (seenIds.has(rec.id)) continue;
    if (
      typeof rec.sampleIndex !== "number" ||
      !Number.isInteger(rec.sampleIndex) ||
      rec.sampleIndex < 0
    ) {
      continue;
    }
    if (typeof rec.time !== "number" || !Number.isFinite(rec.time)) {
      continue;
    }
    const label = sanitizeBookmarkLabel(
      typeof rec.label === "string" ? rec.label : undefined,
    );
    const note = sanitizeBookmarkNote(
      typeof rec.note === "string" ? rec.note : undefined,
    );
    const channelId = sanitizeBookmarkChannelId(
      typeof rec.channelId === "string" ? rec.channelId : undefined,
    );
    const createdAt =
      typeof rec.createdAt === "string" ? rec.createdAt : undefined;
    const updatedAt =
      typeof rec.updatedAt === "string" ? rec.updatedAt : undefined;

    seenIds.add(rec.id);
    cleaned.push({
      id: rec.id,
      sampleIndex: rec.sampleIndex,
      time: rec.time,
      ...(label !== undefined ? { label } : {}),
      ...(note !== undefined ? { note } : {}),
      ...(channelId !== undefined ? { channelId } : {}),
      ...(createdAt !== undefined ? { createdAt } : {}),
      ...(updatedAt !== undefined ? { updatedAt } : {}),
    });
  }
  return cleaned.length > 0 ? sortBookmarks(cleaned) : undefined;
}

export interface ActiveCursorTarget {
  id: "C1" | "C2";
  sampleIndex: number;
  time: number;
}

/**
 * Resolves the active vertical cursor (`C1` or `C2`) if enabled and within the
 * currently visible X window `[xMin, xMax]` (used by `+ Add` and `B` shortcut).
 */
export function resolveActiveVisibleCursor(
  capture: ParsedCapture | null,
  cursors: {
    c1Active: boolean;
    c2Active: boolean;
    selectedCursor: "C1" | "C2" | null;
    c1SampleIndex: number;
    c2SampleIndex: number;
  },
  xMin: number | null,
  xMax: number | null,
): ActiveCursorTarget | null {
  if (!capture || capture.timestamps.length === 0) return null;
  const order: Array<"C1" | "C2"> =
    cursors.selectedCursor === "C2" ? ["C2", "C1"] : ["C1", "C2"];
  for (const id of order) {
    const active = id === "C1" ? cursors.c1Active : cursors.c2Active;
    if (!active) continue;
    const rawIdx = id === "C1" ? cursors.c1SampleIndex : cursors.c2SampleIndex;
    const sampleIndex = Math.max(
      0,
      Math.min(Math.round(rawIdx), capture.timestamps.length - 1),
    );
    const time = resolveBookmarkTime(capture.timestamps, sampleIndex);
    if (xMin !== null && xMax !== null && (time < xMin || time > xMax)) {
      continue;
    }
    return { id, sampleIndex, time };
  }
  return null;
}
