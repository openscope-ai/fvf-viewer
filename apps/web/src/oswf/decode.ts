/**
 * `.oswf` v1 archive decoder (`spec/oswf-v1.md`): reads a validated ZIP32
 * archive, checks `manifest.json` schema and SemVer compatibility, decodes LE
 * binary streams (`f32le`, `f64le`, `u8`) into standalone transferable
 * TypedArrays, and produces a normalized `ParsedCapture` (including optional
 * v1.1 `annotations` and v1.2 `workspace` + `bundledReference`).
 */

import { resolveBookmarkTime, sortBookmarks } from "../capture/bookmarks";
import type {
  BundledReferenceCapture,
  CaptureBookmark,
  CaptureMetadata,
  CaptureUserEdits,
  ChannelInfo,
  DerivedChannelView,
  DescriptorFlavor,
  ParsedCapture,
  TimestampArray,
  WaveformChannel,
} from "../types/capture";
import {
  OswfError,
  manifestTimeAxisToSpec,
  validateManifest,
  type OswfManifestCapture,
  type OswfManifestChannel,
  type OswfManifestDerivedChannel,
  type OswfManifestProvenance,
  type OswfManifestTimeAxis,
} from "./schema";
import { readZip } from "./zip";

const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

function decodeFloat32Le(
  bytes: Uint8Array,
  expectedCount: number,
  streamPath: string,
): Float32Array {
  const expectedBytes = expectedCount * 4;
  if (bytes.byteLength !== expectedBytes) {
    throw new OswfError(
      "oswf_invalid_manifest",
      `Stream "${streamPath}" byte length (${bytes.byteLength}) does not match expected f32le size (${expectedBytes}).`,
      JSON.stringify({
        streamPath,
        actualBytes: bytes.byteLength,
        expectedBytes,
      }),
    );
  }
  const out = new Float32Array(expectedCount);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < expectedCount; i += 1) {
    out[i] = view.getFloat32(i * 4, true);
  }
  return out;
}

function decodeExplicitTimeAxisF64(
  bytes: Uint8Array,
  expectedCount: number,
  streamPath: string,
): Float64Array {
  const expectedBytes = expectedCount * 8;
  if (bytes.byteLength !== expectedBytes) {
    throw new OswfError(
      "oswf_invalid_manifest",
      `Time stream "${streamPath}" byte length (${bytes.byteLength}) does not match expected f64le size (${expectedBytes}).`,
      JSON.stringify({
        streamPath,
        actualBytes: bytes.byteLength,
        expectedBytes,
      }),
    );
  }
  const out = new Float64Array(expectedCount);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let prev = -Infinity;
  for (let i = 0; i < expectedCount; i += 1) {
    const t = view.getFloat64(i * 8, true);
    if (!Number.isFinite(t)) {
      throw new OswfError(
        "oswf_invalid_manifest",
        `Explicit time axis "${streamPath}" contains non-finite value at sample ${i}.`,
        JSON.stringify({ streamPath, sampleIndex: i }),
      );
    }
    if (i > 0 && t < prev) {
      throw new OswfError(
        "oswf_invalid_manifest",
        `Explicit time axis "${streamPath}" is non-monotonic at sample ${i} (${t} < ${prev}).`,
        JSON.stringify({ streamPath, sampleIndex: i, prev, current: t }),
      );
    }
    prev = t;
    out[i] = t;
  }
  return out;
}

function buildUniformTimestamps(
  axis: Extract<OswfManifestTimeAxis, { kind: "uniform" }>,
): TimestampArray {
  const { t0, dt, sampleCount } = axis;
  const maxMag =
    sampleCount > 0
      ? Math.max(Math.abs(t0), Math.abs(t0 + (sampleCount - 1) * dt))
      : 0;
  // Promote to Float64Array whenever f32 ULP rounding would collapse adjacent steps.
  const useFloat64 = sampleCount > 1 && maxMag > 0 && dt < maxMag * 1e-6;
  const out: TimestampArray = useFloat64
    ? new Float64Array(sampleCount)
    : new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    out[i] = t0 + i * dt;
  }
  return out;
}

function decodeOverloadFlags(
  bytes: Uint8Array,
  expectedCount: number,
  streamPath: string,
): { flags: Uint8Array; count: number } {
  if (bytes.byteLength !== expectedCount) {
    throw new OswfError(
      "oswf_invalid_manifest",
      `Overload stream "${streamPath}" length (${bytes.byteLength}) does not match sampleCount (${expectedCount}).`,
      JSON.stringify({
        streamPath,
        actualBytes: bytes.byteLength,
        expectedCount,
      }),
    );
  }
  const flags = new Uint8Array(expectedCount);
  let count = 0;
  for (let i = 0; i < expectedCount; i += 1) {
    const code = bytes[i]!;
    if (code > 2) {
      throw new OswfError(
        "oswf_invalid_manifest",
        `Invalid overload code ${code} in "${streamPath}" at sample ${i} (expected 0, 1, or 2).`,
        JSON.stringify({ streamPath, sampleIndex: i, code }),
      );
    }
    flags[i] = code;
    if (code !== 0) count += 1;
  }
  return { flags, count };
}

function nominalDeltaT(timestamps: TimestampArray): number {
  if (timestamps.length < 2) return 1;
  for (let i = 1; i < timestamps.length; i += 1) {
    const diff = timestamps[i]! - timestamps[i - 1]!;
    if (diff > 0 && Number.isFinite(diff)) return diff;
  }
  const span = timestamps[timestamps.length - 1]! - timestamps[0]!;
  return span > 0 ? span / (timestamps.length - 1) : 1;
}

function countNonFiniteSamples(data: Float32Array): number {
  let count = 0;
  for (let i = 0; i < data.length; i += 1) {
    if (!Number.isFinite(data[i]!)) count += 1;
  }
  return count;
}

interface ManifestCaptureBody {
  capture: OswfManifestCapture;
  channels: OswfManifestChannel[];
  derivedChannels?: OswfManifestDerivedChannel[];
  provenance?: OswfManifestProvenance;
  userEdits?: CaptureUserEdits;
}

function decodeCaptureBody(
  body: ManifestCaptureBody,
  files: Map<string, Uint8Array>,
): ParsedCapture {
  let timestamps: TimestampArray;
  if (body.capture.timeAxis.kind === "explicit") {
    const axis = body.capture.timeAxis;
    const axisBytes = files.get(axis.stream);
    if (!axisBytes) {
      throw new OswfError(
        "oswf_invalid_manifest",
        `Missing explicit time axis stream "${axis.stream}".`,
      );
    }
    timestamps = decodeExplicitTimeAxisF64(
      axisBytes,
      axis.sampleCount,
      axis.stream,
    );
  } else {
    timestamps = buildUniformTimestamps(body.capture.timeAxis);
  }

  const defaultDeltaT =
    body.capture.timeAxis.kind === "uniform"
      ? body.capture.timeAxis.dt
      : nominalDeltaT(timestamps);

  const channels: WaveformChannel[] = [];
  const channelInfos: ChannelInfo[] = [];

  for (const ch of body.channels) {
    const dataBytes = files.get(ch.dataStream);
    if (!dataBytes) {
      throw new OswfError(
        "oswf_invalid_manifest",
        `Missing channel sample stream "${ch.dataStream}" for channel "${ch.id}".`,
      );
    }
    const data = decodeFloat32Le(dataBytes, ch.sampleCount, ch.dataStream);

    let overloadFlags: Uint8Array | undefined;
    let overloadCount = ch.overloadCount ?? 0;
    if (ch.overloadStream) {
      const ovBytes = files.get(ch.overloadStream);
      if (!ovBytes) {
        throw new OswfError(
          "oswf_invalid_manifest",
          `Missing overload stream "${ch.overloadStream}" for channel "${ch.id}".`,
        );
      }
      const decoded = decodeOverloadFlags(
        ovBytes,
        ch.sampleCount,
        ch.overloadStream,
      );
      if (decoded.count > 0) {
        overloadFlags = decoded.flags;
      }
      overloadCount = decoded.count;
    }

    const saturatedSamples = Math.max(
      overloadCount,
      countNonFiniteSamples(data),
    );
    const channelDeltaT = ch.deltaT ?? defaultDeltaT;

    channels.push({
      id: ch.id,
      name: ch.name,
      label: ch.label,
      derived: ch.kind === "derived",
      kind: ch.kind,
      data,
      ...(overloadFlags ? { overloadFlags } : {}),
    });

    channelInfos.push({
      id: ch.id,
      name: ch.name,
      label: ch.label,
      derived: ch.kind === "derived",
      kind: ch.kind,
      samples: ch.sampleCount,
      deltaT: channelDeltaT,
      ...(ch.unit !== undefined ? { unit: ch.unit } : {}),
      ...(ch.perDivisionValue !== undefined
        ? { perDiv: ch.perDivisionValue }
        : {}),
      ...(ch.verticalWindow !== undefined
        ? {
            windowMin: ch.verticalWindow.min,
            windowMax: ch.verticalWindow.max,
          }
        : {}),
      ...(saturatedSamples > 0 ? { saturatedSamples } : {}),
      ...(overloadCount > 0 ? { overloadCount } : {}),
    });
  }

  const derivedChannels: DerivedChannelView[] = [];
  for (const d of body.derivedChannels ?? []) {
    const dataBytes = files.get(d.dataStream);
    if (!dataBytes) {
      throw new OswfError(
        "oswf_invalid_manifest",
        `Missing derived channel stream "${d.dataStream}" for "${d.label}".`,
      );
    }
    const data = decodeFloat32Le(dataBytes, d.sampleCount, d.dataStream);
    const samplesKnown = d.sampleCount > 0 || d.deltaT !== undefined;
    derivedChannels.push({
      label: d.label,
      recordLabel: d.recordLabel,
      sourceChannels: [...d.sourceChannels],
      samples: samplesKnown ? d.sampleCount : undefined,
      deltaT: d.deltaT,
      data,
    });
    channelInfos.push({
      id: d.id,
      name: d.label,
      label: d.label,
      derived: true,
      kind: "derived",
      samples: d.sampleCount,
      deltaT: d.deltaT ?? 0,
      saturatedSamples: countNonFiniteSamples(data),
    });
  }

  const firstPhysical = channelInfos.find((info) => !info.derived);
  const prov = body.provenance;
  const legacyTimestamp14 =
    typeof prov?.sourceMetadata?.timestamp14 === "string" &&
    /^\d{14}$/.test(prov.sourceMetadata.timestamp14)
      ? prov.sourceMetadata.timestamp14
      : undefined;
  const legacyFlavor: DescriptorFlavor | undefined =
    prov?.flavor === "empirical" || prov?.flavor === "synthetic"
      ? prov.flavor
      : undefined;

  const metadata: CaptureMetadata = {
    capturedAt: body.capture.capturedAt ?? null,
    ...(body.capture.title !== undefined ? { title: body.capture.title } : {}),
    timeAxis: manifestTimeAxisToSpec(body.capture.timeAxis),
    ...(body.capture.scope !== undefined
      ? { scopeHints: body.capture.scope }
      : {}),
    ...(prov !== undefined ? { provenance: prov } : {}),
    samples: firstPhysical?.samples ?? timestamps.length,
    deltaT: firstPhysical?.deltaT ?? defaultDeltaT,
    channels: channelInfos,
    ...(prov?.sourceFormat === "fluke-fvf" && prov.version !== undefined
      ? { version: prov.version }
      : {}),
    ...(legacyFlavor !== undefined ? { flavor: legacyFlavor } : {}),
    ...(body.capture.scope?.timebaseRaw !== undefined
      ? { timebaseRaw: body.capture.scope.timebaseRaw }
      : {}),
    ...(body.capture.scope?.secondsPerDiv !== undefined
      ? { secondsPerDiv: body.capture.scope.secondsPerDiv }
      : {}),
    ...(legacyTimestamp14 !== undefined
      ? { timestamp14: legacyTimestamp14 }
      : {}),
  };

  return {
    timestamps,
    channels,
    derivedChannels,
    warnings: prov?.warnings ?? [],
    metadata,
    userEdits: body.userEdits ?? {},
  };
}

/** Decodes an untrusted `.oswf` ZIP32 `ArrayBuffer` into a normalized `ParsedCapture`. */
export async function decodeOswf(buffer: ArrayBuffer): Promise<ParsedCapture> {
  const files = await readZip(buffer);
  const manifestBytes = files.get("manifest.json");
  if (!manifestBytes) {
    throw new OswfError(
      "oswf_invalid_manifest",
      'Archive is missing required "manifest.json".',
    );
  }

  let rawManifest: unknown;
  try {
    const text = utf8Decoder.decode(manifestBytes);
    rawManifest = JSON.parse(text);
  } catch (err) {
    throw new OswfError(
      "oswf_invalid_manifest",
      "manifest.json is not valid UTF-8 JSON.",
      JSON.stringify({
        reason: err instanceof Error ? err.message : String(err),
      }),
    );
  }

  const manifest = validateManifest(rawManifest);
  const primary = decodeCaptureBody(manifest, files);

  const annotations: CaptureBookmark[] | undefined =
    manifest.annotations !== undefined
      ? sortBookmarks(
          manifest.annotations.map((item) => ({
            id: item.id,
            sampleIndex: item.sampleIndex,
            time:
              item.time !== undefined
                ? item.time
                : resolveBookmarkTime(primary.timestamps, item.sampleIndex),
            ...(item.label !== undefined ? { label: item.label } : {}),
            ...(item.note !== undefined ? { note: item.note } : {}),
            ...(item.channelId !== undefined
              ? { channelId: item.channelId }
              : {}),
            ...(item.createdAt !== undefined
              ? { createdAt: item.createdAt }
              : {}),
            ...(item.updatedAt !== undefined
              ? { updatedAt: item.updatedAt }
              : {}),
          })),
        )
      : undefined;

  let bundledReference: BundledReferenceCapture | undefined;
  if (manifest.reference) {
    const refCapture = decodeCaptureBody(manifest.reference, files);
    bundledReference = {
      capture: refCapture,
      ...(manifest.reference.fileName !== undefined
        ? { fileName: manifest.reference.fileName }
        : {}),
      timeSlipSamples: manifest.reference.timeSlipSamples,
    };
  }

  return {
    ...primary,
    ...(annotations !== undefined ? { annotations } : {}),
    ...(manifest.workspace !== undefined
      ? { workspace: manifest.workspace }
      : {}),
    ...(bundledReference !== undefined ? { bundledReference } : {}),
  };
}
