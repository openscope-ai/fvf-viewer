/**
 * Vendor-neutral capture normalization utilities & Fluke `.fvf` adapter (issue #378).
 *
 * Converts Fluke `.fvf` Wasm outputs into the canonical normalized `ParsedCapture`
 * model (ISO-8601 `capturedAt`, normalized `timeAxis`, optional `scopeHints`,
 * compact `overloadFlags`, and `provenance`), while preserving `.fvf` legacy
 * metadata fields cleanly for backwards-compatible consumers and `.fvf` conformance.
 */

import {
  SATURATED_HIGH_RAIL,
  SATURATED_LOW_RAIL_ALT,
  SATURATED_LOW_RAIL_MIN,
} from "./channelUnits";
import type {
  CaptureMetadata,
  CaptureProvenance,
  CaptureScopeHints,
  ChannelInfo,
  ChannelKind,
  DerivedChannelView,
  DescriptorFlavor,
  ParsedCapture,
  ParseWarningPayload,
  TimeAxisSpec,
  TimestampArray,
  WaveformChannel,
} from "../types/capture";

export interface TimestampComponents {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
  second: string;
}

function isValidCalendarDate(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
): boolean {
  if (
    year < 1 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return false;
  }
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

/** Parses a 14-digit Fluke `HHMMSSYYYYMMDD` timestamp into validated date-time parts. */
export function parseFlukeTimestamp14(
  timestamp14?: string | null,
): TimestampComponents | null {
  if (!timestamp14 || typeof timestamp14 !== "string") {
    return null;
  }
  const trimmed = timestamp14.trim();
  if (!/^\d{14}$/.test(trimmed)) {
    return null;
  }

  const hh = trimmed.slice(0, 2);
  const min = trimmed.slice(2, 4);
  const ss = trimmed.slice(4, 6);
  const yyyy = trimmed.slice(6, 10);
  const mm = trimmed.slice(10, 12);
  const dd = trimmed.slice(12, 14);

  if (
    !isValidCalendarDate(
      Number(yyyy),
      Number(mm),
      Number(dd),
      Number(hh),
      Number(min),
      Number(ss),
    )
  ) {
    return null;
  }

  return {
    year: yyyy,
    month: mm,
    day: dd,
    hour: hh,
    minute: min,
    second: ss,
  };
}

/** Converts a valid Fluke `HHMMSSYYYYMMDD` timestamp to ISO-8601 `YYYY-MM-DDTHH:MM:SS`. */
export function flukeTimestamp14ToIso(
  timestamp14?: string | null,
): string | null {
  const parts = parseFlukeTimestamp14(timestamp14);
  if (!parts) return null;
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
}

/** Extracts displayable `YYYY-MM-DD HH:MM:SS` from either ISO-8601 `capturedAt` or `HHMMSSYYYYMMDD`. */
export function formatNormalizedCaptureTimestamp(
  capturedAt?: string | null,
  legacyTimestamp14?: string | null,
): string {
  if (typeof capturedAt === "string" && capturedAt.trim() !== "") {
    const trimmed = capturedAt.trim();
    if (!/^\d{14}$/.test(trimmed) && trimmed.includes("-")) {
      const localIso =
        /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?$/.exec(
          trimmed,
        );
      if (localIso) {
        const [, y, m, d, hh, min, ss] = localIso;
        if (
          isValidCalendarDate(
            Number(y),
            Number(m),
            Number(d),
            Number(hh),
            Number(min),
            Number(ss),
          )
        ) {
          return `${y}-${m}-${d} ${hh}:${min}:${ss}`;
        }
      }
      const ms = Date.parse(trimmed);
      if (Number.isFinite(ms)) {
        const date = new Date(ms);
        const pad = (n: number) => String(n).padStart(2, "0");
        return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
      }
    }
  }

  const parts = parseFlukeTimestamp14(legacyTimestamp14 ?? capturedAt);
  if (!parts) return "Not recorded";
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}

/** Resolves a stable capture identity token (`.fvf` `timestamp14` first for localStorage key parity, else ISO `capturedAt`). */
export function resolveCaptureIdentityTimestamp(
  metadata: Pick<CaptureMetadata, "capturedAt" | "timestamp14">,
): string | null {
  if (metadata.timestamp14 && metadata.timestamp14.trim() !== "") {
    return metadata.timestamp14.trim();
  }
  if (metadata.capturedAt && metadata.capturedAt.trim() !== "") {
    return metadata.capturedAt.trim();
  }
  return null;
}

/**
 * Derives compact vendor-neutral overload polarity flags (`0` = normal,
 * `1` = high rail, `2` = low rail) from `.fvf` raw counts.
 * Returns `overloadFlags: undefined` when there are zero overload samples.
 */
export function inferOverloadFlags(
  rawCounts: Int32Array | undefined,
  data: Float32Array,
): { overloadFlags?: Uint8Array; overloadCount: number } {
  if (!rawCounts || rawCounts.length === 0) {
    return { overloadCount: 0 };
  }
  const len = Math.min(rawCounts.length, data.length);
  let overloadCount = 0;
  let flags: Uint8Array | undefined;

  for (let i = 0; i < len; i += 1) {
    const raw = rawCounts[i]!;
    let code = 0;
    if (raw === SATURATED_HIGH_RAIL) {
      code = 1;
    } else if (
      raw === SATURATED_LOW_RAIL_MIN ||
      raw === SATURATED_LOW_RAIL_ALT
    ) {
      code = 2;
    }
    if (code !== 0) {
      if (!flags) {
        flags = new Uint8Array(data.length);
      }
      flags[i] = code;
      overloadCount += 1;
    }
  }

  return flags ? { overloadFlags: flags, overloadCount } : { overloadCount: 0 };
}

/** Builds a normalized `TimeAxisSpec` from decoded timestamps and optional nominal `deltaT`. */
export function inferUniformTimeAxis(
  timestamps: TimestampArray,
  deltaT: number,
): TimeAxisSpec {
  const sampleCount = timestamps.length;
  const t0 = sampleCount > 0 ? timestamps[0]! : 0;
  const effectiveDt =
    Number.isFinite(deltaT) && deltaT > 0
      ? deltaT
      : sampleCount > 1 && timestamps[1]! > timestamps[0]!
        ? timestamps[1]! - timestamps[0]!
        : 1;
  return {
    kind: "uniform",
    t0,
    dt: effectiveDt,
    sampleCount,
    unit: "s",
  };
}

export interface RawFvfMetadataInput {
  version: number;
  flavor: DescriptorFlavor;
  timebaseRaw: string;
  secondsPerDiv: number;
  timestamp14: string;
  samples: number;
  deltaT: number;
  channels: ChannelInfo[];
}

/**
 * Normalizes raw `.fvf` parser copies into the vendor-neutral `ParsedCapture`
 * runtime representation without losing any `.fvf` conformance fields.
 */
export function normalizeFvfParseResult(input: {
  timestamps: TimestampArray;
  channels: WaveformChannel[];
  derivedChannels: DerivedChannelView[];
  warnings: ParseWarningPayload[];
  metadata: RawFvfMetadataInput;
}): ParsedCapture {
  const { timestamps, channels, derivedChannels, warnings, metadata } = input;

  const normalizedChannels: WaveformChannel[] = [];
  const channelOverloadCounts: number[] = [];

  for (let idx = 0; idx < channels.length; idx += 1) {
    const ch = channels[idx]!;
    let overloadFlags: Uint8Array | undefined;
    let overloadCount = 0;

    if (ch.overloadFlags) {
      overloadFlags = ch.overloadFlags;
      for (let i = 0; i < overloadFlags.length; i += 1) {
        if (overloadFlags[i] !== 0) {
          overloadCount += 1;
        }
      }
    } else if (metadata.channels[idx]?.saturatedSamples !== 0) {
      const inferred = inferOverloadFlags(ch.rawCounts, ch.data);
      overloadFlags = inferred.overloadFlags;
      overloadCount = inferred.overloadCount;
    }

    const kind: ChannelKind = ch.kind ?? (ch.derived ? "derived" : "analog");
    normalizedChannels.push({
      ...ch,
      id: ch.id ?? ch.name,
      kind,
      ...(overloadFlags ? { overloadFlags } : {}),
    });
    channelOverloadCounts.push(overloadCount);
  }

  const normalizedInfos: ChannelInfo[] = metadata.channels.map((info, idx) => {
    const kind: ChannelKind =
      info.kind ?? (info.derived ? "derived" : "analog");
    const overloadCount =
      channelOverloadCounts[idx] ?? info.saturatedSamples ?? 0;
    return {
      ...info,
      id: info.id ?? info.name,
      kind,
      ...(overloadCount > 0 ? { overloadCount } : {}),
    };
  });

  const capturedAt = flukeTimestamp14ToIso(metadata.timestamp14);
  const timeAxis = inferUniformTimeAxis(timestamps, metadata.deltaT);
  const scopeHints: CaptureScopeHints = {
    timebaseRaw: metadata.timebaseRaw,
    secondsPerDiv: metadata.secondsPerDiv,
  };
  const provenance: CaptureProvenance = {
    sourceFormat: "fluke-fvf",
    vendor: "Fluke",
    instrument: "ScopeMeter",
    flavor: metadata.flavor,
    version: metadata.version,
  };

  const normalizedMetadata: CaptureMetadata = {
    capturedAt,
    timeAxis,
    scopeHints,
    provenance,
    samples: metadata.samples,
    deltaT: metadata.deltaT,
    channels: normalizedInfos,
    version: metadata.version,
    flavor: metadata.flavor,
    timebaseRaw: metadata.timebaseRaw,
    secondsPerDiv: metadata.secondsPerDiv,
    timestamp14: metadata.timestamp14,
  };

  return {
    timestamps,
    channels: normalizedChannels,
    derivedChannels,
    warnings,
    metadata: normalizedMetadata,
  };
}
