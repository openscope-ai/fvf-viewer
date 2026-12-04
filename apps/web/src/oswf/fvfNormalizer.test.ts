/**
 * Unit tests for vendor-neutral capture normalization & Fluke adapter
 * (`src/capture/fvfNormalizer.ts`, `src/components/banner/metadataModel.ts`).
 */

import { describe, expect, it } from "vitest";
import {
  SATURATED_HIGH_RAIL,
  SATURATED_LOW_RAILS,
} from "../capture/channelUnits";
import {
  flukeTimestamp14ToIso,
  formatNormalizedCaptureTimestamp,
  inferOverloadFlags,
  parseFlukeTimestamp14,
  resolveCaptureIdentityTimestamp,
} from "../capture/fvfNormalizer";
import { formatCaptureTimestamp } from "../components/banner/metadataModel";

describe("fvfNormalizer (issue #378)", () => {
  it("parses HHMMSSYYYYMMDD timestamps accurately and rejects invalid dates", () => {
    expect(parseFlukeTimestamp14("12304520260912")).toEqual({
      year: "2026",
      month: "09",
      day: "12",
      hour: "12",
      minute: "30",
      second: "45",
    });
    expect(flukeTimestamp14ToIso("12304520260912")).toBe("2026-09-12T12:30:45");
    expect(parseFlukeTimestamp14("12000020260230")).toBeNull();
    expect(flukeTimestamp14ToIso("")).toBeNull();
  });

  it("formats both ISO-8601 and legacy HHMMSSYYYYMMDD timestamps consistently", () => {
    expect(formatNormalizedCaptureTimestamp("2026-12-04T09:15:30")).toBe(
      "2026-12-04 09:15:30",
    );
    expect(formatNormalizedCaptureTimestamp("2026-12-04T09:15:30Z")).toBe(
      "2026-12-04 09:15:30",
    );
    expect(formatNormalizedCaptureTimestamp(null, "12304520260912")).toBe(
      "2026-09-12 12:30:45",
    );
    expect(formatNormalizedCaptureTimestamp(null, "")).toBe("Not recorded");

    // 1-arg and 2-arg metadataModel facade parity
    expect(formatCaptureTimestamp("12304520260912")).toBe(
      "2026-09-12 12:30:45",
    );
    expect(formatCaptureTimestamp("2026-12-04T09:15:30")).toBe(
      "2026-12-04 09:15:30",
    );
  });

  it("prefers legacy timestamp14 for capture identity key parity, falling back to capturedAt", () => {
    expect(
      resolveCaptureIdentityTimestamp({
        timestamp14: "12304520260912",
        capturedAt: "2026-09-12T12:30:45",
      }),
    ).toBe("12304520260912");

    expect(
      resolveCaptureIdentityTimestamp({
        capturedAt: "2026-12-04T09:00:00Z",
      }),
    ).toBe("2026-12-04T09:00:00Z");

    expect(
      resolveCaptureIdentityTimestamp({
        capturedAt: null,
        timestamp14: "",
      }),
    ).toBeNull();
  });

  it("derives compact overload polarity flags and omits them when overload count is zero", () => {
    const clean = inferOverloadFlags(
      new Int32Array([0, 10, -10]),
      new Float32Array([0, 1, -1]),
    );
    expect(clean.overloadCount).toBe(0);
    expect(clean.overloadFlags).toBeUndefined();

    const saturated = inferOverloadFlags(
      new Int32Array([
        0,
        SATURATED_HIGH_RAIL,
        SATURATED_LOW_RAILS[0]!,
        SATURATED_LOW_RAILS[1]!,
      ]),
      new Float32Array([1, Number.NaN, Number.NaN, Number.NaN]),
    );
    expect(saturated.overloadCount).toBe(3);
    expect(Array.from(saturated.overloadFlags!)).toEqual([0, 1, 2, 2]);
  });
});
