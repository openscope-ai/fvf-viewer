/**
 * TypeScript contracts for parsed captures crossing the worker boundary
 * (architecture.md 3.2) and vendor-neutral capture normalization / `.oswf` v1
 * interchange (issue #378).
 *
 * The `.fvf` parser error/warning code unions mirror the Rust taxonomy in
 * `crates/fvf-wasm/src/error.rs`; the wasm32 conformance suite asserts
 * exact agreement through `crates/fvf-wasm/tests/fixtures/error-taxonomy.json`.
 */

import type {
  BundledReferenceCapture,
  CaptureWorkspaceState,
} from "../capture/workspaceState";

export type {
  BundledReferenceCapture,
  CaptureWorkspaceState,
  WorkspaceBounds,
  WorkspaceChannelTransform,
  WorkspaceCursorsState,
  WorkspaceMeasurementsState,
  WorkspaceSoloState,
  WorkspaceViewportState,
} from "../capture/workspaceState";

export const PARSE_ERROR_CODES = [
  "invalid_signature",
  "unsupported_capture_version",
  "invalid_timebase_format",
  "invalid_timebase_range",
  "unsupported_capture_variant",
  "truncated_capture",
  "opaque_header",
  "corrupt_sector_table",
  "invalid_time_axis",
] as const;

export type ParseErrorCode = (typeof PARSE_ERROR_CODES)[number];

export const OSWF_ERROR_CODES = [
  "oswf_invalid_archive",
  "oswf_security_violation",
  "oswf_invalid_manifest",
  "oswf_unsupported_version",
] as const;

export type OswfErrorCode = (typeof OSWF_ERROR_CODES)[number];

export const PARSE_WARNING_CODES = [
  "unknown_tag_prefix",
  "derived_record_issue",
  "unknown_record",
  "non_standard_timebase",
  "unclassified_tag",
  "duplicate_channel",
  "vertical_metadata_mismatch",
  "unknown_unit",
  "saturated_samples",
  "derived_legacy_values",
  "time_axis_span_mismatch",
] as const;

export type ParseWarningCode = (typeof PARSE_WARNING_CODES)[number];

export function isParseErrorCode(value: unknown): value is ParseErrorCode {
  return (
    typeof value === "string" &&
    (PARSE_ERROR_CODES as readonly unknown[]).includes(value)
  );
}

export function isOswfErrorCode(value: unknown): value is OswfErrorCode {
  return (
    typeof value === "string" &&
    (OSWF_ERROR_CODES as readonly unknown[]).includes(value)
  );
}

export function isKnownErrorCode(
  value: unknown,
): value is ParseErrorCode | OswfErrorCode {
  return isParseErrorCode(value) || isOswfErrorCode(value);
}

/** Descriptor dialect observed in the header (Rust `DescriptorFlavor`). */
export type DescriptorFlavor = "empirical" | "synthetic";

/** Vendor-neutral channel category. */
export type ChannelKind = "analog" | "digital" | "derived";

/**
 * Sample overload polarity code:
 * `0` = finite/normal, `1` = positive overload rail (+FS), `2` = negative overload rail (-FS).
 */
export type OverloadFlag = 0 | 1 | 2;

/** Stored time-axis buffer: float32 for .fvf / standard uniform axes, float64 for high-precision .oswf axes. */
export type TimestampArray = Float32Array | Float64Array;

/** Non-fatal parse observation carried next to a successful decode. */
export interface ParseWarningPayload {
  code: ParseWarningCode;
  /** Structured detail (JSON serialization of the warning). */
  message: string;
}

/** Normalized time-axis representation. */
export type TimeAxisSpec =
  | {
      kind: "uniform";
      t0: number;
      dt: number;
      sampleCount: number;
      unit: "s";
    }
  | {
      kind: "explicit";
      sampleCount: number;
      unit: "s";
    };

/** Optional oscilloscope display/trigger grid hints (absent in generic external captures). */
export interface CaptureScopeHints {
  timebaseRaw?: string;
  secondsPerDiv?: number;
}

/** Capture source provenance preserved across .fvf -> .oswf round-trips. */
export interface CaptureProvenance {
  sourceFormat: string;
  vendor?: string;
  instrument?: string;
  flavor?: DescriptorFlavor | string;
  version?: number;
  originalFileName?: string;
  sourceMetadata?: Record<string, unknown>;
}

/** Non-destructive, reversible user edits serialized outside sample bytes. */
export interface CaptureUserEdits {
  channelNames?: Record<string, string>;
  channelInvert?: Record<string, boolean>;
}

/**
 * Sample-pinned waveform bookmark & free-text annotation (issue #289).
 * Anchored to a Primary Capture sample index with derived trigger-relative time.
 */
export interface CaptureBookmark {
  id: string;
  sampleIndex: number;
  time: number;
  label?: string;
  note?: string;
  channelId?: string;
  createdAt?: string;
  updatedAt?: string;
}

/** One waveform series as delivered to the main thread. */
export interface WaveformChannel {
  /** Stable normalized identifier (defaults to `name` when omitted in hand-built fixtures). */
  id?: string;
  /** Channel display identifier (`A`..`D`, `CH1`, etc.). */
  name: string;
  /** Descriptor-table label. */
  label: string;
  derived: boolean;
  /** Vendor-neutral channel category (`analog` / `digital` / `derived`). */
  kind?: ChannelKind;
  /**
   * Physical sample values in base-SI channel units (`NaN` at overloaded/missing samples)
   * in a standalone JS buffer.
   */
  data: Float32Array;
  /**
   * Vendor-neutral overload polarity flags (`0` normal, `1` high rail, `2` low rail),
   * omitted when no overload samples exist.
   */
  overloadFlags?: Uint8Array;
  /**
   * Verbatim raw sample counts (`i32`) preserved when decoded from `.fvf`.
   */
  rawCounts?: Int32Array;
}

/** Derived (math) channel view with best-effort extent metadata. */
export interface DerivedChannelView {
  /** Descriptor-table label (e.g. `Mathematik A`). */
  label: string;
  /** Full record-trailer label (e.g. `Mathematik A-B`). */
  recordLabel: string;
  /** Physical source channel IDs parsed from the record label. */
  sourceChannels: string[];
  /** Sample count; undefined when the extent was not recoverable. */
  samples: number | undefined;
  /** Sampling interval (s); undefined when the extent was not recoverable. */
  deltaT: number | undefined;
  /** Legacy Q16.16-estimated values (verbatim, no saturation rule). */
  data: Float32Array;
  /**
   * Verbatim raw sample counts (empty when the extent was not recovered).
   */
  rawCounts?: Int32Array;
}

/** Scalar per-channel summary carried in {@link ParsedCapture.metadata}. */
export interface ChannelInfo {
  id?: string;
  name: string;
  label: string;
  derived: boolean;
  kind?: ChannelKind;
  samples: number;
  deltaT: number;
  /** Verbatim channel unit from source metadata (issue #103). */
  unit?: string;
  /** Per-division value in channel units (issue #103). */
  perDiv?: number;
  /** Stored vertical window edges in base-SI channel units (issue #106). */
  windowMin?: number;
  windowMax?: number;
  /** Count of saturated (`NaN`-reading) samples (issue #104). */
  saturatedSamples?: number;
  /** Count of non-zero overload flags preserved in `overloadFlags`. */
  overloadCount?: number;
}

export interface CaptureMetadata {
  /** ISO-8601 capture timestamp when recorded, else `null`. */
  capturedAt?: string | null;
  /** Optional human-readable capture title. */
  title?: string;
  /** Normalized capture time-axis model. */
  timeAxis?: TimeAxisSpec;
  /** Optional oscilloscope grid hints (timebase text / s-per-div). */
  scopeHints?: CaptureScopeHints;
  /** Capture origin provenance. */
  provenance?: CaptureProvenance;
  /** Samples of the first physical channel (0 for derived-only captures). */
  samples: number;
  /** Nominal sampling interval of the first physical channel (s). */
  deltaT: number;
  channels: ChannelInfo[];
  /** Legacy Fluke header version (present on normalized .fvf captures). */
  version?: number;
  /** Legacy Fluke descriptor dialect (present on normalized .fvf captures). */
  flavor?: DescriptorFlavor;
  /** Legacy verbatim Fluke timebase string (when present). */
  timebaseRaw?: string;
  /** Legacy Fluke seconds-per-division hint (when present). */
  secondsPerDiv?: number;
  /** Legacy 14-digit Fluke capture timestamp `HHMMSSYYYYMMDD` (empty when absent). */
  timestamp14?: string;
}

/**
 * Full normalized capture payload posted by the worker: every buffer is a
 * standalone JS-allocated copy (never aliasing Wasm linear memory).
 */
export interface ParsedCapture {
  /** Stored trigger-relative time-axis samples of the primary capture grid. */
  timestamps: TimestampArray;
  channels: WaveformChannel[];
  derivedChannels: DerivedChannelView[];
  warnings: ParseWarningPayload[];
  metadata: CaptureMetadata;
  /** Reversible UI edits restored when opening an `.oswf` archive. */
  userEdits?: CaptureUserEdits;
  /** Sample-pinned user annotations restored when opening an `.oswf` archive. */
  annotations?: CaptureBookmark[];
  /** Portable workspace & cursor state restored from `.oswf` v1.2+ (`#290`). */
  workspace?: CaptureWorkspaceState;
  /** Bundled File 2 comparison capture & aligned Time Slip (`#290`). */
  bundledReference?: BundledReferenceCapture;
}

/** Typed parse/archive failure payload. */
export interface ParseErrorPayload {
  code: ParseErrorCode | OswfErrorCode;
  message: string;
  /** Structured JSON detail for the rejection UI. */
  details: string;
}

/** Store-level error code: .fvf + .oswf taxonomies plus worker infrastructure. */
export type StoreErrorCode = ParseErrorCode | OswfErrorCode | "worker_error";

export type ParseState = "idle" | "parsing" | "success" | "error";
