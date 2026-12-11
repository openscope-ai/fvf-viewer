/**
 * Non-destructive `.oswf` v1 encoder (`spec/oswf-v1.md`): serializes a
 * normalized `ParsedCapture` + reversible `userEdits` (`channelNames`,
 * `channelInvert`) into a standard ZIP32 container without mutating live
 * capture arrays.
 */

import pkg from "../../package.json";
import {
  flukeTimestamp14ToIso,
  inferOverloadFlags,
  inferUniformTimeAxis,
} from "../capture/fvfNormalizer";
import {
  BOOKMARKS_MAX_COUNT,
  resolveBookmarkTime,
  sanitizeBookmarkLabel,
  sanitizeBookmarkNote,
  sortBookmarks,
} from "../capture/bookmarks";
import type {
  CaptureBookmark,
  CaptureUserEdits,
  ChannelInfo,
  ParsedCapture,
} from "../types/capture";
import {
  OSWF_FORMAT,
  OSWF_SCHEMA_VERSION,
  OSWF_SCHEMA_VERSION_ANNOTATIONS,
  type OswfManifestChannel,
  type OswfManifestDerivedChannel,
  type OswfManifestProvenance,
  type OswfManifestTimeAxis,
  type OswfManifestV1,
} from "./schema";
import { createZip, type ZipWriteEntry } from "./zip";

export interface EncodeOswfOptions {
  generatorVersion?: string;
  originalFileName?: string;
  compression?: "store" | "deflate";
  annotations?: readonly CaptureBookmark[];
}

function encodeFloat32Le(values: Float32Array): Uint8Array {
  const bytes = new Uint8Array(values.length * 4);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < values.length; i += 1) {
    view.setFloat32(i * 4, values[i]!, true);
  }
  return bytes;
}

function encodeFloat64Le(values: Float32Array | Float64Array): Uint8Array {
  const bytes = new Uint8Array(values.length * 8);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < values.length; i += 1) {
    view.setFloat64(i * 8, values[i]!, true);
  }
  return bytes;
}

function sanitizeUserEdits(
  edits?: CaptureUserEdits,
): CaptureUserEdits | undefined {
  if (!edits) return undefined;
  const channelNames: Record<string, string> = {};
  if (edits.channelNames) {
    for (const [key, val] of Object.entries(edits.channelNames)) {
      const trimmed = val.trim();
      if (trimmed) {
        channelNames[key] = trimmed;
      }
    }
  }
  const channelInvert: Record<string, boolean> = {};
  if (edits.channelInvert) {
    for (const [key, val] of Object.entries(edits.channelInvert)) {
      if (val === true) {
        channelInvert[key] = true;
      }
    }
  }
  const hasNames = Object.keys(channelNames).length > 0;
  const hasInvert = Object.keys(channelInvert).length > 0;
  if (!hasNames && !hasInvert) return undefined;
  return {
    ...(hasNames ? { channelNames } : {}),
    ...(hasInvert ? { channelInvert } : {}),
  };
}

function sanitizeManifestAnnotations(
  raw: readonly CaptureBookmark[] | undefined,
  capture: ParsedCapture,
): CaptureBookmark[] | undefined {
  if (!raw || raw.length === 0 || capture.timestamps.length === 0) {
    return undefined;
  }
  const channelLookup = new Map<string, string>();
  for (const ch of capture.channels) {
    channelLookup.set(ch.name, ch.name);
    if (ch.id) {
      channelLookup.set(ch.id, ch.name);
    }
  }
  const seenIds = new Set<string>();
  const out: CaptureBookmark[] = [];
  for (const item of raw) {
    if (out.length >= BOOKMARKS_MAX_COUNT) break;
    if (!item.id || seenIds.has(item.id)) continue;
    if (
      !Number.isInteger(item.sampleIndex) ||
      item.sampleIndex < 0 ||
      item.sampleIndex >= capture.timestamps.length
    ) {
      continue;
    }
    seenIds.add(item.id);
    const label = sanitizeBookmarkLabel(item.label);
    const note = sanitizeBookmarkNote(item.note);
    const trimmedCh = item.channelId?.trim();
    const channelId = trimmedCh ? channelLookup.get(trimmedCh) : undefined;
    out.push({
      id: item.id,
      sampleIndex: item.sampleIndex,
      time: resolveBookmarkTime(capture.timestamps, item.sampleIndex),
      ...(label !== undefined ? { label } : {}),
      ...(note !== undefined ? { note } : {}),
      ...(channelId !== undefined ? { channelId } : {}),
      ...(item.createdAt !== undefined ? { createdAt: item.createdAt } : {}),
      ...(item.updatedAt !== undefined ? { updatedAt: item.updatedAt } : {}),
    });
  }
  return out.length > 0 ? sortBookmarks(out) : undefined;
}

function findChannelInfo(
  capture: ParsedCapture,
  index: number,
  id: string,
): ChannelInfo | undefined {
  const direct = capture.metadata.channels[index];
  if (direct && !direct.derived && (direct.id ?? direct.name) === id) {
    return direct;
  }
  return capture.metadata.channels.find(
    (c) => !c.derived && (c.id ?? c.name) === id,
  );
}

/**
 * Encodes `capture` and optional reversible `userEdits` into `.oswf` ZIP32 bytes.
 * Guarantees physical samples remain unmodified base-SI quantities with `NaN`
 * at overloaded indices while preserving overload polarity (`1` / `2`) in
 * compact `.overload.u8` streams when present.
 */
export async function encodeOswf(
  capture: ParsedCapture,
  userEdits?: CaptureUserEdits,
  options?: EncodeOswfOptions,
): Promise<ArrayBuffer> {
  const compression = options?.compression ?? "deflate";
  const entries: ZipWriteEntry[] = [];

  const metaTimeAxis = capture.metadata.timeAxis;
  const explicitAxis =
    metaTimeAxis?.kind === "explicit" ||
    capture.timestamps instanceof Float64Array;

  let timeAxis: OswfManifestTimeAxis;
  if (explicitAxis) {
    const stream = "data/time.f64";
    entries.push({
      name: stream,
      data: encodeFloat64Le(capture.timestamps),
      compression,
    });
    timeAxis = {
      kind: "explicit",
      sampleCount: capture.timestamps.length,
      stream,
      encoding: "f64le",
      unit: "s",
    };
  } else if (metaTimeAxis?.kind === "uniform") {
    timeAxis = {
      kind: "uniform",
      t0: metaTimeAxis.t0,
      dt: metaTimeAxis.dt,
      sampleCount: capture.timestamps.length,
      unit: "s",
    };
  } else {
    const inferred = inferUniformTimeAxis(
      capture.timestamps,
      capture.metadata.deltaT,
    );
    timeAxis =
      inferred.kind === "uniform"
        ? inferred
        : {
            kind: "uniform",
            t0: 0,
            dt: 1,
            sampleCount: capture.timestamps.length,
            unit: "s",
          };
  }

  const manifestChannels: OswfManifestChannel[] = [];
  for (let i = 0; i < capture.channels.length; i += 1) {
    const ch = capture.channels[i]!;
    const id = ch.id ?? ch.name;
    const info = findChannelInfo(capture, i, id);
    const dataStream = `data/ch-${i}.f32`;
    entries.push({
      name: dataStream,
      data: encodeFloat32Le(ch.data),
      compression,
    });

    const { overloadFlags, overloadCount } = ch.overloadFlags
      ? {
          overloadFlags: ch.overloadFlags,
          overloadCount: ch.overloadFlags.reduce(
            (sum, v) => sum + (v !== 0 ? 1 : 0),
            0,
          ),
        }
      : inferOverloadFlags(ch.rawCounts, ch.data);

    let overloadStream: string | undefined;
    if (overloadFlags && overloadCount > 0) {
      overloadStream = `data/ch-${i}.overload.u8`;
      entries.push({
        name: overloadStream,
        data: new Uint8Array(overloadFlags),
        compression,
      });
    }

    const verticalWindow =
      info?.windowMin !== undefined &&
      info.windowMax !== undefined &&
      Number.isFinite(info.windowMin) &&
      Number.isFinite(info.windowMax) &&
      info.windowMin < info.windowMax
        ? { min: info.windowMin, max: info.windowMax }
        : undefined;

    const deltaT =
      info?.deltaT && Number.isFinite(info.deltaT) && info.deltaT > 0
        ? info.deltaT
        : capture.metadata.deltaT > 0
          ? capture.metadata.deltaT
          : undefined;

    const perDivisionValue =
      info?.perDiv !== undefined &&
      Number.isFinite(info.perDiv) &&
      info.perDiv > 0
        ? info.perDiv
        : undefined;

    manifestChannels.push({
      id,
      name: ch.name,
      label: ch.label,
      kind: ch.kind ?? (ch.derived ? "derived" : "analog"),
      ...(info?.unit !== undefined ? { unit: info.unit } : {}),
      sampleCount: ch.data.length,
      ...(deltaT !== undefined ? { deltaT } : {}),
      ...(perDivisionValue !== undefined ? { perDivisionValue } : {}),
      ...(verticalWindow !== undefined ? { verticalWindow } : {}),
      dataStream,
      encoding: "f32le",
      ...(overloadStream !== undefined ? { overloadStream } : {}),
      ...(overloadCount > 0 ? { overloadCount } : {}),
    });
  }

  const manifestDerived: OswfManifestDerivedChannel[] = [];
  for (let i = 0; i < capture.derivedChannels.length; i += 1) {
    const derived = capture.derivedChannels[i]!;
    const dataStream = `data/derived-${i}.f32`;
    entries.push({
      name: dataStream,
      data: encodeFloat32Le(derived.data),
      compression,
    });
    manifestDerived.push({
      id: `derived-${i}`,
      label: derived.label,
      recordLabel: derived.recordLabel,
      sourceChannels: [...derived.sourceChannels],
      sampleCount: derived.data.length,
      ...(derived.deltaT !== undefined &&
      Number.isFinite(derived.deltaT) &&
      derived.deltaT > 0
        ? { deltaT: derived.deltaT }
        : {}),
      dataStream,
      encoding: "f32le",
    });
  }

  const capturedAt =
    capture.metadata.capturedAt !== undefined
      ? capture.metadata.capturedAt
      : flukeTimestamp14ToIso(capture.metadata.timestamp14);

  const scopeTimebase =
    capture.metadata.scopeHints?.timebaseRaw ?? capture.metadata.timebaseRaw;
  const scopeSecondsPerDiv =
    capture.metadata.scopeHints?.secondsPerDiv ??
    capture.metadata.secondsPerDiv;
  const hasScopeHints =
    scopeTimebase !== undefined ||
    (scopeSecondsPerDiv !== undefined &&
      Number.isFinite(scopeSecondsPerDiv) &&
      scopeSecondsPerDiv > 0);

  const sourceProv = capture.metadata.provenance;
  const originalFileName =
    options?.originalFileName ?? sourceProv?.originalFileName;
  const sourceMetadata: Record<string, unknown> = {
    ...(sourceProv?.sourceMetadata ?? {}),
  };
  if (
    capture.metadata.timestamp14 &&
    capture.metadata.timestamp14.trim() !== ""
  ) {
    sourceMetadata.timestamp14 = capture.metadata.timestamp14;
  }

  const provenance: OswfManifestProvenance = {
    sourceFormat:
      sourceProv?.sourceFormat ??
      (capture.metadata.flavor !== undefined ? "fluke-fvf" : "fvf-viewer"),
    ...(sourceProv?.vendor !== undefined ? { vendor: sourceProv.vendor } : {}),
    ...(sourceProv?.instrument !== undefined
      ? { instrument: sourceProv.instrument }
      : {}),
    ...(sourceProv?.flavor !== undefined
      ? { flavor: sourceProv.flavor }
      : capture.metadata.flavor !== undefined
        ? { flavor: capture.metadata.flavor }
        : {}),
    ...(sourceProv?.version !== undefined
      ? { version: sourceProv.version }
      : capture.metadata.version !== undefined
        ? { version: capture.metadata.version }
        : {}),
    ...(originalFileName !== undefined ? { originalFileName } : {}),
    ...(Object.keys(sourceMetadata).length > 0 ? { sourceMetadata } : {}),
    ...(capture.warnings.length > 0
      ? { warnings: capture.warnings.map((w) => ({ ...w })) }
      : {}),
  };

  const mergedEdits = sanitizeUserEdits(userEdits ?? capture.userEdits);
  const manifestAnnotations = sanitizeManifestAnnotations(
    options?.annotations !== undefined
      ? options.annotations
      : capture.annotations,
    capture,
  );
  const hasAnnotations =
    manifestAnnotations !== undefined && manifestAnnotations.length > 0;

  const manifest: OswfManifestV1 = {
    format: OSWF_FORMAT,
    schemaVersion: hasAnnotations
      ? OSWF_SCHEMA_VERSION_ANNOTATIONS
      : OSWF_SCHEMA_VERSION,
    createdAt: new Date().toISOString(),
    generator: {
      name: "fvf-viewer",
      version: options?.generatorVersion ?? pkg.version,
    },
    capture: {
      capturedAt: capturedAt ?? null,
      ...(capture.metadata.title !== undefined
        ? { title: capture.metadata.title }
        : {}),
      timeAxis,
      ...(hasScopeHints
        ? {
            scope: {
              ...(scopeTimebase !== undefined
                ? { timebaseRaw: scopeTimebase }
                : {}),
              ...(scopeSecondsPerDiv !== undefined &&
              Number.isFinite(scopeSecondsPerDiv) &&
              scopeSecondsPerDiv > 0
                ? { secondsPerDiv: scopeSecondsPerDiv }
                : {}),
            },
          }
        : {}),
    },
    channels: manifestChannels,
    ...(manifestDerived.length > 0 ? { derivedChannels: manifestDerived } : {}),
    provenance,
    ...(mergedEdits ? { userEdits: mergedEdits } : {}),
    ...(hasAnnotations ? { annotations: manifestAnnotations } : {}),
  };

  const manifestBytes = new TextEncoder().encode(
    JSON.stringify(manifest, null, 2),
  );
  // Prepend manifest.json so EOCD/streaming inspection finds metadata immediately.
  return createZip([
    { name: "manifest.json", data: manifestBytes, compression },
    ...entries,
  ]);
}
