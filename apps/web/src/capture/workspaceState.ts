/**
 * Pure domain types, sanitization, and serialization helpers for portable `.oswf`
 * workspace & bundled comparison state and browser-local session continuity
 * (issue #290). Zero Zustand or DOM dependencies.
 */

import {
  DEFAULT_OFFSET,
  DEFAULT_Y_SCALE_PERCENT,
  isChannelKey,
  isRefChannelKey,
  normalizeOffset,
  normalizeYScalePercent,
  type ChannelDisplayConfigs,
  type ChannelKey,
} from "../components/canvas/channelDisplay";
import type { CursorId, HorizontalCursorId } from "../state/cursorStore";
import type {
  CursorBinding,
  FeatureType,
  FrequencyUnit,
  LineStyle,
  TimeUnit,
  VoltageUnit,
} from "../state/cursorDisplayStore";
import type { MeasurementGatingMode } from "../state/measurementsStore";
import type { CaptureMetadata, ParsedCapture } from "../types/capture";

export interface WorkspaceBounds {
  min: number;
  max: number;
}

export interface WorkspaceViewportState {
  x?: WorkspaceBounds;
  /** Unstacked per-channel Y bounds keyed by channel ID (`"A"`, `"Ref-A"`, ...). */
  y?: Record<string, WorkspaceBounds>;
}

export interface WorkspaceChannelTransform {
  yScalePercent?: number;
  offset?: number;
}

export interface WorkspaceSoloState {
  key: string;
  savedActive: string[];
}

export interface WorkspaceCursorsState {
  c1Active: boolean;
  c2Active: boolean;
  selectedCursor: CursorId | null;
  c1SampleIndex: number;
  c2SampleIndex: number;
  y1Active: boolean;
  y2Active: boolean;
  selectedYCursor: HorizontalCursorId | null;
  y1Value: number | null;
  y2Value: number | null;
  boundChannel: string | null;
  deltaLocked: boolean;
  bindings: { C1: CursorBinding; C2: CursorBinding };
  timeUnit: TimeUnit;
  frequencyUnit: FrequencyUnit;
  voltageUnit: VoltageUnit;
  lineStyles: { C1: LineStyle; C2: LineStyle };
  findFeatures: { C1: FeatureType; C2: FeatureType };
}

export interface WorkspaceMeasurementsState {
  open: boolean;
  gatingMode: MeasurementGatingMode;
  showStats: boolean;
}

/**
 * Per-capture portable workspace & analysis state (`manifest.workspace` in
 * `.oswf` v1.2.0 and browser-local continuity snapshots).
 * Device-local preferences (theme, global palette, floating readout card,
 * zoom history, CSV/PNG export options) are intentionally excluded.
 */
export interface CaptureWorkspaceState {
  viewport?: WorkspaceViewportState;
  activeChannels?: string[];
  refActiveChannels?: string[];
  selectedChannel?: string | null;
  solo?: WorkspaceSoloState | null;
  stackMode?: boolean;
  laneWeights?: Record<string, number>;
  channelTransforms?: Record<string, WorkspaceChannelTransform>;
  /** Local continuity only (`.oswf` persists invert in `userEdits.channelInvert`). */
  channelInvert?: Record<string, boolean>;
  cursors?: WorkspaceCursorsState;
  measurements?: WorkspaceMeasurementsState;
}

/** File 2 comparison capture + aligned Time Slip bundled in `.oswf` v1.2.0. */
export interface BundledReferenceCapture {
  capture: ParsedCapture;
  fileName?: string;
  timeSlipSamples: number;
}

const TIME_UNITS: readonly TimeUnit[] = ["auto", "s", "ms", "µs", "ns"];
const FREQUENCY_UNITS: readonly FrequencyUnit[] = ["auto", "Hz", "kHz", "MHz"];
const VOLTAGE_UNITS: readonly VoltageUnit[] = ["auto", "V", "mV", "dBV"];
const LINE_STYLES: readonly LineStyle[] = ["solid", "dashed", "dotted"];
const FEATURE_TYPES: readonly FeatureType[] = [
  "rising",
  "falling",
  "peak",
  "valley",
  "saturation",
];
const CURSOR_BINDINGS: readonly CursorBinding[] = ["all", "A", "B", "C", "D"];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function oneOf<T extends string>(
  allowed: readonly T[],
  value: unknown,
): T | undefined {
  return typeof value === "string" &&
    (allowed as readonly string[]).includes(value)
    ? (value as T)
    : undefined;
}

function sanitizeBounds(raw: unknown): WorkspaceBounds | undefined {
  if (!isPlainObject(raw)) return undefined;
  const { min, max } = raw;
  if (
    typeof min !== "number" ||
    typeof max !== "number" ||
    !Number.isFinite(min) ||
    !Number.isFinite(max) ||
    !(min < max)
  ) {
    return undefined;
  }
  return { min, max };
}

function clampSampleIndex(value: unknown, sampleCount: number): number {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    sampleCount <= 0
  ) {
    return 0;
  }
  return Math.max(0, Math.min(Math.round(value), sampleCount - 1));
}

function sanitizeCursors(
  raw: unknown,
  sampleCount: number,
  validChannels: Set<string>,
): WorkspaceCursorsState | undefined {
  if (!isPlainObject(raw)) return undefined;

  const c1Active = raw.c1Active === true;
  const c2Active = raw.c2Active === true;
  let selectedCursor: CursorId | null =
    raw.selectedCursor === "C1" || raw.selectedCursor === "C2"
      ? raw.selectedCursor
      : null;
  if (selectedCursor === "C1" && !c1Active) {
    selectedCursor = c2Active ? "C2" : null;
  } else if (selectedCursor === "C2" && !c2Active) {
    selectedCursor = c1Active ? "C1" : null;
  }

  const c1SampleIndex = clampSampleIndex(raw.c1SampleIndex, sampleCount);
  const c2SampleIndex = clampSampleIndex(raw.c2SampleIndex, sampleCount);

  const y1Active = raw.y1Active === true;
  const y2Active = raw.y2Active === true;
  let selectedYCursor: HorizontalCursorId | null =
    raw.selectedYCursor === "Y1" || raw.selectedYCursor === "Y2"
      ? raw.selectedYCursor
      : null;
  if (selectedYCursor === "Y1" && !y1Active) {
    selectedYCursor = y2Active ? "Y2" : null;
  } else if (selectedYCursor === "Y2" && !y2Active) {
    selectedYCursor = y1Active ? "Y1" : null;
  }

  const y1Value =
    typeof raw.y1Value === "number" && Number.isFinite(raw.y1Value)
      ? raw.y1Value
      : null;
  const y2Value =
    typeof raw.y2Value === "number" && Number.isFinite(raw.y2Value)
      ? raw.y2Value
      : null;
  const boundChannel =
    typeof raw.boundChannel === "string" && validChannels.has(raw.boundChannel)
      ? raw.boundChannel
      : null;

  const rawBindings = isPlainObject(raw.bindings) ? raw.bindings : {};
  const rawStyles = isPlainObject(raw.lineStyles) ? raw.lineStyles : {};
  const rawFeatures = isPlainObject(raw.findFeatures) ? raw.findFeatures : {};

  return {
    c1Active,
    c2Active,
    selectedCursor,
    c1SampleIndex,
    c2SampleIndex,
    y1Active,
    y2Active,
    selectedYCursor,
    y1Value,
    y2Value,
    boundChannel,
    deltaLocked: raw.deltaLocked === true,
    bindings: {
      C1: oneOf(CURSOR_BINDINGS, rawBindings.C1) ?? "all",
      C2: oneOf(CURSOR_BINDINGS, rawBindings.C2) ?? "all",
    },
    timeUnit: oneOf(TIME_UNITS, raw.timeUnit) ?? "auto",
    frequencyUnit: oneOf(FREQUENCY_UNITS, raw.frequencyUnit) ?? "auto",
    voltageUnit: oneOf(VOLTAGE_UNITS, raw.voltageUnit) ?? "auto",
    lineStyles: {
      C1: oneOf(LINE_STYLES, rawStyles.C1) ?? "solid",
      C2: oneOf(LINE_STYLES, rawStyles.C2) ?? "solid",
    },
    findFeatures: {
      C1: oneOf(FEATURE_TYPES, rawFeatures.C1) ?? "rising",
      C2: oneOf(FEATURE_TYPES, rawFeatures.C2) ?? "rising",
    },
  };
}

export interface SanitizeWorkspaceOptions {
  primaryChannels: readonly string[];
  referenceChannels?: readonly string[];
  sampleCount: number;
  allowChannelInvert?: boolean;
}

/**
 * Validates and sanitizes an untrusted workspace payload against a capture's
 * known channel set and sample count. Unknown properties are ignored for
 * `.oswf` 1.x forward compatibility.
 */
export function sanitizeWorkspaceState(
  raw: unknown,
  options: SanitizeWorkspaceOptions,
): CaptureWorkspaceState | undefined {
  if (!isPlainObject(raw)) return undefined;

  const primarySet = new Set(options.primaryChannels);
  const referenceSet = new Set(options.referenceChannels ?? []);
  const allChannels = new Set([...primarySet, ...referenceSet]);

  const out: CaptureWorkspaceState = {};

  if (isPlainObject(raw.viewport)) {
    const x = sanitizeBounds(raw.viewport.x);
    let y: Record<string, WorkspaceBounds> | undefined;
    if (isPlainObject(raw.viewport.y)) {
      const cleanedY: Record<string, WorkspaceBounds> = {};
      for (const [key, val] of Object.entries(raw.viewport.y)) {
        if (!allChannels.has(key)) continue;
        const b = sanitizeBounds(val);
        if (b) cleanedY[key] = b;
      }
      if (Object.keys(cleanedY).length > 0) {
        y = cleanedY;
      }
    }
    if (x || y) {
      out.viewport = {
        ...(x ? { x } : {}),
        ...(y ? { y } : {}),
      };
    }
  }

  if (Array.isArray(raw.activeChannels)) {
    const deduped: string[] = [];
    for (const item of raw.activeChannels) {
      if (
        typeof item === "string" &&
        primarySet.has(item) &&
        !deduped.includes(item)
      ) {
        deduped.push(item);
      }
    }
    out.activeChannels = deduped;
  }

  if (Array.isArray(raw.refActiveChannels) && referenceSet.size > 0) {
    const deduped: string[] = [];
    for (const item of raw.refActiveChannels) {
      if (
        typeof item === "string" &&
        referenceSet.has(item) &&
        !deduped.includes(item)
      ) {
        deduped.push(item);
      }
    }
    out.refActiveChannels = deduped;
  }

  if (raw.selectedChannel === null) {
    out.selectedChannel = null;
  } else if (
    typeof raw.selectedChannel === "string" &&
    primarySet.has(raw.selectedChannel)
  ) {
    out.selectedChannel = raw.selectedChannel;
  }

  if (raw.solo === null) {
    out.solo = null;
  } else if (isPlainObject(raw.solo)) {
    const key = raw.solo.key;
    const savedActiveRaw = raw.solo.savedActive;
    if (
      typeof key === "string" &&
      allChannels.has(key) &&
      Array.isArray(savedActiveRaw)
    ) {
      const targetSlotSet = referenceSet.has(key) ? referenceSet : primarySet;
      const savedActive = savedActiveRaw.filter(
        (item): item is string =>
          typeof item === "string" && targetSlotSet.has(item),
      );
      out.solo = { key, savedActive };
    }
  }

  if (typeof raw.stackMode === "boolean") {
    out.stackMode = raw.stackMode;
  }

  if (isPlainObject(raw.laneWeights)) {
    const weights: Record<string, number> = {};
    for (const [key, val] of Object.entries(raw.laneWeights)) {
      if (
        allChannels.has(key) &&
        typeof val === "number" &&
        Number.isFinite(val) &&
        val > 0
      ) {
        weights[key] = val;
      }
    }
    if (Object.keys(weights).length > 0) {
      out.laneWeights = weights;
    }
  }

  if (isPlainObject(raw.channelTransforms)) {
    const transforms: Record<string, WorkspaceChannelTransform> = {};
    for (const [key, val] of Object.entries(raw.channelTransforms)) {
      if (!allChannels.has(key) || !isPlainObject(val)) continue;
      const entry: WorkspaceChannelTransform = {};
      if (
        typeof val.yScalePercent === "number" &&
        Number.isFinite(val.yScalePercent)
      ) {
        const normalized = normalizeYScalePercent(val.yScalePercent);
        if (normalized !== DEFAULT_Y_SCALE_PERCENT) {
          entry.yScalePercent = normalized;
        }
      }
      if (typeof val.offset === "number" && Number.isFinite(val.offset)) {
        const normalized = normalizeOffset(val.offset);
        if (normalized !== DEFAULT_OFFSET) {
          entry.offset = normalized;
        }
      }
      if (entry.yScalePercent !== undefined || entry.offset !== undefined) {
        transforms[key] = entry;
      }
    }
    if (Object.keys(transforms).length > 0) {
      out.channelTransforms = transforms;
    }
  }

  if (options.allowChannelInvert && isPlainObject(raw.channelInvert)) {
    const inv: Record<string, boolean> = {};
    for (const [key, val] of Object.entries(raw.channelInvert)) {
      if (allChannels.has(key) && val === true) {
        inv[key] = true;
      }
    }
    if (Object.keys(inv).length > 0) {
      out.channelInvert = inv;
    }
  }

  const cursors = sanitizeCursors(raw.cursors, options.sampleCount, primarySet);
  if (cursors) {
    out.cursors = cursors;
  }

  if (isPlainObject(raw.measurements)) {
    const gatingMode: MeasurementGatingMode =
      raw.measurements.gatingMode === "full" ? "full" : "visible";
    out.measurements = {
      open: raw.measurements.open === true,
      gatingMode,
      showStats: raw.measurements.showStats === true,
    };
  }

  return out;
}

export interface CollectWorkspaceInput {
  xMin: number | null;
  xMax: number | null;
  channelYBounds: Readonly<Record<string, WorkspaceBounds>>;
  activeChannels: readonly string[];
  refActiveChannels?: readonly string[];
  selectedChannel: string | null;
  solo: WorkspaceSoloState | null;
  stackMode: boolean;
  laneWeights: Readonly<Partial<Record<ChannelKey, number>>>;
  displayConfigs: ChannelDisplayConfigs;
  cursors: WorkspaceCursorsState;
  measurements: WorkspaceMeasurementsState;
  includeReference: boolean;
  includeInvert?: boolean;
  includeStackAndWeights?: boolean;
}

/**
 * Collects a clean, portable `CaptureWorkspaceState` from live store snapshots.
 */
export function collectWorkspaceState(
  input: CollectWorkspaceInput,
): CaptureWorkspaceState {
  const {
    xMin,
    xMax,
    channelYBounds,
    activeChannels,
    refActiveChannels,
    selectedChannel,
    solo,
    stackMode,
    laneWeights,
    displayConfigs,
    cursors,
    measurements,
    includeReference,
    includeInvert = false,
    includeStackAndWeights = true,
  } = input;

  const y: Record<string, WorkspaceBounds> = {};
  for (const [key, bounds] of Object.entries(channelYBounds)) {
    if (!includeReference && isChannelKey(key) && isRefChannelKey(key)) {
      continue;
    }
    if (
      Number.isFinite(bounds.min) &&
      Number.isFinite(bounds.max) &&
      bounds.min < bounds.max
    ) {
      y[key] = { min: bounds.min, max: bounds.max };
    }
  }

  const x =
    xMin !== null &&
    xMax !== null &&
    Number.isFinite(xMin) &&
    Number.isFinite(xMax) &&
    xMin < xMax
      ? { min: xMin, max: xMax }
      : undefined;

  const filteredSolo =
    solo &&
    (!includeReference && isChannelKey(solo.key) && isRefChannelKey(solo.key)
      ? null
      : { key: solo.key, savedActive: [...solo.savedActive] });

  const filteredWeights: Record<string, number> = {};
  if (includeStackAndWeights) {
    for (const [key, weight] of Object.entries(laneWeights)) {
      if (!includeReference && isChannelKey(key) && isRefChannelKey(key)) {
        continue;
      }
      if (typeof weight === "number" && Number.isFinite(weight) && weight > 0) {
        filteredWeights[key] = weight;
      }
    }
  }

  const channelTransforms: Record<string, WorkspaceChannelTransform> = {};
  const channelInvert: Record<string, boolean> = {};
  for (const [key, cfg] of Object.entries(displayConfigs)) {
    if (!cfg) continue;
    if (!includeReference && isChannelKey(key) && isRefChannelKey(key)) {
      continue;
    }
    const transform: WorkspaceChannelTransform = {};
    if (
      cfg.yScalePercent !== undefined &&
      cfg.yScalePercent !== DEFAULT_Y_SCALE_PERCENT
    ) {
      transform.yScalePercent = cfg.yScalePercent;
    }
    if (cfg.offset !== undefined && cfg.offset !== DEFAULT_OFFSET) {
      transform.offset = cfg.offset;
    }
    if (
      transform.yScalePercent !== undefined ||
      transform.offset !== undefined
    ) {
      channelTransforms[key] = transform;
    }
    if (includeInvert && cfg.inverted === true) {
      channelInvert[key] = true;
    }
  }

  return {
    ...(x || Object.keys(y).length > 0
      ? {
          viewport: {
            ...(x ? { x } : {}),
            ...(Object.keys(y).length > 0 ? { y } : {}),
          },
        }
      : {}),
    activeChannels: [...activeChannels],
    ...(includeReference && refActiveChannels
      ? { refActiveChannels: [...refActiveChannels] }
      : {}),
    selectedChannel,
    solo: filteredSolo,
    ...(includeStackAndWeights ? { stackMode } : {}),
    ...(includeStackAndWeights && Object.keys(filteredWeights).length > 0
      ? { laneWeights: filteredWeights }
      : {}),
    ...(Object.keys(channelTransforms).length > 0 ? { channelTransforms } : {}),
    ...(includeInvert && Object.keys(channelInvert).length > 0
      ? { channelInvert }
      : {}),
    cursors: {
      ...cursors,
      bindings: { ...cursors.bindings },
      lineStyles: { ...cursors.lineStyles },
      findFeatures: { ...cursors.findFeatures },
    },
    measurements: { ...measurements },
  };
}

/**
 * Strips portable/session fields when opening a capture as a File 2 Reference
 * slot (dropping a comparison-bundled `.oswf` into Compare mode must never apply
 * nested workspace, annotations, or nested reference captures).
 */
export function stripCaptureForReferenceSlot(
  capture: ParsedCapture,
): ParsedCapture {
  if (
    capture.workspace === undefined &&
    capture.bundledReference === undefined &&
    capture.annotations === undefined
  ) {
    return capture;
  }
  const metadata: CaptureMetadata = {
    ...capture.metadata,
  };
  return {
    timestamps: capture.timestamps,
    channels: capture.channels,
    derivedChannels: capture.derivedChannels,
    warnings: capture.warnings,
    metadata,
    ...(capture.userEdits ? { userEdits: capture.userEdits } : {}),
  };
}
