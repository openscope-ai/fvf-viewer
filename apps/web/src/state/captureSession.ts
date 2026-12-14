/**
 * CaptureSession coordinator (issue #357, extended in #290): single owner of
 * all multi-store capture lifecycle transitions, atomic `.oswf` workspace &
 * comparison restore, browser-local recent-captures continuity, and unified
 * Primary/Reference visibility & solo coordination.
 */

import {
  getChannelCatalog,
  isReferenceChannelId,
  makeChannelId,
} from "../capture/channelCatalog";
import { resolveCaptureIdentityTimestamp } from "../capture/fvfNormalizer";
import {
  collectWorkspaceState,
  stripCaptureForReferenceSlot,
  type CaptureWorkspaceState,
} from "../capture/workspaceState";
import {
  isChannelKey,
  isRefChannelKey,
  type ChannelDisplayConfigs,
  type ChannelKey,
} from "../components/canvas/channelDisplay";
import { useBadgePopoverStore } from "../components/toolbar/badgeConfig/anchoredPopover";
import type { ParsedCapture } from "../types/capture";
import { useCaptureStore } from "./captureStore";
import { useChannelDisplayStore } from "./channelDisplayStore";
import { useChannelNamesStore } from "./channelNamesStore";
import { captureFileKey } from "./storage";
import { useCursorStore } from "./cursorStore";
import { useCursorDisplayStore } from "./cursorDisplayStore";
import { useLaneLayoutStore } from "./laneLayoutStore";
import {
  loadLocalSession,
  recordRecentCapture,
  removeRecentCapture,
  saveLocalSession,
  updateRecentBookmarkCount,
  useRecentCapturesStore,
} from "./localSessionStore";
import {
  RECENT_CAPTURES_MAX_FILE_BYTES,
  getRecentCapturesBlobStore,
} from "./recentCapturesDb";
import { resampleReferenceCapture, useReferenceStore } from "./referenceStore";
import { useViewportStore, type ChannelTag } from "./viewportStore";
import { useZoomHistoryStore } from "./zoomHistoryStore";
import { useOswfExportStore } from "./oswfExportStore";
import { useBookmarksStore } from "./bookmarksStore";
import { useMeasurementsStore } from "./measurementsStore";

export type IngestSource = "file" | "recent" | "sample";

export interface IngestPrimaryOptions {
  source?: IngestSource;
}

const LOCAL_SESSION_SAVE_DEBOUNCE_MS = 200;
let activeSessionSource: IngestSource = "file";
let sessionActiveFileKey: string | null = null;
let sessionActiveFromOswf = false;
let localSaveTimer: ReturnType<typeof setTimeout> | null = null;
let isRestoringSession = false;

function cancelLocalSaveTimer(): void {
  if (localSaveTimer !== null) {
    clearTimeout(localSaveTimer);
    localSaveTimer = null;
  }
}

/** Collects a `CaptureWorkspaceState` snapshot from the current live stores. */
export function collectCurrentWorkspaceState(options?: {
  includeReference?: boolean;
  includeInvert?: boolean;
  includeStackAndWeights?: boolean;
}): CaptureWorkspaceState {
  const viewport = useViewportStore.getState();
  const display = useChannelDisplayStore.getState();
  const laneLayout = useLaneLayoutStore.getState();
  const cursor = useCursorStore.getState();
  const cursorDisplay = useCursorDisplayStore.getState();
  const measurements = useMeasurementsStore.getState();
  const reference = useReferenceStore.getState();
  const includeReference =
    options?.includeReference ?? reference.capture !== null;
  const pending = viewport.pendingInitialViewport;
  const xMin = viewport.xMin ?? pending?.x?.min ?? null;
  const xMax = viewport.xMax ?? pending?.x?.max ?? null;
  const channelYBounds =
    Object.keys(viewport.channelYBounds).length > 0
      ? viewport.channelYBounds
      : (pending?.y ?? {});

  return collectWorkspaceState({
    xMin,
    xMax,
    channelYBounds,
    activeChannels: viewport.activeChannels,
    refActiveChannels: includeReference
      ? reference.refActiveChannels
      : undefined,
    selectedChannel: viewport.selectedChannel,
    solo: display.solo,
    stackMode: display.stackMode,
    laneWeights: laneLayout.weights,
    displayConfigs: display.keyConfigs,
    cursors: {
      c1Active: cursor.c1Active,
      c2Active: cursor.c2Active,
      selectedCursor: cursor.selectedCursor,
      c1SampleIndex: cursor.c1SampleIndex,
      c2SampleIndex: cursor.c2SampleIndex,
      y1Active: cursor.y1Active,
      y2Active: cursor.y2Active,
      selectedYCursor: cursor.selectedYCursor,
      y1Value: cursor.y1Value,
      y2Value: cursor.y2Value,
      boundChannel: cursor.boundChannel,
      deltaLocked: cursorDisplay.deltaLocked,
      bindings: cursorDisplay.bindings,
      timeUnit: cursorDisplay.timeUnit,
      frequencyUnit: cursorDisplay.frequencyUnit,
      voltageUnit: cursorDisplay.voltageUnit,
      lineStyles: cursorDisplay.lineStyles,
      findFeatures: cursorDisplay.findFeatures,
    },
    measurements: {
      open: measurements.isOpen,
      gatingMode: measurements.gatingMode,
      showStats: measurements.showStats,
    },
    includeReference,
    includeInvert: options?.includeInvert ?? false,
    includeStackAndWeights: options?.includeStackAndWeights ?? true,
  });
}

/** Persists the active non-sample capture's local session snapshot immediately. */
export function flushLocalSession(): void {
  cancelLocalSaveTimer();
  const captureState = useCaptureStore.getState();
  if (
    !sessionActiveFileKey ||
    activeSessionSource === "sample" ||
    captureState.parseState !== "success" ||
    !captureState.capture
  ) {
    return;
  }
  const hasLiveComparison = useReferenceStore.getState().capture !== null;
  const hasBundledComparison =
    captureState.capture.bundledReference !== undefined;
  const bookmarkCount = useBookmarksStore.getState().bookmarks.length;
  const snapshot = collectCurrentWorkspaceState({
    includeReference: hasLiveComparison,
    includeInvert: true,
    includeStackAndWeights: sessionActiveFromOswf,
  });
  saveLocalSession(sessionActiveFileKey, snapshot, {
    bookmarkCount,
    hasComparison: hasBundledComparison,
  });
}

function scheduleLocalSessionSave(): void {
  if (
    isRestoringSession ||
    !sessionActiveFileKey ||
    activeSessionSource === "sample" ||
    useCaptureStore.getState().parseState !== "success" ||
    !useCaptureStore.getState().capture
  ) {
    return;
  }
  cancelLocalSaveTimer();
  localSaveTimer = setTimeout(() => {
    localSaveTimer = null;
    flushLocalSession();
  }, LOCAL_SESSION_SAVE_DEBOUNCE_MS);
}

if (
  typeof window !== "undefined" &&
  typeof window.addEventListener === "function"
) {
  window.addEventListener("pagehide", flushLocalSession);
}

// Debounced browser-local continuity auto-save across session-scoped stores.
useViewportStore.subscribe((state, prev) => {
  if (
    state.xMin !== prev.xMin ||
    state.xMax !== prev.xMax ||
    state.yMin !== prev.yMin ||
    state.yMax !== prev.yMax ||
    state.channelYBounds !== prev.channelYBounds ||
    state.activeChannels !== prev.activeChannels ||
    state.selectedChannel !== prev.selectedChannel
  ) {
    scheduleLocalSessionSave();
  }
});

useChannelDisplayStore.subscribe((state, prev) => {
  if (
    state.keyConfigs !== prev.keyConfigs ||
    state.solo !== prev.solo ||
    state.stackMode !== prev.stackMode
  ) {
    scheduleLocalSessionSave();
  }
});

useLaneLayoutStore.subscribe((state, prev) => {
  if (state.weights !== prev.weights) {
    scheduleLocalSessionSave();
  }
});

useCursorStore.subscribe(() => {
  scheduleLocalSessionSave();
});

useCursorDisplayStore.subscribe(() => {
  scheduleLocalSessionSave();
});

useReferenceStore.subscribe((state, prev) => {
  if (
    state.capture !== prev.capture ||
    state.refActiveChannels !== prev.refActiveChannels
  ) {
    scheduleLocalSessionSave();
  }
});

// Mutual exclusion between docked bottom panels (#289 AC3).
useBookmarksStore.subscribe((state, prevState) => {
  if (
    state.isOpen &&
    !prevState.isOpen &&
    useMeasurementsStore.getState().isOpen
  ) {
    useMeasurementsStore.getState().setOpen(false);
  }
  if (
    !isRestoringSession &&
    sessionActiveFileKey &&
    activeSessionSource !== "sample" &&
    state.bookmarks !== prevState.bookmarks
  ) {
    updateRecentBookmarkCount(sessionActiveFileKey, state.bookmarks.length);
  }
});

useMeasurementsStore.subscribe((state, prevState) => {
  if (
    state.isOpen &&
    !prevState.isOpen &&
    useBookmarksStore.getState().isOpen
  ) {
    useBookmarksStore.getState().setOpen(false);
  }
  if (
    state.isOpen !== prevState.isOpen ||
    state.gatingMode !== prevState.gatingMode ||
    state.showStats !== prevState.showStats
  ) {
    scheduleLocalSessionSave();
  }
});

export function setBookmarksPanelOpen(open: boolean): void {
  if (open) {
    useMeasurementsStore.getState().setOpen(false);
  }
  useBookmarksStore.getState().setOpen(open);
}

export function toggleBookmarksPanel(): void {
  const next = !useBookmarksStore.getState().isOpen;
  setBookmarksPanelOpen(next);
}

export function setMeasurementsPanelOpen(open: boolean): void {
  if (open) {
    useBookmarksStore.getState().setOpen(false);
  }
  useMeasurementsStore.getState().setOpen(open);
}

export function toggleMeasurementsPanel(): void {
  const next = !useMeasurementsStore.getState().isOpen;
  setMeasurementsPanelOpen(next);
}

export interface ResetViewOptions {
  channelsOverride?: ChannelTag[];
}

function closeReferencePopoverIfOpen(): void {
  const openKey = useBadgePopoverStore.getState().openKey;
  const openChannelId = openKey?.startsWith("channel:")
    ? openKey.slice("channel:".length)
    : null;
  if (openChannelId && isReferenceChannelId(openChannelId)) {
    useBadgePopoverStore.getState().setOpen(null);
  }
}

function dropReferenceLaneWeights(): void {
  const refKeys = Object.keys(useLaneLayoutStore.getState().weights).filter(
    (key) => isReferenceChannelId(key),
  );
  if (refKeys.length > 0) {
    useLaneLayoutStore.getState().dropKeys(refKeys as ChannelKey[]);
  }
}

/**
 * Clears active Solo state and restores the saved visibility set to the
 * appropriate store (primary channels in `viewportStore`, reference channels
 * in `referenceStore`).
 */
export function clearSolo(): void {
  const solo = useChannelDisplayStore.getState().solo;
  if (!solo) return;
  if (isRefChannelKey(solo.key)) {
    useReferenceStore.getState().setRefActiveChannels(solo.savedActive);
  } else {
    useViewportStore.getState().setActiveChannels(solo.savedActive);
  }
  useChannelDisplayStore.getState().setSolo(null);
}

/**
 * Unified Solo toggle for both Primary (`A`–`D`) and Reference (`Ref-A`–`Ref-D`)
 * channels: first click saves the slot's current visibility set and isolates
 * `key`; second click on the same key restores the saved set.
 */
export function toggleSolo(key: ChannelKey): void {
  const solo = useChannelDisplayStore.getState().solo;
  const ref = isRefChannelKey(key);
  if (solo?.key === key) {
    if (ref) {
      useReferenceStore.getState().setRefActiveChannels(solo.savedActive);
    } else {
      useViewportStore.getState().setActiveChannels(solo.savedActive);
    }
    useChannelDisplayStore.getState().setSolo(null);
    return;
  }
  const savedActive = ref
    ? [...useReferenceStore.getState().refActiveChannels]
    : [...useViewportStore.getState().activeChannels];
  if (ref) {
    useReferenceStore.getState().setRefActiveChannels([key]);
  } else {
    useViewportStore.getState().setActiveChannels([key]);
  }
  useChannelDisplayStore.getState().setSolo({ key, savedActive });
}

/**
 * Drops File 2 comparison capture and tears down all compare-specific state
 * (popover, reference store, ref file key, ref display transforms/solo, and
 * reference lane weights) while preserving primary view state.
 */
export function clearReference(): void {
  closeReferencePopoverIfOpen();
  useReferenceStore.getState().clear();
  useChannelNamesStore.getState().setRefFileKey(null);
  useChannelDisplayStore.getState().clearRefTransforms();
  dropReferenceLaneWeights();
}

function clearPrimarySessionState(): void {
  sessionActiveFileKey = null;
  sessionActiveFromOswf = false;
  cancelLocalSaveTimer();
  clearReference();
  clearSolo();
  useChannelNamesStore.getState().setFileKey(null);
  useLaneLayoutStore.getState().setFileKey(null);
  useChannelDisplayStore.getState().setFileKey(null);
  useBookmarksStore.getState().setFileKey(null);
  useZoomHistoryStore.getState().reset();
  useOswfExportStore.getState().reset();
}

/**
 * Allocates a new primary ingestion ticket and immediately clears prior
 * capture-scoped state (after flushing the active capture's local continuity
 * snapshot) so a failed read or parse never leaves stale state behind.
 */
export function beginPrimaryIngestion(fileName?: string): number {
  flushLocalSession();
  const ticket = useCaptureStore.getState().allocateTicket(fileName);
  clearPrimarySessionState();
  return ticket;
}

function applyReferenceUserEdits(
  refCapture: ParsedCapture,
  refFileName: string | null,
): void {
  const namesStore = useChannelNamesStore.getState();
  namesStore.setRefFileKey(
    captureFileKey(
      refFileName,
      resolveCaptureIdentityTimestamp(refCapture.metadata),
    ),
  );
  if (refCapture.userEdits?.channelNames) {
    for (const [id, custom] of Object.entries(
      refCapture.userEdits.channelNames,
    )) {
      const trimmed = custom.trim();
      if (trimmed) {
        namesStore.setName(makeChannelId("reference", id), trimmed);
      }
    }
  }
}

function syncPrimaryCaptureStoresAtomic(params: {
  ticket: number;
  capture: ParsedCapture;
  fileName: string | null;
  source: IngestSource;
  resampledRefLanes: Float32Array[] | null;
}): boolean {
  const { ticket, capture, fileName, source, resampledRefLanes } = params;
  const fileKey = captureFileKey(
    fileName,
    resolveCaptureIdentityTimestamp(capture.metadata),
  );
  const isOswf = capture.userEdits !== undefined;
  const hasOswfWorkspace = capture.workspace !== undefined;
  const refCaptureRaw = capture.bundledReference?.capture ?? null;
  const localSaved =
    source === "sample"
      ? null
      : loadLocalSession(fileKey, capture, refCaptureRaw);

  let workspace: CaptureWorkspaceState | null = null;
  let fromOswfWorkspace = false;
  let isDataOnlyOswf = false;

  if (source === "recent") {
    workspace = localSaved ?? capture.workspace ?? null;
    fromOswfWorkspace = !localSaved && hasOswfWorkspace;
  } else if (source === "file") {
    if (hasOswfWorkspace) {
      workspace = capture.workspace!;
      fromOswfWorkspace = true;
    } else if (isOswf) {
      workspace = null;
      isDataOnlyOswf = true;
    } else {
      workspace = localSaved;
    }
  }

  isRestoringSession = true;
  try {
    useZoomHistoryStore.getState().reset();
    useOswfExportStore.getState().reset();

    // 1. Reference capture (bundled File 2 + exact aligned Δt, or cleared)
    closeReferencePopoverIfOpen();
    const refChannelIds: string[] = refCaptureRaw
      ? refCaptureRaw.channels.map((ch) => makeChannelId("reference", ch.name))
      : [];
    if (capture.bundledReference && refCaptureRaw && resampledRefLanes) {
      const cleanRef = stripCaptureForReferenceSlot(refCaptureRaw);
      const refName =
        capture.bundledReference.fileName ??
        cleanRef.metadata.provenance?.originalFileName ??
        "reference.oswf";
      const refActive = workspace?.refActiveChannels
        ? workspace.refActiveChannels.filter((id) => refChannelIds.includes(id))
        : refChannelIds;
      useReferenceStore
        .getState()
        .commitBundledReference(
          cleanRef,
          refName,
          resampledRefLanes,
          refActive,
          capture.bundledReference.timeSlipSamples,
        );
      applyReferenceUserEdits(cleanRef, refName);
    } else {
      useReferenceStore.getState().clear();
      useChannelNamesStore.getState().setRefFileKey(null);
    }

    // 2. Primary channel names + reversible .oswf custom names
    const namesStore = useChannelNamesStore.getState();
    namesStore.setFileKey(fileKey);
    if (capture.userEdits?.channelNames) {
      for (const [id, custom] of Object.entries(
        capture.userEdits.channelNames,
      )) {
        const trimmed = custom.trim();
        if (trimmed) {
          namesStore.setName(id, trimmed);
        }
      }
    }

    // 3. Bookmarks / annotations (#289)
    if (capture.annotations !== undefined) {
      useBookmarksStore
        .getState()
        .replaceFromOswf(fileKey, capture.annotations);
    } else {
      useBookmarksStore.getState().setFileKey(fileKey);
    }

    // 4. Display transforms, Stack/Overlay, Solo, and Lane Weights
    const displayStore = useChannelDisplayStore.getState();
    if (workspace?.stackMode !== undefined) {
      // keep workspace stackMode; otherwise read per-file storage
    } else {
      displayStore.setFileKey(fileKey);
    }
    const resolvedStackMode =
      workspace?.stackMode !== undefined
        ? workspace.stackMode
        : useChannelDisplayStore.getState().stackMode;

    const nextKeyConfigs: ChannelDisplayConfigs = {};
    if (workspace?.channelTransforms) {
      for (const [key, tr] of Object.entries(workspace.channelTransforms)) {
        if (!isChannelKey(key)) continue;
        nextKeyConfigs[key] = {
          ...(tr.yScalePercent !== undefined
            ? { yScalePercent: tr.yScalePercent }
            : {}),
          ...(tr.offset !== undefined ? { offset: tr.offset } : {}),
        };
      }
    }

    if (isOswf) {
      const primInvert = capture.userEdits?.channelInvert ?? {};
      for (const ch of capture.channels) {
        if (
          isChannelKey(ch.name) &&
          !isRefChannelKey(ch.name) &&
          primInvert[ch.name] === true
        ) {
          nextKeyConfigs[ch.name] = {
            ...(nextKeyConfigs[ch.name] ?? {}),
            inverted: true,
          };
        }
      }
      const refInvert = refCaptureRaw?.userEdits?.channelInvert ?? {};
      for (const [id, inv] of Object.entries(refInvert)) {
        const refKey: string = makeChannelId("reference", id);
        if (isChannelKey(refKey) && isRefChannelKey(refKey) && inv === true) {
          nextKeyConfigs[refKey] = {
            ...(nextKeyConfigs[refKey] ?? {}),
            inverted: true,
          };
        }
      }
    } else if (workspace?.channelInvert) {
      for (const [key, inv] of Object.entries(workspace.channelInvert)) {
        if (isChannelKey(key) && inv === true) {
          nextKeyConfigs[key] = {
            ...(nextKeyConfigs[key] ?? {}),
            inverted: true,
          };
        }
      }
    }

    const validPrimaryNames = capture.channels.map((c) => c.name);
    const validAllNames = new Set([...validPrimaryNames, ...refChannelIds]);
    const restoredSolo =
      workspace?.solo &&
      isChannelKey(workspace.solo.key) &&
      validAllNames.has(workspace.solo.key)
        ? {
            key: workspace.solo.key,
            savedActive: workspace.solo.savedActive.filter((n) =>
              validAllNames.has(n),
            ),
          }
        : null;

    displayStore.applyWorkspaceDisplay({
      fileKey,
      stackMode: resolvedStackMode,
      keyConfigs: nextKeyConfigs,
      solo: restoredSolo,
      persistToStorage: !fromOswfWorkspace && !isDataOnlyOswf,
    });

    const laneStore = useLaneLayoutStore.getState();
    if (workspace?.laneWeights !== undefined) {
      laneStore.applyWorkspaceWeights(
        fileKey,
        workspace.laneWeights,
        !fromOswfWorkspace,
      );
    } else if (isDataOnlyOswf) {
      laneStore.applyWorkspaceWeights(fileKey, {}, false);
    } else {
      laneStore.setFileKey(fileKey);
    }

    // 5. Viewport visibility, selection, and pending bounds
    const viewportStore = useViewportStore.getState();
    viewportStore.resetBounds();
    if (workspace?.activeChannels !== undefined) {
      viewportStore.setActiveChannels(workspace.activeChannels);
    } else if (isDataOnlyOswf) {
      viewportStore.setActiveChannels(validPrimaryNames);
    } else if (validPrimaryNames.length > 0) {
      const currentActive = viewportStore.activeChannels;
      const hasAnyOverlap = validPrimaryNames.some((name) =>
        currentActive.includes(name),
      );
      const hasCustomNonPaletteChannel = validPrimaryNames.some(
        (name) => !isChannelKey(name) && !currentActive.includes(name),
      );
      if (!hasAnyOverlap || hasCustomNonPaletteChannel) {
        viewportStore.setActiveChannels(validPrimaryNames);
      }
    }

    if (workspace?.selectedChannel !== undefined) {
      viewportStore.setSelectedChannel(workspace.selectedChannel);
    } else {
      const curSelected = useViewportStore.getState().selectedChannel;
      const isValid =
        !isDataOnlyOswf &&
        curSelected != null &&
        validPrimaryNames.includes(curSelected);
      if (!isValid && validPrimaryNames.length > 0) {
        viewportStore.setSelectedChannel(validPrimaryNames[0]!);
      }
    }

    if (workspace?.viewport) {
      viewportStore.setPendingInitialViewport(workspace.viewport);
    }

    // 6. Cursors + cursor display settings (AC4: in-memory when from .oswf)
    const cursorDisplayStore = useCursorDisplayStore.getState();
    const cursorStore = useCursorStore.getState();
    if (workspace?.cursors) {
      cursorDisplayStore.applyWorkspaceSettings({
        timeUnit: workspace.cursors.timeUnit,
        frequencyUnit: workspace.cursors.frequencyUnit,
        voltageUnit: workspace.cursors.voltageUnit,
        lineStyles: workspace.cursors.lineStyles,
        bindings: workspace.cursors.bindings,
        deltaLocked: workspace.cursors.deltaLocked,
        findFeatures: workspace.cursors.findFeatures,
      });
      cursorStore.applyWorkspaceCursors(
        workspace.cursors,
        capture.timestamps.length,
        validPrimaryNames,
      );
    } else {
      cursorDisplayStore.rehydrateFromStorage();
      cursorStore.initForCapture(capture.timestamps.length);
    }

    // 7. Measurements panel configuration
    const measurementsStore = useMeasurementsStore.getState();
    if (workspace?.measurements) {
      measurementsStore.applyWorkspaceConfig(workspace.measurements, {
        persistOpen: !fromOswfWorkspace,
      });
    } else {
      measurementsStore.rehydrateDefaultsFromStorage();
    }

    // 8. Finally commit primary capture so React mounts once with full state
    const committed = useCaptureStore
      .getState()
      .commitParsedCapture(ticket, capture);
    if (!committed) {
      return false;
    }

    activeSessionSource = source;
    sessionActiveFileKey = source === "sample" ? null : fileKey;
    sessionActiveFromOswf = isOswf;
    return true;
  } finally {
    isRestoringSession = false;
  }
}

/**
 * Parses a primary capture buffer through the worker and atomically coordinates
 * all dependent stores (dropping any active comparison unless bundled, restoring
 * `.oswf` workspace or local continuity, initializing/restoring cursors, and
 * recording local recent-captures history for non-sample files).
 */
export async function ingestPrimary(
  buffer: ArrayBuffer,
  fileName?: string,
  ticket?: number,
  options?: IngestPrimaryOptions,
): Promise<void> {
  const source: IngestSource = options?.source ?? "file";
  const effectiveTicket =
    ticket === undefined ? beginPrimaryIngestion(fileName) : ticket;
  if (effectiveTicket !== useCaptureStore.getState().currentTicket()) {
    return;
  }

  // Copy raw bytes BEFORE transferring `buffer` into the worker (detaches `buffer`).
  const rawBytesForCache =
    source !== "sample" &&
    fileName &&
    buffer.byteLength > 0 &&
    buffer.byteLength <= RECENT_CAPTURES_MAX_FILE_BYTES
      ? buffer.slice(0)
      : null;

  let capture: ParsedCapture | null;
  const captureStore = useCaptureStore.getState();
  captureStore.deferCommitForTicket(effectiveTicket);
  try {
    await captureStore.parseBuffer(buffer, fileName, effectiveTicket);
    capture =
      captureStore.consumeDeferredCapture(effectiveTicket) ??
      useCaptureStore.getState().capture;
  } finally {
    captureStore.clearDeferCommitForTicket(effectiveTicket);
  }
  const latestState = useCaptureStore.getState();
  if (
    effectiveTicket !== latestState.currentTicket() ||
    latestState.parseState === "error" ||
    !capture
  ) {
    return;
  }

  let resampledRefLanes: Float32Array[] | null = null;
  if (capture.bundledReference) {
    try {
      resampledRefLanes = await resampleReferenceCapture(
        capture,
        capture.bundledReference.capture,
      );
    } catch (error) {
      useCaptureStore
        .getState()
        .failIngestion(effectiveTicket, error, fileName);
      return;
    }
    if (effectiveTicket !== useCaptureStore.getState().currentTicket()) {
      return;
    }
  }

  const resolvedFileName =
    useCaptureStore.getState().fileName ?? fileName ?? null;
  const committed = syncPrimaryCaptureStoresAtomic({
    ticket: effectiveTicket,
    capture,
    fileName: resolvedFileName,
    source,
    resampledRefLanes,
  });

  if (
    committed &&
    source !== "sample" &&
    sessionActiveFileKey &&
    resolvedFileName
  ) {
    const bookmarkCount = useBookmarksStore.getState().bookmarks.length;
    const hasLiveComparison = useReferenceStore.getState().capture !== null;
    const hasBundledComparison = capture.bundledReference !== undefined;
    if (capture.workspace !== undefined) {
      const snapshot = collectCurrentWorkspaceState({
        includeReference: hasLiveComparison,
        includeInvert: true,
        includeStackAndWeights: sessionActiveFromOswf,
      });
      saveLocalSession(sessionActiveFileKey, snapshot, {
        bookmarkCount,
        hasComparison: hasBundledComparison,
      });
    }
    try {
      await recordRecentCapture({
        fileKey: sessionActiveFileKey,
        fileName: resolvedFileName,
        capture,
        rawBytes: rawBytesForCache,
        bookmarkCount,
        hasComparison: hasBundledComparison,
      });
    } catch {
      // Recent capture caching is best-effort and must never fail ingestion.
    }
  }
}

/**
 * Reopens a browser-cached recent capture by `fileKey` from IndexedDB +
 * `localStorage` continuity. Removes stale metadata cleanly if the browser
 * evicted the cached bytes externally.
 */
export async function reopenRecentCapture(fileKey: string): Promise<boolean> {
  const entry = useRecentCapturesStore
    .getState()
    .entries.find((item) => item.fileKey === fileKey);
  if (!entry) return false;

  const bytes = await getRecentCapturesBlobStore().get(fileKey);
  if (!bytes || bytes.byteLength === 0) {
    await removeRecentCapture(fileKey);
    return false;
  }

  const ticket = beginPrimaryIngestion(entry.fileName);
  await ingestPrimary(bytes, entry.fileName, ticket, { source: "recent" });
  return (
    useCaptureStore.getState().currentTicket() === ticket &&
    useCaptureStore.getState().parseState === "success"
  );
}

/**
 * Parses and resamples a File 2 reference capture onto the active primary
 * capture's time grid. Dropping a comparison-bundled `.oswf` into the Reference
 * slot ingests only its primary capture without applying nested workspace state.
 */
export async function ingestReference(
  buffer: ArrayBuffer,
  fileName: string,
): Promise<void> {
  await useReferenceStore.getState().parseReferenceBuffer(buffer, fileName);
  const state = useReferenceStore.getState();
  if (state.parseState !== "success" || !state.capture) {
    return;
  }
  const cleanRef = stripCaptureForReferenceSlot(state.capture);
  if (cleanRef !== state.capture) {
    useReferenceStore.setState({ capture: cleanRef });
  }
  useChannelDisplayStore.getState().clearRefTransforms();
  applyReferenceUserEdits(cleanRef, state.fileName);
  if (cleanRef.userEdits?.channelInvert) {
    const displayStore = useChannelDisplayStore.getState();
    for (const [id, inv] of Object.entries(cleanRef.userEdits.channelInvert)) {
      const refKey = makeChannelId("reference", id);
      if (isChannelKey(refKey) && isRefChannelKey(refKey) && inv) {
        displayStore.setInverted(refKey, true);
      }
    }
  }
}

/**
 * Reset View: resets all display transforms, clears solo, restores visibility
 * for all primary (and active reference) channels, zeros comparison time slip,
 * equalizes lane proportions in Stack mode, resets mirrored viewport bounds,
 * and requests a fresh canvas fit.
 */
export function resetView(options?: ResetViewOptions): void {
  useChannelDisplayStore.getState().resetTransforms();
  clearSolo();

  const currentCatalog = getChannelCatalog();
  const allChannels =
    options?.channelsOverride ?? currentCatalog.primary.map((ch) => ch.id);
  if (allChannels.length > 0) {
    useViewportStore.getState().setActiveChannels(allChannels);
  }

  const refStore = useReferenceStore.getState();
  if (refStore.capture) {
    refStore.setTimeSlip(0);
    refStore.setRefActiveChannels(currentCatalog.reference.map((ch) => ch.id));
  }

  if (useChannelDisplayStore.getState().stackMode) {
    useLaneLayoutStore.getState().equalize();
  }

  const viewport = useViewportStore.getState();
  viewport.resetBounds();
  viewport.requestFit();
  flushLocalSession();
}

/**
 * Discards the loaded capture and returns to the landing page after flushing
 * any active local session continuity snapshot, resetting transient in-memory
 * stores cleanly.
 */
export function returnToLanding(): void {
  flushLocalSession();
  sessionActiveFileKey = null;
  sessionActiveFromOswf = false;
  activeSessionSource = "file";
  cancelLocalSaveTimer();

  useViewportStore.getState().reset();
  useCursorStore.getState().reset();
  useCursorDisplayStore.getState().rehydrateFromStorage();
  useMeasurementsStore.getState().rehydrateDefaultsFromStorage();
  useZoomHistoryStore.getState().reset();
  useOswfExportStore.getState().reset();
  clearSolo();
  clearReference();
  useChannelNamesStore.getState().setFileKey(null);
  useLaneLayoutStore.getState().setFileKey(null);
  useChannelDisplayStore.getState().setFileKey(null);
  useBookmarksStore.getState().setFileKey(null);
  useBookmarksStore.getState().setOpen(false);
  useCaptureStore.getState().reset();
}

/**
 * Full capture-session reset for test isolation and complete teardown:
 * restores every capture-session store to its initial state.
 */
export function resetSession(): void {
  sessionActiveFileKey = null;
  sessionActiveFromOswf = false;
  activeSessionSource = "file";
  cancelLocalSaveTimer();
  useCaptureStore.getState().reset();
  useReferenceStore.getState().clear();
  useViewportStore.getState().reset();
  useCursorStore.getState().reset();
  useZoomHistoryStore.getState().reset();
  useOswfExportStore.getState().reset();
  useChannelDisplayStore.getState().reset();
  useChannelNamesStore.getState().setFileKey(null);
  useChannelNamesStore.getState().setRefFileKey(null);
  useLaneLayoutStore.getState().setFileKey(null);
  useBookmarksStore.getState().reset();
  useMeasurementsStore.getState().reset();
  useBadgePopoverStore.getState().setOpen(null);
  useRecentCapturesStore.getState().refresh();
}

export const CaptureSession = {
  beginPrimaryIngestion,
  ingestPrimary,
  reopenRecentCapture,
  ingestReference,
  clearReference,
  resetView,
  returnToLanding,
  resetSession,
  toggleSolo,
  clearSolo,
  flushLocalSession,
  collectCurrentWorkspaceState,
} as const;
