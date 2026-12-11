/**
 * Open-Scope Waveform Format (`.oswf`) v1 manifest schema, SemVer versioning,
 * path validation, and untrusted-archive security limits (`spec/oswf-v1.md`).
 */

import type {
  CaptureBookmark,
  CaptureProvenance,
  CaptureScopeHints,
  CaptureUserEdits,
  ChannelKind,
  OswfErrorCode,
  ParseWarningPayload,
  TimeAxisSpec,
} from "../types/capture";
import { isParseErrorCode } from "../types/capture";
import {
  BOOKMARKS_MAX_COUNT,
  BOOKMARK_LABEL_MAX_LENGTH,
  BOOKMARK_NOTE_MAX_LENGTH,
} from "../capture/bookmarks";

export const OSWF_FORMAT = "oswf";
export const OSWF_SCHEMA_VERSION = "1.0.0";
export const OSWF_SCHEMA_VERSION_ANNOTATIONS = "1.1.0";
export const OSWF_SUPPORTED_MAJOR = 1;

/** Normative untrusted-archive caps (`spec/oswf-v1.md` Section 6). */
export const OSWF_MAX_ARCHIVE_BYTES = 128 * 1024 * 1024;
export const OSWF_MAX_TOTAL_UNCOMPRESSED_BYTES = 256 * 1024 * 1024;
export const OSWF_MAX_ENTRY_BYTES = 128 * 1024 * 1024;
export const OSWF_MAX_MANIFEST_BYTES = 2 * 1024 * 1024;
export const OSWF_MAX_ENTRIES = 256;
export const OSWF_MAX_CHANNELS = 64;
export const OSWF_MAX_SAMPLES_PER_CHANNEL = 10_000_000;

export class OswfError extends Error {
  readonly code: OswfErrorCode;
  readonly details: string;

  constructor(code: OswfErrorCode, message: string, details: string = "") {
    super(message);
    this.name = "OswfError";
    this.code = code;
    this.details = details;
  }
}

export interface SemVerParts {
  major: number;
  minor: number;
  patch: number;
}

const SEMVER_RE = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

export function parseSchemaVersion(version: unknown): SemVerParts {
  if (typeof version !== "string") {
    throw new OswfError(
      "oswf_invalid_manifest",
      "Manifest schemaVersion must be a semantic version string.",
      JSON.stringify({ schemaVersion: version }),
    );
  }
  const match = SEMVER_RE.exec(version);
  if (!match) {
    throw new OswfError(
      "oswf_invalid_manifest",
      `Manifest schemaVersion "${version}" is not valid MAJOR.MINOR.PATCH SemVer.`,
      JSON.stringify({ schemaVersion: version }),
    );
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (major !== OSWF_SUPPORTED_MAJOR) {
    throw new OswfError(
      "oswf_unsupported_version",
      `Unsupported .oswf schemaVersion "${version}" (this viewer supports major version ${OSWF_SUPPORTED_MAJOR}.x.y).`,
      JSON.stringify({
        schemaVersion: version,
        supportedMajor: OSWF_SUPPORTED_MAJOR,
      }),
    );
  }
  return { major, minor, patch };
}

export interface OswfManifestChannel {
  id: string;
  name: string;
  label: string;
  kind: ChannelKind;
  unit?: string;
  sampleCount: number;
  deltaT?: number;
  perDivisionValue?: number;
  verticalWindow?: { min: number; max: number };
  dataStream: string;
  encoding: "f32le";
  overloadStream?: string;
  overloadCount?: number;
}

export interface OswfManifestDerivedChannel {
  id: string;
  label: string;
  recordLabel: string;
  sourceChannels: string[];
  sampleCount: number;
  deltaT?: number;
  dataStream: string;
  encoding: "f32le";
}

export type OswfManifestTimeAxis =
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
      stream: string;
      encoding: "f64le";
      unit: "s";
    };

export interface OswfManifestProvenance extends CaptureProvenance {
  warnings?: ParseWarningPayload[];
}

export interface OswfManifestAnnotation extends Omit<CaptureBookmark, "time"> {
  time?: number;
}

export interface OswfManifestV1 {
  format: "oswf";
  schemaVersion: string;
  createdAt?: string;
  generator?: {
    name: string;
    version?: string;
  };
  capture: {
    capturedAt?: string | null;
    title?: string;
    timeAxis: OswfManifestTimeAxis;
    scope?: CaptureScopeHints;
  };
  channels: OswfManifestChannel[];
  derivedChannels?: OswfManifestDerivedChannel[];
  provenance?: OswfManifestProvenance;
  userEdits?: CaptureUserEdits;
  annotations?: OswfManifestAnnotation[];
  // Forward-compatible reserved v1 namespaces (ignored in #378, implemented in #284/#285/#290).
  workspace?: unknown;
  reference?: unknown;
  math?: unknown;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertNonNegativeInt(
  value: unknown,
  field: string,
  maxAllowed?: number,
): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new OswfError(
      "oswf_invalid_manifest",
      `Expected non-negative integer for "${field}".`,
      JSON.stringify({ field, value }),
    );
  }
  if (maxAllowed !== undefined && value > maxAllowed) {
    throw new OswfError(
      "oswf_security_violation",
      `Manifest limit exceeded for "${field}": ${value} > ${maxAllowed}.`,
      JSON.stringify({ field, value, maxAllowed }),
    );
  }
  return value;
}

function assertPositiveFinite(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new OswfError(
      "oswf_invalid_manifest",
      `Expected positive finite number for "${field}".`,
      JSON.stringify({ field, value }),
    );
  }
  return value;
}

function assertFiniteNumber(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new OswfError(
      "oswf_invalid_manifest",
      `Expected finite number for "${field}".`,
      JSON.stringify({ field, value }),
    );
  }
  return value;
}

/**
 * Validates a relative archive path per `spec/oswf-v1.md` §2.1.
 * Rejects path traversal, backslashes, leading/trailing slashes, empty segments,
 * and control bytes.
 */
export function validateArchivePath(
  rawPath: unknown,
  options?: { allowTrailingSlash?: boolean; field?: string },
): string {
  const field = options?.field ?? "path";
  if (typeof rawPath !== "string" || rawPath.length === 0) {
    throw new OswfError(
      "oswf_security_violation",
      `Archive path for "${field}" must be a non-empty string.`,
      JSON.stringify({ field }),
    );
  }
  for (let i = 0; i < rawPath.length; i += 1) {
    const code = rawPath.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      throw new OswfError(
        "oswf_security_violation",
        `Archive path "${rawPath}" contains forbidden control characters.`,
        JSON.stringify({ field, path: rawPath }),
      );
    }
  }
  if (rawPath.includes("\\")) {
    throw new OswfError(
      "oswf_security_violation",
      `Archive path "${rawPath}" contains forbidden backslashes.`,
      JSON.stringify({ field, path: rawPath }),
    );
  }
  if (rawPath.startsWith("/")) {
    throw new OswfError(
      "oswf_security_violation",
      `Archive path "${rawPath}" must be relative.`,
      JSON.stringify({ field, path: rawPath }),
    );
  }
  const hasTrailingSlash = rawPath.endsWith("/");
  if (hasTrailingSlash && !options?.allowTrailingSlash) {
    throw new OswfError(
      "oswf_security_violation",
      `Stream path "${rawPath}" must name a file, not a directory.`,
      JSON.stringify({ field, path: rawPath }),
    );
  }
  const trimmed = hasTrailingSlash ? rawPath.slice(0, -1) : rawPath;
  if (trimmed.length === 0) {
    throw new OswfError(
      "oswf_security_violation",
      `Archive path "${rawPath}" cannot be empty.`,
      JSON.stringify({ field, path: rawPath }),
    );
  }
  const segments = trimmed.split("/");
  for (const segment of segments) {
    if (segment === "" || segment === "." || segment === "..") {
      throw new OswfError(
        "oswf_security_violation",
        `Archive path "${rawPath}" contains forbidden segment "${segment}".`,
        JSON.stringify({ field, path: rawPath }),
      );
    }
  }
  return rawPath;
}

function validateTimeAxis(raw: unknown): OswfManifestTimeAxis {
  if (!isPlainObject(raw)) {
    throw new OswfError(
      "oswf_invalid_manifest",
      "manifest.capture.timeAxis must be an object.",
    );
  }
  const kind = raw.kind;
  const unit = raw.unit ?? "s";
  if (unit !== "s") {
    throw new OswfError(
      "oswf_invalid_manifest",
      `Unsupported timeAxis unit "${String(unit)}" (expected "s").`,
      JSON.stringify({ unit }),
    );
  }
  const sampleCount = assertNonNegativeInt(
    raw.sampleCount,
    "capture.timeAxis.sampleCount",
    OSWF_MAX_SAMPLES_PER_CHANNEL,
  );
  if (kind === "uniform") {
    const t0 = assertFiniteNumber(raw.t0, "capture.timeAxis.t0");
    const dt = assertPositiveFinite(raw.dt, "capture.timeAxis.dt");
    return { kind: "uniform", t0, dt, sampleCount, unit: "s" };
  }
  if (kind === "explicit") {
    const stream = validateArchivePath(raw.stream, {
      field: "capture.timeAxis.stream",
    });
    if (raw.encoding !== "f64le") {
      throw new OswfError(
        "oswf_invalid_manifest",
        `Explicit time axis encoding must be "f64le".`,
        JSON.stringify({ encoding: raw.encoding }),
      );
    }
    return {
      kind: "explicit",
      sampleCount,
      stream,
      encoding: "f64le",
      unit: "s",
    };
  }
  throw new OswfError(
    "oswf_invalid_manifest",
    `Unsupported timeAxis.kind "${String(kind)}".`,
    JSON.stringify({ kind }),
  );
}

function validateChannelKind(value: unknown, field: string): ChannelKind {
  if (value === "analog" || value === "digital" || value === "derived") {
    return value;
  }
  throw new OswfError(
    "oswf_invalid_manifest",
    `Invalid channel kind "${String(value)}" at ${field}.`,
    JSON.stringify({ field, value }),
  );
}

function validateChannel(
  raw: unknown,
  index: number,
  expectedAxisCount: number,
  seenIds: Set<string>,
): OswfManifestChannel {
  if (!isPlainObject(raw)) {
    throw new OswfError(
      "oswf_invalid_manifest",
      `manifest.channels[${index}] must be an object.`,
    );
  }
  if (typeof raw.id !== "string" || raw.id.trim() === "") {
    throw new OswfError(
      "oswf_invalid_manifest",
      `manifest.channels[${index}].id must be a non-empty string.`,
    );
  }
  const id = raw.id;
  if (seenIds.has(id)) {
    throw new OswfError(
      "oswf_invalid_manifest",
      `Duplicate channel id "${id}" in manifest.channels.`,
      JSON.stringify({ id }),
    );
  }
  seenIds.add(id);

  let name = id;
  if (raw.name !== undefined) {
    if (typeof raw.name !== "string" || raw.name.trim() === "") {
      throw new OswfError(
        "oswf_invalid_manifest",
        `manifest.channels[${index}].name must be a non-empty string when present.`,
      );
    }
    name = raw.name;
  }

  let label = name;
  if (raw.label !== undefined) {
    if (typeof raw.label !== "string") {
      throw new OswfError(
        "oswf_invalid_manifest",
        `manifest.channels[${index}].label must be a string.`,
      );
    }
    label = raw.label;
  }

  const kind = validateChannelKind(raw.kind, `channels[${index}].kind`);
  let unit: string | undefined;
  if (raw.unit !== undefined) {
    if (typeof raw.unit !== "string") {
      throw new OswfError(
        "oswf_invalid_manifest",
        `manifest.channels[${index}].unit must be a string.`,
      );
    }
    unit = raw.unit;
  }

  const sampleCount = assertNonNegativeInt(
    raw.sampleCount,
    `channels[${index}].sampleCount`,
    OSWF_MAX_SAMPLES_PER_CHANNEL,
  );
  if (expectedAxisCount > 0 && sampleCount !== expectedAxisCount) {
    throw new OswfError(
      "oswf_invalid_manifest",
      `Channel "${id}" sampleCount (${sampleCount}) does not match capture.timeAxis.sampleCount (${expectedAxisCount}).`,
      JSON.stringify({ id, sampleCount, expectedAxisCount }),
    );
  }

  const deltaT =
    raw.deltaT !== undefined
      ? assertPositiveFinite(raw.deltaT, `channels[${index}].deltaT`)
      : undefined;

  const perDivisionValue =
    raw.perDivisionValue !== undefined
      ? assertPositiveFinite(
          raw.perDivisionValue,
          `channels[${index}].perDivisionValue`,
        )
      : undefined;

  let verticalWindow: { min: number; max: number } | undefined;
  if (raw.verticalWindow !== undefined) {
    if (!isPlainObject(raw.verticalWindow)) {
      throw new OswfError(
        "oswf_invalid_manifest",
        `manifest.channels[${index}].verticalWindow must be an object.`,
      );
    }
    const min = assertFiniteNumber(
      raw.verticalWindow.min,
      `channels[${index}].verticalWindow.min`,
    );
    const max = assertFiniteNumber(
      raw.verticalWindow.max,
      `channels[${index}].verticalWindow.max`,
    );
    if (!(min < max)) {
      throw new OswfError(
        "oswf_invalid_manifest",
        `Channel "${id}" verticalWindow requires min < max.`,
        JSON.stringify({ id, min, max }),
      );
    }
    verticalWindow = { min, max };
  }

  const dataStream = validateArchivePath(raw.dataStream, {
    field: `channels[${index}].dataStream`,
  });
  if (raw.encoding !== "f32le") {
    throw new OswfError(
      "oswf_invalid_manifest",
      `Channel "${id}" encoding must be "f32le".`,
      JSON.stringify({ id, encoding: raw.encoding }),
    );
  }

  const overloadStream =
    raw.overloadStream !== undefined
      ? validateArchivePath(raw.overloadStream, {
          field: `channels[${index}].overloadStream`,
        })
      : undefined;

  const overloadCount =
    raw.overloadCount !== undefined
      ? assertNonNegativeInt(
          raw.overloadCount,
          `channels[${index}].overloadCount`,
        )
      : undefined;
  if (overloadCount !== undefined && overloadCount > sampleCount) {
    throw new OswfError(
      "oswf_invalid_manifest",
      `Channel "${id}" overloadCount (${overloadCount}) exceeds sampleCount (${sampleCount}).`,
    );
  }

  return {
    id,
    name,
    label,
    kind,
    ...(unit !== undefined ? { unit } : {}),
    sampleCount,
    ...(deltaT !== undefined ? { deltaT } : {}),
    ...(perDivisionValue !== undefined ? { perDivisionValue } : {}),
    ...(verticalWindow !== undefined ? { verticalWindow } : {}),
    dataStream,
    encoding: "f32le",
    ...(overloadStream !== undefined ? { overloadStream } : {}),
    ...(overloadCount !== undefined ? { overloadCount } : {}),
  };
}

function validateDerivedChannel(
  raw: unknown,
  index: number,
): OswfManifestDerivedChannel {
  if (!isPlainObject(raw)) {
    throw new OswfError(
      "oswf_invalid_manifest",
      `manifest.derivedChannels[${index}] must be an object.`,
    );
  }
  const label =
    typeof raw.label === "string" && raw.label.trim() !== ""
      ? raw.label
      : undefined;
  if (!label) {
    throw new OswfError(
      "oswf_invalid_manifest",
      `manifest.derivedChannels[${index}].label must be a non-empty string.`,
    );
  }
  const id =
    typeof raw.id === "string" && raw.id.trim() !== ""
      ? raw.id
      : `derived-${index}`;
  const recordLabel =
    typeof raw.recordLabel === "string" ? raw.recordLabel : label;
  const sourceChannels = Array.isArray(raw.sourceChannels)
    ? raw.sourceChannels.filter((v): v is string => typeof v === "string")
    : [];
  const sampleCount = assertNonNegativeInt(
    raw.sampleCount,
    `derivedChannels[${index}].sampleCount`,
    OSWF_MAX_SAMPLES_PER_CHANNEL,
  );
  const deltaT =
    raw.deltaT !== undefined
      ? assertPositiveFinite(raw.deltaT, `derivedChannels[${index}].deltaT`)
      : undefined;
  const dataStream = validateArchivePath(raw.dataStream, {
    field: `derivedChannels[${index}].dataStream`,
  });
  if (raw.encoding !== "f32le") {
    throw new OswfError(
      "oswf_invalid_manifest",
      `Derived channel "${label}" encoding must be "f32le".`,
    );
  }
  return {
    id,
    label,
    recordLabel,
    sourceChannels,
    sampleCount,
    ...(deltaT !== undefined ? { deltaT } : {}),
    dataStream,
    encoding: "f32le",
  };
}

function validateScopeHints(raw: unknown): CaptureScopeHints | undefined {
  if (raw === undefined) return undefined;
  if (!isPlainObject(raw)) {
    throw new OswfError(
      "oswf_invalid_manifest",
      "manifest.capture.scope must be an object when present.",
    );
  }
  const hints: CaptureScopeHints = {};
  if (raw.timebaseRaw !== undefined) {
    if (typeof raw.timebaseRaw !== "string") {
      throw new OswfError(
        "oswf_invalid_manifest",
        "manifest.capture.scope.timebaseRaw must be a string.",
      );
    }
    hints.timebaseRaw = raw.timebaseRaw;
  }
  if (raw.secondsPerDiv !== undefined) {
    hints.secondsPerDiv = assertPositiveFinite(
      raw.secondsPerDiv,
      "capture.scope.secondsPerDiv",
    );
  }
  return hints;
}

function validateProvenance(raw: unknown): OswfManifestProvenance | undefined {
  if (raw === undefined) return undefined;
  if (!isPlainObject(raw)) {
    throw new OswfError(
      "oswf_invalid_manifest",
      "manifest.provenance must be an object when present.",
    );
  }
  const sourceFormat =
    typeof raw.sourceFormat === "string" && raw.sourceFormat.trim() !== ""
      ? raw.sourceFormat
      : "external";
  const warnings: ParseWarningPayload[] = [];
  if (Array.isArray(raw.warnings)) {
    for (const item of raw.warnings) {
      if (
        isPlainObject(item) &&
        isParseErrorCodeOrWarning(item.code) &&
        typeof item.message === "string"
      ) {
        warnings.push({
          code: item.code,
          message: item.message,
        });
      }
    }
  }
  const prov: OswfManifestProvenance = {
    sourceFormat,
    ...(typeof raw.vendor === "string" ? { vendor: raw.vendor } : {}),
    ...(typeof raw.instrument === "string"
      ? { instrument: raw.instrument }
      : {}),
    ...(typeof raw.flavor === "string" ? { flavor: raw.flavor } : {}),
    ...(typeof raw.version === "number" && Number.isFinite(raw.version)
      ? { version: raw.version }
      : {}),
    ...(typeof raw.originalFileName === "string"
      ? { originalFileName: raw.originalFileName }
      : {}),
    ...(isPlainObject(raw.sourceMetadata)
      ? { sourceMetadata: raw.sourceMetadata }
      : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
  };
  return prov;
}

const VALID_WARNING_CODES = new Set<string>([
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
]);

function isParseErrorCodeOrWarning(
  code: unknown,
): code is ParseWarningPayload["code"] {
  return (
    typeof code === "string" &&
    !isParseErrorCode(code) &&
    VALID_WARNING_CODES.has(code)
  );
}

function validateUserEdits(raw: unknown): CaptureUserEdits | undefined {
  if (raw === undefined) return undefined;
  if (!isPlainObject(raw)) {
    throw new OswfError(
      "oswf_invalid_manifest",
      "manifest.userEdits must be an object when present.",
    );
  }
  const channelNames: Record<string, string> = {};
  if (raw.channelNames !== undefined) {
    if (!isPlainObject(raw.channelNames)) {
      throw new OswfError(
        "oswf_invalid_manifest",
        "manifest.userEdits.channelNames must be a record.",
      );
    }
    for (const [k, v] of Object.entries(raw.channelNames)) {
      if (typeof v === "string") {
        const trimmed = v.trim();
        if (trimmed) {
          channelNames[k] = trimmed;
        }
      }
    }
  }
  const channelInvert: Record<string, boolean> = {};
  if (raw.channelInvert !== undefined) {
    if (!isPlainObject(raw.channelInvert)) {
      throw new OswfError(
        "oswf_invalid_manifest",
        "manifest.userEdits.channelInvert must be a record.",
      );
    }
    for (const [k, v] of Object.entries(raw.channelInvert)) {
      if (typeof v === "boolean") {
        channelInvert[k] = v;
      }
    }
  }
  return {
    ...(Object.keys(channelNames).length > 0 ? { channelNames } : {}),
    ...(Object.keys(channelInvert).length > 0 ? { channelInvert } : {}),
  };
}

function validateAnnotations(
  raw: unknown,
  sampleCount: number,
  channels: readonly OswfManifestChannel[],
): OswfManifestAnnotation[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    throw new OswfError(
      "oswf_invalid_manifest",
      "manifest.annotations must be an array when present.",
    );
  }
  if (raw.length > BOOKMARKS_MAX_COUNT) {
    throw new OswfError(
      "oswf_invalid_manifest",
      `manifest.annotations count (${raw.length}) exceeds cap of ${BOOKMARKS_MAX_COUNT}.`,
      JSON.stringify({ count: raw.length, max: BOOKMARKS_MAX_COUNT }),
    );
  }

  const channelLookup = new Map<string, string>();
  for (const ch of channels) {
    channelLookup.set(ch.id, ch.name);
    channelLookup.set(ch.name, ch.name);
  }

  const seenIds = new Set<string>();
  const validated: OswfManifestAnnotation[] = [];

  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!isPlainObject(item)) {
      throw new OswfError(
        "oswf_invalid_manifest",
        `manifest.annotations[${i}] must be an object.`,
      );
    }
    if (typeof item.id !== "string" || item.id.trim() === "") {
      throw new OswfError(
        "oswf_invalid_manifest",
        `manifest.annotations[${i}].id must be a non-empty string.`,
      );
    }
    if (seenIds.has(item.id)) {
      throw new OswfError(
        "oswf_invalid_manifest",
        `Duplicate annotation id "${item.id}" in manifest.annotations.`,
        JSON.stringify({ id: item.id }),
      );
    }
    seenIds.add(item.id);

    if (
      typeof item.sampleIndex !== "number" ||
      !Number.isInteger(item.sampleIndex) ||
      item.sampleIndex < 0 ||
      item.sampleIndex >= sampleCount
    ) {
      throw new OswfError(
        "oswf_invalid_manifest",
        `manifest.annotations[${i}].sampleIndex (${String(item.sampleIndex)}) must be an integer in [0, ${Math.max(0, sampleCount - 1)}].`,
        JSON.stringify({
          index: i,
          sampleIndex: item.sampleIndex,
          sampleCount,
        }),
      );
    }

    let time: number | undefined;
    if (item.time !== undefined) {
      time = assertFiniteNumber(item.time, `annotations[${i}].time`);
    }

    let label: string | undefined;
    if (item.label !== undefined && item.label !== null) {
      if (typeof item.label !== "string") {
        throw new OswfError(
          "oswf_invalid_manifest",
          `manifest.annotations[${i}].label must be a string.`,
        );
      }
      if (item.label.length > BOOKMARK_LABEL_MAX_LENGTH) {
        throw new OswfError(
          "oswf_invalid_manifest",
          `manifest.annotations[${i}].label exceeds ${BOOKMARK_LABEL_MAX_LENGTH} characters.`,
          JSON.stringify({
            index: i,
            length: item.label.length,
            maxLength: BOOKMARK_LABEL_MAX_LENGTH,
          }),
        );
      }
      const trimmed = item.label.trim();
      if (trimmed.length > 0) {
        label = trimmed;
      }
    }

    let note: string | undefined;
    if (item.note !== undefined && item.note !== null) {
      if (typeof item.note !== "string") {
        throw new OswfError(
          "oswf_invalid_manifest",
          `manifest.annotations[${i}].note must be a string.`,
        );
      }
      if (item.note.length > BOOKMARK_NOTE_MAX_LENGTH) {
        throw new OswfError(
          "oswf_invalid_manifest",
          `manifest.annotations[${i}].note exceeds ${BOOKMARK_NOTE_MAX_LENGTH} characters.`,
          JSON.stringify({
            index: i,
            length: item.note.length,
            maxLength: BOOKMARK_NOTE_MAX_LENGTH,
          }),
        );
      }
      if (item.note.trim().length > 0) {
        note = item.note;
      }
    }

    let channelId: string | undefined;
    if (item.channelId !== undefined && item.channelId !== null) {
      if (typeof item.channelId !== "string") {
        throw new OswfError(
          "oswf_invalid_manifest",
          `manifest.annotations[${i}].channelId must be a string.`,
        );
      }
      const trimmedChannel = item.channelId.trim();
      if (trimmedChannel.length > 0) {
        // Unknown channelId falls back gracefully to All (omitted).
        channelId = channelLookup.get(trimmedChannel);
      }
    }

    let createdAt: string | undefined;
    if (item.createdAt !== undefined && item.createdAt !== null) {
      if (typeof item.createdAt !== "string") {
        throw new OswfError(
          "oswf_invalid_manifest",
          `manifest.annotations[${i}].createdAt must be a string.`,
        );
      }
      createdAt = item.createdAt;
    }

    let updatedAt: string | undefined;
    if (item.updatedAt !== undefined && item.updatedAt !== null) {
      if (typeof item.updatedAt !== "string") {
        throw new OswfError(
          "oswf_invalid_manifest",
          `manifest.annotations[${i}].updatedAt must be a string.`,
        );
      }
      updatedAt = item.updatedAt;
    }

    validated.push({
      id: item.id,
      sampleIndex: item.sampleIndex,
      ...(time !== undefined ? { time } : {}),
      ...(label !== undefined ? { label } : {}),
      ...(note !== undefined ? { note } : {}),
      ...(channelId !== undefined ? { channelId } : {}),
      ...(createdAt !== undefined ? { createdAt } : {}),
      ...(updatedAt !== undefined ? { updatedAt } : {}),
    });
  }

  return validated;
}

/** Validates an untrusted JSON object against the `.oswf` v1 schema. */
export function validateManifest(raw: unknown): OswfManifestV1 {
  if (!isPlainObject(raw)) {
    throw new OswfError(
      "oswf_invalid_manifest",
      "manifest.json root must be a JSON object.",
    );
  }
  if (raw.format !== OSWF_FORMAT) {
    throw new OswfError(
      "oswf_invalid_manifest",
      `Invalid manifest format "${String(raw.format)}" (expected "${OSWF_FORMAT}").`,
      JSON.stringify({ format: raw.format }),
    );
  }
  parseSchemaVersion(raw.schemaVersion);

  if (!isPlainObject(raw.capture)) {
    throw new OswfError(
      "oswf_invalid_manifest",
      "manifest.capture must be an object.",
    );
  }
  const timeAxis = validateTimeAxis(raw.capture.timeAxis);
  const scope = validateScopeHints(raw.capture.scope);

  if (
    raw.capture.capturedAt !== undefined &&
    raw.capture.capturedAt !== null &&
    typeof raw.capture.capturedAt !== "string"
  ) {
    throw new OswfError(
      "oswf_invalid_manifest",
      "manifest.capture.capturedAt must be a string or null.",
    );
  }
  if (
    raw.capture.title !== undefined &&
    typeof raw.capture.title !== "string"
  ) {
    throw new OswfError(
      "oswf_invalid_manifest",
      "manifest.capture.title must be a string.",
    );
  }

  if (!Array.isArray(raw.channels)) {
    throw new OswfError(
      "oswf_invalid_manifest",
      "manifest.channels must be an array.",
    );
  }
  if (
    raw.derivedChannels !== undefined &&
    !Array.isArray(raw.derivedChannels)
  ) {
    throw new OswfError(
      "oswf_invalid_manifest",
      "manifest.derivedChannels must be an array when present.",
    );
  }

  const rawDerived = (raw.derivedChannels ?? []) as unknown[];
  const totalChannels = raw.channels.length + rawDerived.length;
  if (totalChannels > OSWF_MAX_CHANNELS) {
    throw new OswfError(
      "oswf_security_violation",
      `Manifest channel count (${totalChannels}) exceeds cap of ${OSWF_MAX_CHANNELS}.`,
      JSON.stringify({ totalChannels, maxChannels: OSWF_MAX_CHANNELS }),
    );
  }
  if (raw.channels.length === 0 && rawDerived.length === 0) {
    throw new OswfError(
      "oswf_invalid_manifest",
      "Archive must declare at least one waveform channel.",
    );
  }

  const seenIds = new Set<string>();
  const channels = raw.channels.map((ch, idx) =>
    validateChannel(ch, idx, timeAxis.sampleCount, seenIds),
  );
  const derivedChannels =
    raw.derivedChannels !== undefined
      ? rawDerived.map((d, idx) => validateDerivedChannel(d, idx))
      : undefined;

  const provenance = validateProvenance(raw.provenance);
  const userEdits = validateUserEdits(raw.userEdits);
  const annotations = validateAnnotations(
    raw.annotations,
    timeAxis.sampleCount,
    channels,
  );

  let generator: OswfManifestV1["generator"];
  if (isPlainObject(raw.generator) && typeof raw.generator.name === "string") {
    generator = {
      name: raw.generator.name,
      ...(typeof raw.generator.version === "string"
        ? { version: raw.generator.version }
        : {}),
    };
  }

  return {
    format: OSWF_FORMAT,
    schemaVersion: raw.schemaVersion as string,
    ...(typeof raw.createdAt === "string" ? { createdAt: raw.createdAt } : {}),
    ...(generator ? { generator } : {}),
    capture: {
      ...(raw.capture.capturedAt !== undefined
        ? { capturedAt: raw.capture.capturedAt }
        : {}),
      ...(raw.capture.title !== undefined ? { title: raw.capture.title } : {}),
      timeAxis,
      ...(scope !== undefined ? { scope } : {}),
    },
    channels,
    ...(derivedChannels !== undefined ? { derivedChannels } : {}),
    ...(provenance !== undefined ? { provenance } : {}),
    ...(userEdits !== undefined ? { userEdits } : {}),
    ...(annotations !== undefined ? { annotations } : {}),
    ...(raw.workspace !== undefined ? { workspace: raw.workspace } : {}),
    ...(raw.reference !== undefined ? { reference: raw.reference } : {}),
    ...(raw.math !== undefined ? { math: raw.math } : {}),
  };
}

/** Converts manifest time-axis schema into runtime `TimeAxisSpec`. */
export function manifestTimeAxisToSpec(
  axis: OswfManifestTimeAxis,
): TimeAxisSpec {
  if (axis.kind === "uniform") {
    return {
      kind: "uniform",
      t0: axis.t0,
      dt: axis.dt,
      sampleCount: axis.sampleCount,
      unit: "s",
    };
  }
  return {
    kind: "explicit",
    sampleCount: axis.sampleCount,
    unit: "s",
  };
}
