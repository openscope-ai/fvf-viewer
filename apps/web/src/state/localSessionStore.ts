/**
 * Browser-local recent-captures index (`fvf.recent-captures`, MRU max 8 / 50 MiB
 * IndexedDB cache) and lightweight per-capture continuity store
 * (`fvf.local-sessions`, LRU max 20 in `localStorage`) for issue #290.
 *
 * All persistence goes through the shared `#358` `StorageAdapter` and local
 * `recentCapturesDb` — zero network requests, zero server uploads.
 */

import { create } from "zustand";
import { makeChannelId } from "../capture/channelCatalog";
import { sanitizeWorkspaceState } from "../capture/workspaceState";
import type { CaptureWorkspaceState, ParsedCapture } from "../types/capture";
import {
  RECENT_CAPTURES_MAX_FILE_BYTES,
  RECENT_CAPTURES_MAX_ITEMS,
  RECENT_CAPTURES_MAX_TOTAL_BYTES,
  getRecentCapturesBlobStore,
} from "./recentCapturesDb";
import { readJson, writeJson, writeString } from "./storage";

export const LOCAL_SESSIONS_STORAGE_KEY = "fvf.local-sessions";
export const RECENT_CAPTURES_STORAGE_KEY = "fvf.recent-captures";
export const LOCAL_SESSIONS_MAX_ENTRIES = 20;

export interface RecentCaptureEntry {
  fileKey: string;
  fileName: string;
  capturedAt: string | null;
  lastOpenedAt: string;
  channelCount: number;
  channelNames: string[];
  sampleCount: number;
  byteLength: number;
  bookmarkCount: number;
  hasComparison: boolean;
}

export interface LocalSessionRecord {
  workspace: CaptureWorkspaceState;
  updatedAt: string;
}

export type StoredLocalSessions = Record<string, LocalSessionRecord>;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readStoredLocalSessions(): StoredLocalSessions {
  return readJson<StoredLocalSessions>(
    LOCAL_SESSIONS_STORAGE_KEY,
    {},
    (raw) => {
      if (!isPlainObject(raw)) return {};
      const cleaned: StoredLocalSessions = {};
      for (const [key, val] of Object.entries(raw)) {
        if (typeof key !== "string" || !isPlainObject(val)) continue;
        if (
          !isPlainObject(val.workspace) ||
          typeof val.updatedAt !== "string"
        ) {
          continue;
        }
        cleaned[key] = {
          workspace: val.workspace as CaptureWorkspaceState,
          updatedAt: val.updatedAt,
        };
      }
      return cleaned;
    },
  );
}

function writeStoredLocalSessions(sessions: StoredLocalSessions): void {
  writeJson(LOCAL_SESSIONS_STORAGE_KEY, sessions, {
    isEmpty: (s) => Object.keys(s).length === 0,
  });
}

function readStoredRecentCaptures(): RecentCaptureEntry[] {
  return readJson<RecentCaptureEntry[]>(
    RECENT_CAPTURES_STORAGE_KEY,
    [],
    (raw) => {
      if (!Array.isArray(raw)) return [];
      const cleaned: RecentCaptureEntry[] = [];
      const seen = new Set<string>();
      for (const item of raw) {
        if (!isPlainObject(item)) continue;
        if (
          typeof item.fileKey !== "string" ||
          !item.fileKey ||
          seen.has(item.fileKey) ||
          typeof item.fileName !== "string" ||
          !item.fileName ||
          typeof item.lastOpenedAt !== "string" ||
          typeof item.channelCount !== "number" ||
          !Number.isInteger(item.channelCount) ||
          item.channelCount < 0 ||
          typeof item.sampleCount !== "number" ||
          !Number.isInteger(item.sampleCount) ||
          item.sampleCount < 0 ||
          typeof item.byteLength !== "number" ||
          !Number.isFinite(item.byteLength) ||
          item.byteLength <= 0
        ) {
          continue;
        }
        const channelNames = Array.isArray(item.channelNames)
          ? item.channelNames.filter((n): n is string => typeof n === "string")
          : [];
        seen.add(item.fileKey);
        cleaned.push({
          fileKey: item.fileKey,
          fileName: item.fileName,
          capturedAt:
            typeof item.capturedAt === "string" ? item.capturedAt : null,
          lastOpenedAt: item.lastOpenedAt,
          channelCount: item.channelCount,
          channelNames,
          sampleCount: item.sampleCount,
          byteLength: item.byteLength,
          bookmarkCount:
            typeof item.bookmarkCount === "number" &&
            Number.isInteger(item.bookmarkCount) &&
            item.bookmarkCount >= 0
              ? item.bookmarkCount
              : 0,
          hasComparison: item.hasComparison === true,
        });
      }
      return cleaned.slice(0, RECENT_CAPTURES_MAX_ITEMS);
    },
  );
}

function writeStoredRecentCaptures(entries: RecentCaptureEntry[]): void {
  writeJson(RECENT_CAPTURES_STORAGE_KEY, entries, {
    isEmpty: (list) => list.length === 0,
  });
}

export interface RecentCapturesStoreState {
  entries: RecentCaptureEntry[];
  refresh: () => void;
  setEntries: (entries: RecentCaptureEntry[]) => void;
}

export const useRecentCapturesStore = create<RecentCapturesStoreState>(
  (set) => ({
    entries: readStoredRecentCaptures(),
    refresh: () => set({ entries: readStoredRecentCaptures() }),
    setEntries: (entries) => set({ entries }),
  }),
);

/**
 * Loads and validates a saved local session snapshot for `capture` (returning
 * `null` when absent).
 */
export function loadLocalSession(
  fileKey: string | null,
  capture: ParsedCapture,
  referenceCapture?: ParsedCapture | null,
): CaptureWorkspaceState | null {
  if (!fileKey) return null;
  const sessions = readStoredLocalSessions();
  const record = sessions[fileKey];
  if (!record) return null;
  const sanitized = sanitizeWorkspaceState(record.workspace, {
    primaryChannels: capture.channels.map((ch) => ch.name),
    referenceChannels: referenceCapture?.channels.map((ch) =>
      makeChannelId("reference", ch.name),
    ),
    sampleCount: capture.timestamps.length,
    allowChannelInvert: true,
  });
  return sanitized ?? null;
}

/**
 * Persists a lightweight per-file workspace continuity snapshot in
 * `localStorage` (`fvf.local-sessions`, LRU-capped at 20 entries).
 */
export function saveLocalSession(
  fileKey: string | null,
  workspace: CaptureWorkspaceState,
  options?: { bookmarkCount?: number; hasComparison?: boolean },
): void {
  if (!fileKey) return;
  const sessions = readStoredLocalSessions();
  sessions[fileKey] = {
    workspace,
    updatedAt: new Date().toISOString(),
  };

  const keys = Object.keys(sessions);
  if (keys.length > LOCAL_SESSIONS_MAX_ENTRIES) {
    const sorted = keys.sort((a, b) => {
      const ta = sessions[a]?.updatedAt ?? "";
      const tb = sessions[b]?.updatedAt ?? "";
      return ta < tb ? -1 : ta > tb ? 1 : 0;
    });
    const toRemove = sorted.length - LOCAL_SESSIONS_MAX_ENTRIES;
    for (let i = 0; i < toRemove; i += 1) {
      delete sessions[sorted[i]!];
    }
  }
  writeStoredLocalSessions(sessions);

  if (
    options?.bookmarkCount !== undefined ||
    options?.hasComparison !== undefined
  ) {
    const current = readStoredRecentCaptures();
    const idx = current.findIndex((entry) => entry.fileKey === fileKey);
    if (idx >= 0) {
      const prev = current[idx]!;
      const updated: RecentCaptureEntry = {
        ...prev,
        ...(options.bookmarkCount !== undefined
          ? { bookmarkCount: options.bookmarkCount }
          : {}),
        ...(options.hasComparison !== undefined
          ? { hasComparison: options.hasComparison }
          : {}),
      };
      const next = [
        ...current.slice(0, idx),
        updated,
        ...current.slice(idx + 1),
      ];
      writeStoredRecentCaptures(next);
      useRecentCapturesStore.getState().setEntries(next);
    }
  }
}

export function updateRecentBookmarkCount(
  fileKey: string | null,
  bookmarkCount: number,
): void {
  if (!fileKey) return;
  const current = readStoredRecentCaptures();
  const idx = current.findIndex((entry) => entry.fileKey === fileKey);
  if (idx < 0 || current[idx]!.bookmarkCount === bookmarkCount) return;
  const next = [
    ...current.slice(0, idx),
    { ...current[idx]!, bookmarkCount },
    ...current.slice(idx + 1),
  ];
  writeStoredRecentCaptures(next);
  useRecentCapturesStore.getState().setEntries(next);
}

function enforceRecentCaps(ordered: RecentCaptureEntry[]): {
  kept: RecentCaptureEntry[];
  evictedKeys: string[];
} {
  const kept: RecentCaptureEntry[] = [];
  const evictedKeys: string[] = [];
  let runningBytes = 0;
  let evictRest = false;

  for (const entry of ordered) {
    if (evictRest) {
      evictedKeys.push(entry.fileKey);
      continue;
    }
    const fitsCount = kept.length < RECENT_CAPTURES_MAX_ITEMS;
    const fitsBytes =
      kept.length === 0
        ? entry.byteLength <= RECENT_CAPTURES_MAX_FILE_BYTES
        : runningBytes + entry.byteLength <= RECENT_CAPTURES_MAX_TOTAL_BYTES;
    if (fitsCount && fitsBytes) {
      kept.push(entry);
      runningBytes += entry.byteLength;
    } else {
      evictRest = true;
      evictedKeys.push(entry.fileKey);
    }
  }

  return { kept, evictedKeys };
}

export interface RecordRecentCaptureInput {
  fileKey: string;
  fileName: string;
  capture: ParsedCapture;
  rawBytes: ArrayBuffer | null;
  bookmarkCount: number;
  hasComparison: boolean;
}

/**
 * Records capture bytes in IndexedDB (when within the 15 MiB per-file cap) and
 * updates the MRU recent-captures list with silent LRU eviction at 8 items / 50 MiB.
 * Degrades cleanly to `localStorage`-only session continuity when bytes exceed the
 * cap or IndexedDB fails/rejects quota.
 */
export async function recordRecentCapture(
  input: RecordRecentCaptureInput,
): Promise<boolean> {
  const { fileKey, fileName, capture, rawBytes, bookmarkCount, hasComparison } =
    input;
  if (
    !rawBytes ||
    rawBytes.byteLength === 0 ||
    rawBytes.byteLength > RECENT_CAPTURES_MAX_FILE_BYTES
  ) {
    return false;
  }

  const blobStore = getRecentCapturesBlobStore();
  let stored = await blobStore.put(fileKey, rawBytes);
  if (!stored) {
    // Evict oldest entry once to free IndexedDB headroom and retry.
    const existing = readStoredRecentCaptures();
    if (existing.length > 0) {
      const oldest = existing[existing.length - 1]!;
      await blobStore.delete(oldest.fileKey);
      const trimmed = existing.slice(0, -1);
      writeStoredRecentCaptures(trimmed);
      useRecentCapturesStore.getState().setEntries(trimmed);
      stored = await blobStore.put(fileKey, rawBytes);
    }
  }
  if (!stored) {
    return false;
  }

  const entry: RecentCaptureEntry = {
    fileKey,
    fileName,
    capturedAt: capture.metadata.capturedAt ?? null,
    lastOpenedAt: new Date().toISOString(),
    channelCount: capture.channels.length,
    channelNames: capture.channels.map((ch) => ch.name),
    sampleCount: capture.metadata.samples,
    byteLength: rawBytes.byteLength,
    bookmarkCount,
    hasComparison,
  };

  const current = readStoredRecentCaptures().filter(
    (item) => item.fileKey !== fileKey,
  );
  const { kept, evictedKeys } = enforceRecentCaps([entry, ...current]);
  for (const key of evictedKeys) {
    await blobStore.delete(key);
  }
  writeStoredRecentCaptures(kept);
  useRecentCapturesStore.getState().setEntries(kept);
  return true;
}

export async function removeRecentCapture(fileKey: string): Promise<void> {
  const next = readStoredRecentCaptures().filter(
    (item) => item.fileKey !== fileKey,
  );
  writeStoredRecentCaptures(next);
  useRecentCapturesStore.getState().setEntries(next);

  const sessions = readStoredLocalSessions();
  if (fileKey in sessions) {
    delete sessions[fileKey];
    writeStoredLocalSessions(sessions);
  }

  await getRecentCapturesBlobStore().delete(fileKey);
}

export async function clearAllRecentCaptures(): Promise<void> {
  writeString(RECENT_CAPTURES_STORAGE_KEY, null);
  writeString(LOCAL_SESSIONS_STORAGE_KEY, null);
  useRecentCapturesStore.getState().setEntries([]);
  await getRecentCapturesBlobStore().clear();
}
