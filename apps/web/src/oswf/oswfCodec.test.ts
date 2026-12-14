/**
 * Unit conformance tests for `.oswf` v1 codec (`encode.ts`, `decode.ts`,
 * `detect.ts`, `schema.ts`):
 * - All accepted synthetic `.fvf` fixtures round-trip losslessly through
 *   `parse_capture` -> `assembleCapture` -> `encodeOswf` -> `decodeOswf`.
 * - Non-destructive fidelity: Physical Values (`NaN` at overload indices),
 *   Overload Sample polarity (`1`/`2`), Derived Channels, provenance, and
 *   reversible `userEdits` (`channelNames`, `channelInvert`).
 * - External `.oswf` features: arbitrary channel IDs, omitted scope hints &
 *   vertical windows, explicit `f64` time axes, SemVer `1.9.3` forward compat.
 * - Security & error taxonomy: corrupt zips, malformed manifests, invalid
 *   streams, unsupported major versions (`2.0.0`, `0.9.0`), cap violations.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import init, { parse_capture } from "@fvf/fvf-wasm";
import {
  SATURATED_HIGH_RAIL,
  SATURATED_LOW_RAILS,
  buildDisplayData,
} from "../capture/channelUnits";
import { normalizeFvfParseResult } from "../capture/fvfNormalizer";
import type { ParsedCapture } from "../types/capture";
import { assembleCapture } from "../workers/capturePayload";
import { decodeOswf } from "./decode";
import { detectCaptureFormat } from "./detect";
import { encodeOswf } from "./encode";
import { OswfError, OSWF_MAX_CHANNELS } from "./schema";
import { createZip, readZip } from "./zip";

const wasmBytes = new Uint8Array(
  readFileSync(
    fileURLToPath(
      new URL(
        "../../../../crates/fvf-wasm/pkg/fvf_wasm_bg.wasm",
        import.meta.url,
      ),
    ),
  ),
);

const fixturesDir = fileURLToPath(
  new URL("../../../../crates/fvf-wasm/tests/fixtures", import.meta.url),
);

interface ManifestFixture {
  file: string;
  expected: { outcome: string };
}

const manifest = JSON.parse(
  readFileSync(`${fixturesDir}/manifest.json`, "utf8"),
) as { fixtures: ManifestFixture[] };

const engine = init(wasmBytes);
const enc = new TextEncoder();

async function parseFvfFixture(file: string): Promise<ParsedCapture> {
  const bytes = new Uint8Array(readFileSync(`${fixturesDir}/${file}`));
  const { memory } = await engine;
  const { capture } = assembleCapture(memory, parse_capture(bytes));
  return capture;
}

describe(".oswf v1 codec conformance", () => {
  it("detects .oswf ZIP vs .fvf purely by signature bytes regardless of filename", async () => {
    const fvfBytes = readFileSync(
      `${fixturesDir}/synthetic/accepted-en-4ch-10000-10ms-div.fvf.bin`,
    );
    const fvfCopy = fvfBytes.buffer.slice(
      fvfBytes.byteOffset,
      fvfBytes.byteOffset + fvfBytes.byteLength,
    );
    expect(detectCaptureFormat(fvfCopy)).toBe("fvf");

    const parsed = await parseFvfFixture(
      "synthetic/accepted-en-4ch-10000-10ms-div.fvf.bin",
    );
    const oswfBuf = await encodeOswf(parsed);
    expect(detectCaptureFormat(oswfBuf)).toBe("oswf");

    const emptyZip = await createZip([]);
    expect(detectCaptureFormat(emptyZip)).toBe("oswf");
  });

  it("round-trips every accepted synthetic .fvf fixture losslessly with provenance & reversible userEdits", async () => {
    const accepted = manifest.fixtures.filter(
      (f) => f.expected.outcome === "accepted",
    );
    expect(accepted.length).toBeGreaterThan(0);

    for (const fixture of accepted) {
      const original = await parseFvfFixture(fixture.file);
      const userEdits = {
        channelNames: original.channels[0]
          ? { [original.channels[0].name]: "Custom Bench Rail" }
          : undefined,
        channelInvert: original.channels[0]
          ? { [original.channels[0].name]: true }
          : undefined,
      };

      const oswfBuf = await encodeOswf(original, userEdits, {
        originalFileName: fixture.file,
      });
      const archiveFiles = await readZip(oswfBuf);
      expect(archiveFiles.has("manifest.json")).toBe(true);

      const roundTripped = await decodeOswf(oswfBuf);
      expect(roundTripped.channels.length).toBe(original.channels.length);
      expect(roundTripped.derivedChannels.length).toBe(
        original.derivedChannels.length,
      );
      expect(roundTripped.timestamps.length).toBe(original.timestamps.length);
      expect(roundTripped.metadata.provenance?.sourceFormat).toBe("fluke-fvf");
      expect(roundTripped.metadata.provenance?.originalFileName).toBe(
        fixture.file,
      );
      expect(roundTripped.userEdits).toEqual({
        ...(userEdits.channelNames
          ? { channelNames: userEdits.channelNames }
          : {}),
        ...(userEdits.channelInvert
          ? { channelInvert: userEdits.channelInvert }
          : {}),
      });

      // Exact physical Float32 values untouched (no baked invert / gain!)
      for (let c = 0; c < original.channels.length; c += 1) {
        const origCh = original.channels[c]!;
        const rtCh = roundTripped.channels[c]!;
        expect(rtCh.name).toBe(origCh.name);
        expect(rtCh.label).toBe(origCh.label);
        expect(rtCh.data.length).toBe(origCh.data.length);
        let mismatchIndex = -1;
        for (let i = 0; i < origCh.data.length; i += 1) {
          const expected = origCh.data[i]!;
          const actual = rtCh.data[i]!;
          const matches = Number.isNaN(expected)
            ? Number.isNaN(actual)
            : Object.is(actual, expected);
          if (!matches) {
            mismatchIndex = i;
            break;
          }
        }
        const formatSample = (v: number | undefined): string =>
          Object.is(v, -0) ? "-0" : String(v);
        expect(
          mismatchIndex,
          `${fixture.file} channel ${origCh.name}: sample mismatch at index ${mismatchIndex} (expected ${formatSample(origCh.data[mismatchIndex])}, actual ${formatSample(rtCh.data[mismatchIndex])})`,
        ).toBe(-1);
        // Overload stream omitted when channel had 0 overload samples
        if (!origCh.overloadFlags) {
          expect(rtCh.overloadFlags).toBeUndefined();
          expect(archiveFiles.has(`data/ch-${c}.overload.u8`)).toBe(false);
        }
      }

      // Live capture buffers remain non-detached after encode
      expect(original.timestamps.byteLength).toBeGreaterThan(0);
    }
  });

  it("preserves high/low overload polarity without corrupting physical NaN samples", async () => {
    const normalized = normalizeFvfParseResult({
      timestamps: new Float32Array([0, 0.001, 0.002, 0.003]),
      channels: [
        {
          name: "A",
          label: "Input A",
          derived: false,
          data: new Float32Array([1.25, Number.NaN, Number.NaN, -2.5]),
          rawCounts: new Int32Array([
            100,
            SATURATED_HIGH_RAIL,
            SATURATED_LOW_RAILS[0]!,
            -200,
          ]),
        },
      ],
      derivedChannels: [
        {
          label: "Mathematik A",
          recordLabel: "Mathematik A-B",
          sourceChannels: ["A", "B"],
          samples: 4,
          deltaT: 0.001,
          data: new Float32Array([0.5, 1.0, 1.5, 2.0]),
        },
      ],
      warnings: [],
      metadata: {
        version: 1,
        flavor: "empirical",
        timebaseRaw: "1 ms/Div",
        secondsPerDiv: 0.001,
        timestamp14: "12304520260912",
        samples: 4,
        deltaT: 0.001,
        channels: [
          {
            name: "A",
            label: "Input A",
            derived: false,
            samples: 4,
            deltaT: 0.001,
            unit: "V",
            perDiv: 5,
            windowMin: -10,
            windowMax: 10,
            saturatedSamples: 2,
          },
          {
            name: "Mathematik A",
            label: "Mathematik A",
            derived: true,
            samples: 4,
            deltaT: 0.001,
          },
        ],
      },
    });

    const oswfBuf = await encodeOswf(normalized, {
      channelNames: { A: "High Voltage Bus" },
      channelInvert: { A: true },
    });
    const decoded = await decodeOswf(oswfBuf);

    const ch = decoded.channels[0]!;
    expect(Number.isNaN(ch.data[1]!)).toBe(true);
    expect(Number.isNaN(ch.data[2]!)).toBe(true);
    expect(ch.data[0]).toBe(1.25);
    expect(ch.data[3]).toBe(-2.5);
    expect(Array.from(ch.overloadFlags!)).toEqual([0, 1, 2, 0]);
    expect(decoded.derivedChannels[0]?.recordLabel).toBe("Mathematik A-B");
    expect(Array.from(decoded.derivedChannels[0]!.data)).toEqual([
      0.5, 1, 1.5, 2,
    ]);

    // Display clipping reproduces rail saturation visually from overloadFlags + verticalWindow
    const info = decoded.metadata.channels[0]!;
    const display = buildDisplayData(
      ch.data,
      undefined,
      info.windowMin,
      info.windowMax,
      ch.overloadFlags,
    );
    expect(Array.from(display)).toEqual([1.25, 10, -10, -2.5]);
  });

  it("decodes external .oswf archives with arbitrary channel IDs, omitted scope hints, explicit f64 time axes, and 1.9.3 unknown fields", async () => {
    const tAxis = new Float64Array([
      1000.0000001, 1000.0000002, 1000.00000035, 1000.0000005,
    ]);
    const tBytes = new Uint8Array(tAxis.length * 8);
    const tv = new DataView(tBytes.buffer);
    tAxis.forEach((v, i) => tv.setFloat64(i * 8, v, true));

    const ch1 = new Float32Array([3.3, 3.31, 3.29, 3.3]);
    const ch1Bytes = new Uint8Array(ch1.length * 4);
    const cv = new DataView(ch1Bytes.buffer);
    ch1.forEach((v, i) => cv.setFloat32(i * 4, v, true));

    const manifestObj = {
      format: "oswf",
      schemaVersion: "1.9.3",
      unknownTopLevelField: { hello: "world" },
      capture: {
        capturedAt: "2026-12-04T15:00:00Z",
        timeAxis: {
          kind: "explicit",
          sampleCount: 4,
          stream: "data/time.f64",
          encoding: "f64le",
          unit: "s",
          futureAxisHint: true,
        },
        futureCaptureField: 42,
      },
      channels: [
        {
          id: "V_BUS",
          kind: "analog",
          unit: "V",
          sampleCount: 4,
          dataStream: "data/vbus.f32",
          encoding: "f32le",
          futureChannelNote: "ignored on 1.x reader",
        },
      ],
      workspace: {
        viewport: { x: { min: 0, max: 1 } },
        futureWorkspaceField: true,
      },
      futureExtension: { customTag: "v1.9" },
      annotations: [
        {
          id: "a1",
          sampleIndex: 1,
          time: 1000.0000002,
          label: "spike",
          futureAnnotationField: true,
        },
      ],
      math: [{ id: "m1", expr: "V_BUS * 2" }],
    };

    const buf = await createZip([
      {
        name: "manifest.json",
        data: enc.encode(JSON.stringify(manifestObj)),
      },
      { name: "data/time.f64", data: tBytes },
      { name: "data/vbus.f32", data: ch1Bytes },
    ]);

    const decoded = await decodeOswf(buf);
    expect(decoded.timestamps).toBeInstanceOf(Float64Array);
    expect(decoded.timestamps[0]).toBe(1000.0000001);
    expect(decoded.timestamps[2]).toBe(1000.00000035);
    expect(decoded.channels[0]?.id).toBe("V_BUS");
    expect(decoded.channels[0]?.name).toBe("V_BUS");
    expect(decoded.metadata.scopeHints).toBeUndefined();
    expect(decoded.metadata.channels[0]?.windowMin).toBeUndefined();
    expect(decoded.metadata.channels[0]?.windowMax).toBeUndefined();
    expect(decoded.annotations).toEqual([
      {
        id: "a1",
        sampleIndex: 1,
        time: 1000.0000002,
        label: "spike",
      },
    ]);
  });

  it("rejects unsupported major schemaVersion, malformed manifests, non-monotonic time axes, invalid overloads, and channel cap violations", async () => {
    const chBytes = new Uint8Array(8); // 2 f32s
    const baseManifest = {
      format: "oswf",
      schemaVersion: "1.0.0",
      capture: {
        timeAxis: {
          kind: "uniform",
          t0: 0,
          dt: 1e-3,
          sampleCount: 2,
          unit: "s",
        },
      },
      channels: [
        {
          id: "CH1",
          kind: "analog",
          sampleCount: 2,
          dataStream: "data/ch-0.f32",
          encoding: "f32le",
        },
      ],
    };

    for (const version of ["2.0.0", "0.9.0"]) {
      const bad = await createZip([
        {
          name: "manifest.json",
          data: enc.encode(
            JSON.stringify({ ...baseManifest, schemaVersion: version }),
          ),
        },
        { name: "data/ch-0.f32", data: chBytes },
      ]);
      await expect(decodeOswf(bad)).rejects.toMatchObject({
        code: "oswf_unsupported_version",
      } satisfies Partial<OswfError>);
    }

    // Wrong stream byte length
    const wrongLen = await createZip([
      { name: "manifest.json", data: enc.encode(JSON.stringify(baseManifest)) },
      { name: "data/ch-0.f32", data: new Uint8Array(12) },
    ]);
    await expect(decodeOswf(wrongLen)).rejects.toMatchObject({
      code: "oswf_invalid_manifest",
    });

    // Invalid overload code > 2
    const badOv = await createZip([
      {
        name: "manifest.json",
        data: enc.encode(
          JSON.stringify({
            ...baseManifest,
            channels: [
              {
                ...baseManifest.channels[0],
                overloadStream: "data/ch-0.overload.u8",
              },
            ],
          }),
        ),
      },
      { name: "data/ch-0.f32", data: chBytes },
      { name: "data/ch-0.overload.u8", data: new Uint8Array([0, 3]) },
    ]);
    await expect(decodeOswf(badOv)).rejects.toMatchObject({
      code: "oswf_invalid_manifest",
    });

    // Non-monotonic explicit f64 time axis
    const badTimeBytes = new Uint8Array(16);
    const tv = new DataView(badTimeBytes.buffer);
    tv.setFloat64(0, 1.0, true);
    tv.setFloat64(8, 0.5, true);
    const badTime = await createZip([
      {
        name: "manifest.json",
        data: enc.encode(
          JSON.stringify({
            ...baseManifest,
            capture: {
              timeAxis: {
                kind: "explicit",
                sampleCount: 2,
                stream: "data/time.f64",
                encoding: "f64le",
                unit: "s",
              },
            },
          }),
        ),
      },
      { name: "data/time.f64", data: badTimeBytes },
      { name: "data/ch-0.f32", data: chBytes },
    ]);
    await expect(decodeOswf(badTime)).rejects.toMatchObject({
      code: "oswf_invalid_manifest",
    });

    // Too many channels (> OSWF_MAX_CHANNELS)
    const tooManyChannels = Array.from(
      { length: OSWF_MAX_CHANNELS + 1 },
      (_, idx) => ({
        id: `C${idx}`,
        kind: "analog",
        sampleCount: 2,
        dataStream: "data/ch-0.f32",
        encoding: "f32le",
      }),
    );
    const capArchive = await createZip([
      {
        name: "manifest.json",
        data: enc.encode(
          JSON.stringify({ ...baseManifest, channels: tooManyChannels }),
        ),
      },
      { name: "data/ch-0.f32", data: chBytes },
    ]);
    await expect(decodeOswf(capArchive)).rejects.toMatchObject({
      code: "oswf_security_violation",
    });
  });

  it("encodes manifest.annotations with schemaVersion 1.1.0 when non-empty and 1.0.0 when empty", async () => {
    const capture: ParsedCapture = {
      timestamps: new Float32Array([0, 0.001, 0.002, 0.003]),
      channels: [
        {
          id: "A",
          name: "A",
          label: "Input A",
          derived: false,
          kind: "analog",
          data: new Float32Array([0, 1, 2, 3]),
        },
        {
          id: "B",
          name: "B",
          label: "Input B",
          derived: false,
          kind: "analog",
          data: new Float32Array([3, 2, 1, 0]),
        },
      ],
      derivedChannels: [],
      warnings: [],
      metadata: {
        samples: 4,
        deltaT: 0.001,
        channels: [
          {
            name: "A",
            label: "Input A",
            derived: false,
            samples: 4,
            deltaT: 0.001,
            unit: "V",
          },
          {
            name: "B",
            label: "Input B",
            derived: false,
            samples: 4,
            deltaT: 0.001,
            unit: "V",
          },
        ],
      },
    };

    const emptyBuf = await encodeOswf(capture);
    const emptyFiles = await readZip(emptyBuf);
    const emptyManifest = JSON.parse(
      new TextDecoder().decode(emptyFiles.get("manifest.json")!),
    );
    expect(emptyManifest.schemaVersion).toBe("1.0.0");
    expect(emptyManifest.annotations).toBeUndefined();

    const emptyDecoded = await decodeOswf(emptyBuf);
    expect(emptyDecoded.annotations).toBeUndefined();

    const annotatedBuf = await encodeOswf(capture, undefined, {
      annotations: [
        {
          id: "bm-2",
          sampleIndex: 2,
          time: 0.002,
          label: "Ring peak",
          note: "Line 1\nLine 2",
          channelId: "B",
          createdAt: "2026-12-11T10:00:00.000Z",
          updatedAt: "2026-12-11T10:05:00.000Z",
        },
        {
          id: "bm-1",
          sampleIndex: 1,
          time: 0.001,
        },
      ],
    });

    const annotatedFiles = await readZip(annotatedBuf);
    const annotatedManifest = JSON.parse(
      new TextDecoder().decode(annotatedFiles.get("manifest.json")!),
    );
    expect(annotatedManifest.schemaVersion).toBe("1.1.0");
    expect(annotatedManifest.annotations).toHaveLength(2);

    const decoded = await decodeOswf(annotatedBuf);
    expect(decoded.annotations).toHaveLength(2);
    expect(decoded.annotations?.[0]).toMatchObject({
      id: "bm-1",
      sampleIndex: 1,
    });
    expect(decoded.annotations?.[1]).toMatchObject({
      id: "bm-2",
      sampleIndex: 2,
      label: "Ring peak",
      note: "Line 1\nLine 2",
      channelId: "B",
    });

    // Explicitly passing empty annotations[] must override stale capture.annotations
    // and downgrade schemaVersion back to 1.0.0 without resurrecting deleted entries.
    const clearedBuf = await encodeOswf(decoded, undefined, {
      annotations: [],
    });
    const clearedFiles = await readZip(clearedBuf);
    const clearedManifest = JSON.parse(
      new TextDecoder().decode(clearedFiles.get("manifest.json")!),
    );
    expect(clearedManifest.schemaVersion).toBe("1.0.0");
    expect(clearedManifest.annotations).toBeUndefined();
    const clearedDecoded = await decodeOswf(clearedBuf);
    expect(clearedDecoded.annotations).toBeUndefined();
  });

  it("falls back unknown annotation channelId to All and rejects invalid/out-of-range manifest.annotations with oswf_invalid_manifest", async () => {
    const chBytes = new Uint8Array(16); // 4 f32s
    const baseManifest = {
      format: "oswf",
      schemaVersion: "1.1.0",
      capture: {
        timeAxis: {
          kind: "uniform",
          t0: 0,
          dt: 1e-3,
          sampleCount: 4,
          unit: "s",
        },
      },
      channels: [
        {
          id: "A",
          name: "A",
          kind: "analog",
          sampleCount: 4,
          dataStream: "data/ch-0.f32",
          encoding: "f32le",
        },
      ],
    };

    // Unknown channelId falls back gracefully to All (omitted channelId)
    const unknownChBuf = await createZip([
      {
        name: "manifest.json",
        data: enc.encode(
          JSON.stringify({
            ...baseManifest,
            annotations: [
              {
                id: "bm-x",
                sampleIndex: 2,
                time: 0.002,
                channelId: "Z_MISSING",
              },
            ],
          }),
        ),
      },
      { name: "data/ch-0.f32", data: chBytes },
    ]);
    const decodedFallback = await decodeOswf(unknownChBuf);
    expect(decodedFallback.annotations).toEqual([
      { id: "bm-x", sampleIndex: 2, time: 0.002 },
    ]);

    const invalidCases: unknown[] = [
      "not-an-array",
      [{ id: "", sampleIndex: 0, time: 0 }],
      [
        { id: "dup", sampleIndex: 0, time: 0 },
        { id: "dup", sampleIndex: 1, time: 0.001 },
      ],
      [{ id: "neg", sampleIndex: -1, time: 0 }],
      [{ id: "oob", sampleIndex: 4, time: 0 }],
      [{ id: "float", sampleIndex: 1.5, time: 0 }],
      [{ id: "bad-time", sampleIndex: 0, time: null }],
      [{ id: "long-label", sampleIndex: 0, time: 0, label: "x".repeat(65) }],
      [{ id: "long-note", sampleIndex: 0, time: 0, note: "n".repeat(2001) }],
      Array.from({ length: 101 }, (_, idx) => ({
        id: `bm-${idx}`,
        sampleIndex: 0,
        time: 0,
      })),
    ];

    for (const annotations of invalidCases) {
      const badBuf = await createZip([
        {
          name: "manifest.json",
          data: enc.encode(JSON.stringify({ ...baseManifest, annotations })),
        },
        { name: "data/ch-0.f32", data: chBytes },
      ]);
      await expect(decodeOswf(badBuf)).rejects.toMatchObject({
        code: "oswf_invalid_manifest",
      });
    }
  });
});

describe(".oswf v1.2 workspace & comparison conformance (#290)", () => {
  async function loadHelpers() {
    const [schema, encodeMod, decodeMod, zipMod] = await Promise.all([
      import("./schema"),
      import("./encode"),
      import("./decode"),
      import("./zip"),
    ]);
    return { ...schema, ...encodeMod, ...decodeMod, ...zipMod };
  }

  function makeTestCapture(
    namePrefix: string,
    channelNames: readonly string[],
    sampleCount: number,
    dt: number,
  ) {
    const timestamps = new Float32Array(sampleCount);
    for (let i = 0; i < sampleCount; i += 1) {
      timestamps[i] = i * dt;
    }
    const channels = channelNames.map((chName, idx) => {
      const data = new Float32Array(sampleCount);
      for (let i = 0; i < sampleCount; i += 1) {
        data[i] = Math.sin(i * 0.4 + idx) * (idx + 1);
      }
      return {
        id: chName,
        name: chName,
        label: `Input ${chName}`,
        derived: false,
        kind: "analog" as const,
        data,
      };
    });
    return {
      timestamps,
      channels,
      derivedChannels: [],
      warnings: [],
      metadata: {
        capturedAt: "2026-12-14T10:00:00Z",
        timeAxis: {
          kind: "uniform" as const,
          t0: 0,
          dt,
          sampleCount,
          unit: "s" as const,
        },
        samples: sampleCount,
        deltaT: dt,
        channels: channelNames.map((chName) => ({
          id: chName,
          name: chName,
          label: `Input ${chName}`,
          derived: false,
          kind: "analog" as const,
          samples: sampleCount,
          deltaT: dt,
          unit: "V",
        })),
        provenance: {
          sourceFormat: "fluke-fvf" as const,
          originalFileName: `${namePrefix}.fvf`,
        },
      },
    };
  }

  it("round-trips v1.2.0 workspace, bundledReference, timeSlipSamples, and annotations without detaching live buffers", async () => {
    const { OSWF_SCHEMA_VERSION_WORKSPACE, encodeOswf, decodeOswf, readZip } =
      await loadHelpers();

    const primary = makeTestCapture("primary", ["A", "B"], 16, 0.001);
    const refCap = makeTestCapture("baseline", ["A", "B"], 12, 0.002);

    const workspace = {
      viewport: {
        x: { min: 0.002, max: 0.011 },
        y: {
          A: { min: -1.5, max: 1.5 },
          B: { min: -3, max: 3 },
          "Ref-A": { min: -2, max: 2 },
        },
      },
      activeChannels: ["A", "B"],
      refActiveChannels: ["Ref-A"],
      selectedChannel: "B",
      solo: { key: "A", savedActive: ["A", "B"] },
      stackMode: false,
      laneWeights: { A: 2, B: 1 },
      channelTransforms: {
        B: { yScalePercent: 200, offset: 0.25 },
        "Ref-A": { offset: -0.5 },
      },
      cursors: {
        c1Active: true,
        c2Active: true,
        selectedCursor: "C2" as const,
        c1SampleIndex: 3,
        c2SampleIndex: 9,
        y1Active: true,
        y2Active: false,
        selectedYCursor: "Y1" as const,
        y1Value: 0.75,
        y2Value: null,
        boundChannel: "B",
        deltaLocked: true,
        bindings: { C1: "A" as const, C2: "B" as const },
        timeUnit: "ms" as const,
        frequencyUnit: "kHz" as const,
        voltageUnit: "mV" as const,
        lineStyles: { C1: "dashed" as const, C2: "dotted" as const },
        findFeatures: { C1: "falling" as const, C2: "peak" as const },
      },
      measurements: {
        open: true,
        gatingMode: "full" as const,
        showStats: true,
      },
    };

    const bytes = await encodeOswf(
      primary,
      { channelNames: { A: "V_BUS" }, channelInvert: { A: true } },
      {
        originalFileName: "primary.fvf",
        annotations: [
          {
            id: "bm-1",
            sampleIndex: 5,
            time: 0.005,
            label: "Trigger knee",
            channelId: "A",
          },
        ],
        workspace,
        reference: {
          capture: refCap,
          fileName: "baseline.fvf",
          userEdits: {
            channelNames: { A: "Ref Bus" },
            channelInvert: { B: true },
          },
          timeSlipSamples: -4,
        },
      },
    );

    // Live TypedArrays must stay attached after encoding.
    expect(primary.timestamps.byteLength).toBe(16 * 4);
    expect(primary.channels[0]!.data.byteLength).toBe(16 * 4);
    expect(refCap.timestamps.byteLength).toBe(12 * 4);
    expect(refCap.channels[0]!.data.byteLength).toBe(12 * 4);

    const zipEntries = await readZip(bytes);
    expect([...zipEntries.keys()].some((k) => k.startsWith("data/ref/"))).toBe(
      true,
    );
    const manifest = JSON.parse(
      new TextDecoder().decode(zipEntries.get("manifest.json")!),
    );
    expect(manifest.schemaVersion).toBe(OSWF_SCHEMA_VERSION_WORKSPACE);
    expect(manifest.reference.timeSlipSamples).toBe(-4);
    expect(manifest.reference.fileName).toBe("baseline.fvf");

    const decoded = await decodeOswf(bytes);
    expect(decoded.workspace).toEqual(workspace);
    expect(decoded.annotations).toHaveLength(1);
    expect(decoded.annotations?.[0]?.label).toBe("Trigger knee");
    expect(decoded.userEdits).toEqual({
      channelNames: { A: "V_BUS" },
      channelInvert: { A: true },
    });

    expect(decoded.bundledReference).toBeDefined();
    expect(decoded.bundledReference?.fileName).toBe("baseline.fvf");
    expect(decoded.bundledReference?.timeSlipSamples).toBe(-4);
    expect(decoded.bundledReference?.capture.channels).toHaveLength(2);
    expect(decoded.bundledReference?.capture.userEdits).toEqual({
      channelNames: { A: "Ref Bus" },
      channelInvert: { B: true },
    });
    expect(decoded.bundledReference?.capture.workspace).toBeUndefined();
    expect(decoded.bundledReference?.capture.bundledReference).toBeUndefined();
    expect(decoded.bundledReference?.capture.annotations).toBeUndefined();
  });

  it("emits 1.0.0 without workspace/annotations/reference and 1.1.0 with annotations only", async () => {
    const {
      OSWF_SCHEMA_VERSION,
      OSWF_SCHEMA_VERSION_ANNOTATIONS,
      OSWF_SCHEMA_VERSION_WORKSPACE,
      encodeOswf,
      readZip,
    } = await loadHelpers();
    const cap = makeTestCapture("cap", ["A"], 8, 0.001);

    const dataOnlyZip = await readZip(await encodeOswf(cap, {}));
    const dataOnlyManifest = JSON.parse(
      new TextDecoder().decode(dataOnlyZip.get("manifest.json")!),
    );
    expect(dataOnlyManifest.schemaVersion).toBe(OSWF_SCHEMA_VERSION);
    expect(dataOnlyManifest.workspace).toBeUndefined();
    expect(dataOnlyManifest.reference).toBeUndefined();

    const annOnlyZip = await readZip(
      await encodeOswf(
        cap,
        {},
        { annotations: [{ id: "b1", sampleIndex: 2, time: 0.002 }] },
      ),
    );
    const annOnlyManifest = JSON.parse(
      new TextDecoder().decode(annOnlyZip.get("manifest.json")!),
    );
    expect(annOnlyManifest.schemaVersion).toBe(OSWF_SCHEMA_VERSION_ANNOTATIONS);

    const wsOnlyZip = await readZip(
      await encodeOswf(
        cap,
        {},
        { workspace: { stackMode: false, activeChannels: ["A"] } },
      ),
    );
    const wsOnlyManifest = JSON.parse(
      new TextDecoder().decode(wsOnlyZip.get("manifest.json")!),
    );
    expect(wsOnlyManifest.schemaVersion).toBe(OSWF_SCHEMA_VERSION_WORKSPACE);
  });

  it("rejects malformed workspace or reference sections, nested reference payloads, and stream collisions", async () => {
    const { OswfError, encodeOswf, decodeOswf, readZip, createZip } =
      await loadHelpers();
    const primary = makeTestCapture("prim", ["A"], 6, 0.001);
    const refCap = makeTestCapture("ref", ["A"], 6, 0.001);

    const validBytes = await encodeOswf(
      primary,
      {},
      {
        workspace: { activeChannels: ["A"] },
        reference: { capture: refCap, fileName: "ref.fvf", timeSlipSamples: 2 },
      },
    );
    const baseFiles = await readZip(validBytes);
    const baseManifest = JSON.parse(
      new TextDecoder().decode(baseFiles.get("manifest.json")!),
    );

    const repackWith = async (
      mutator: (m: Record<string, unknown>) => void,
    ): Promise<ArrayBuffer> => {
      const cloned = structuredClone(baseManifest) as Record<string, unknown>;
      mutator(cloned);
      const entries = [...baseFiles.entries()].map(([name, data]) => ({
        name,
        data:
          name === "manifest.json"
            ? new TextEncoder().encode(JSON.stringify(cloned))
            : data,
        compression: "store" as const,
      }));
      return createZip(entries);
    };

    const badWorkspace = await repackWith((m) => {
      m.workspace = "not-an-object";
    });
    await expect(decodeOswf(badWorkspace)).rejects.toMatchObject({
      name: "OswfError",
      code: "oswf_invalid_manifest",
    });

    const badStackMode = await repackWith((m) => {
      (m.workspace as Record<string, unknown>).stackMode = "true";
    });
    await expect(decodeOswf(badStackMode)).rejects.toBeInstanceOf(OswfError);

    const badTimeSlip = await repackWith((m) => {
      (m.reference as Record<string, unknown>).timeSlipSamples = "two";
    });
    await expect(decodeOswf(badTimeSlip)).rejects.toMatchObject({
      code: "oswf_invalid_manifest",
    });

    const nestedWorkspace = await repackWith((m) => {
      (m.reference as Record<string, unknown>).workspace = {};
    });
    await expect(decodeOswf(nestedWorkspace)).rejects.toMatchObject({
      code: "oswf_invalid_manifest",
    });

    const nestedReference = await repackWith((m) => {
      (m.reference as Record<string, unknown>).reference = {};
    });
    await expect(decodeOswf(nestedReference)).rejects.toMatchObject({
      code: "oswf_invalid_manifest",
    });

    const withRefAnnotations = await repackWith((m) => {
      (m.reference as Record<string, unknown>).annotations = [
        { id: "nested-bm", sampleIndex: 1, time: 0.001 },
      ];
    });
    const decodedRefWithAnn = await decodeOswf(withRefAnnotations);
    expect(
      decodedRefWithAnn.bundledReference?.capture.annotations,
    ).toBeUndefined();

    const collidingStream = await repackWith((m) => {
      const ref = m.reference as { channels: Array<{ dataStream: string }> };
      const primCh = (m.channels as Array<{ dataStream: string }>)[0]!;
      ref.channels[0]!.dataStream = primCh.dataStream;
    });
    await expect(decodeOswf(collidingStream)).rejects.toMatchObject({
      code: "oswf_invalid_manifest",
    });
  });

  it("enforces OSWF_MAX_CHANNELS across combined primary and reference channels", async () => {
    const {
      OSWF_MAX_CHANNELS,
      OSWF_SCHEMA_VERSION_WORKSPACE,
      decodeOswf,
      createZip,
    } = await loadHelpers();

    const makeChannel = (idx: number, prefix: string) => ({
      id: `C${idx}`,
      name: `C${idx}`,
      label: `Ch ${idx}`,
      kind: "analog",
      unit: "V",
      sampleCount: 4,
      deltaT: 0.001,
      dataStream: `${prefix}/ch${idx}.f32`,
      encoding: "f32le",
    });

    const primaryCount = Math.floor(OSWF_MAX_CHANNELS / 2) + 1;
    const refCount = OSWF_MAX_CHANNELS - primaryCount + 1;
    const manifest = {
      format: "oswf",
      schemaVersion: OSWF_SCHEMA_VERSION_WORKSPACE,
      capture: {
        timeAxis: { kind: "uniform", t0: 0, dt: 0.001, sampleCount: 4 },
      },
      channels: Array.from({ length: primaryCount }, (_, i) =>
        makeChannel(i, "data"),
      ),
      reference: {
        timeSlipSamples: 0,
        capture: {
          timeAxis: { kind: "uniform", t0: 0, dt: 0.001, sampleCount: 4 },
        },
        channels: Array.from({ length: refCount }, (_, i) =>
          makeChannel(i, "data/ref"),
        ),
      },
    };

    const buf = await createZip([
      {
        name: "manifest.json",
        data: new TextEncoder().encode(JSON.stringify(manifest)),
        compression: "store",
      },
    ]);
    await expect(decodeOswf(buf)).rejects.toMatchObject({
      code: "oswf_security_violation",
    });
  });
});
