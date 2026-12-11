import { describe, expect, it } from "vitest";
import {
  SATURATED_HIGH_RAIL,
  SATURATED_LOW_RAIL_ALT,
  SATURATED_LOW_RAIL_MIN,
} from "./channelUnits";
import {
  inferOverloadFlags,
  normalizeFvfParseResult,
  type RawFvfMetadataInput,
} from "./fvfNormalizer";

function makeMetadata(saturatedSamples?: number): RawFvfMetadataInput {
  return {
    version: 1,
    flavor: "synthetic",
    timebaseRaw: "10 ms/Div",
    secondsPerDiv: 0.01,
    timestamp14: "12000020261211",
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
        ...(saturatedSamples !== undefined ? { saturatedSamples } : {}),
      },
    ],
  };
}

describe("fvfNormalizer overload inference (#386)", () => {
  it("short-circuits inferOverloadFlags when metadata.channels[idx].saturatedSamples === 0", () => {
    // Include a sentinel saturated raw count while saturatedSamples === 0:
    // proves the fast path skips scanning rawCounts entirely.
    const result = normalizeFvfParseResult({
      timestamps: new Float32Array([0, 0.001, 0.002, 0.003]),
      channels: [
        {
          name: "A",
          label: "Input A",
          derived: false,
          data: new Float32Array([0, 1, 2, 3]),
          rawCounts: new Int32Array([0, SATURATED_HIGH_RAIL, 200, 300]),
        },
      ],
      derivedChannels: [],
      warnings: [],
      metadata: makeMetadata(0),
    });

    expect(result.channels[0]?.overloadFlags).toBeUndefined();
    expect(result.metadata.channels[0]?.overloadCount).toBeUndefined();
    expect(result.metadata.channels[0]?.saturatedSamples).toBe(0);
  });

  it("scans rawCounts and populates high/low overload flags when saturatedSamples > 0", () => {
    const result = normalizeFvfParseResult({
      timestamps: new Float32Array([0, 0.001, 0.002, 0.003]),
      channels: [
        {
          name: "A",
          label: "Input A",
          derived: false,
          data: new Float32Array([1, Number.NaN, Number.NaN, Number.NaN]),
          rawCounts: new Int32Array([
            100,
            SATURATED_HIGH_RAIL,
            SATURATED_LOW_RAIL_MIN,
            SATURATED_LOW_RAIL_ALT,
          ]),
        },
      ],
      derivedChannels: [],
      warnings: [],
      metadata: makeMetadata(3),
    });

    expect(Array.from(result.channels[0]?.overloadFlags ?? [])).toEqual([
      0, 1, 2, 2,
    ]);
    expect(result.metadata.channels[0]?.overloadCount).toBe(3);
  });

  it("preserves rawCounts scan when saturatedSamples is undefined", () => {
    const result = normalizeFvfParseResult({
      timestamps: new Float32Array([0, 0.001, 0.002, 0.003]),
      channels: [
        {
          name: "A",
          label: "Input A",
          derived: false,
          data: new Float32Array([0, Number.NaN, 2, Number.NaN]),
          rawCounts: new Int32Array([
            10,
            SATURATED_HIGH_RAIL,
            20,
            SATURATED_LOW_RAIL_ALT,
          ]),
        },
      ],
      derivedChannels: [],
      warnings: [],
      metadata: makeMetadata(undefined),
    });

    expect(Array.from(result.channels[0]?.overloadFlags ?? [])).toEqual([
      0, 1, 0, 2,
    ]);
    expect(result.metadata.channels[0]?.overloadCount).toBe(2);
  });

  it("uses pre-populated overloadFlags and counts non-zero entries accurately", () => {
    const precomputed = new Uint8Array([0, 1, 0, 2]);
    const result = normalizeFvfParseResult({
      timestamps: new Float32Array([0, 0.001, 0.002, 0.003]),
      channels: [
        {
          name: "A",
          label: "Input A",
          derived: false,
          data: new Float32Array([0, Number.NaN, 1, Number.NaN]),
          overloadFlags: precomputed,
        },
      ],
      derivedChannels: [],
      warnings: [],
      metadata: makeMetadata(0),
    });

    expect(result.channels[0]?.overloadFlags).toBe(precomputed);
    expect(result.metadata.channels[0]?.overloadCount).toBe(2);
  });

  it("inferOverloadFlags omits overloadFlags when zero rails saturate", () => {
    const inferred = inferOverloadFlags(
      new Int32Array([-10, 0, 10]),
      new Float32Array([-1, 0, 1]),
    );
    expect(inferred.overloadFlags).toBeUndefined();
    expect(inferred.overloadCount).toBe(0);
  });
});
