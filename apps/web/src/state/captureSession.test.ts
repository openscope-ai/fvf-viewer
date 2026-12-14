import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ParsedCapture } from "../types/capture";
import { useBadgePopoverStore } from "../components/toolbar/badgeConfig/anchoredPopover";
import { useCaptureStore } from "./captureStore";
import { useChannelDisplayStore } from "./channelDisplayStore";
import { useChannelNamesStore } from "./channelNamesStore";
import { computeDefaultSampleIndices, useCursorStore } from "./cursorStore";
import { useLaneLayoutStore } from "./laneLayoutStore";
import { useReferenceStore } from "./referenceStore";
import { useViewportStore } from "./viewportStore";
import { useZoomHistoryStore } from "./zoomHistoryStore";
import { useBookmarksStore } from "./bookmarksStore";
import { BOOKMARKS_STORAGE_KEY } from "../capture/bookmarks";
import {
  beginPrimaryIngestion,
  CaptureSession,
  clearReference,
  clearSolo,
  ingestPrimary,
  ingestReference,
  resetSession,
  resetView,
  returnToLanding,
  toggleSolo,
} from "./captureSession";

const parseCaptureBuffer = vi.hoisted(() => vi.fn());
const resampleToGrid = vi.hoisted(() => vi.fn());

vi.mock("../workers/workerClient", () => ({
  ParseWorkerError: class ParseWorkerError extends Error {
    code: string;
    details: string;
    constructor(code: string, message: string, details = "") {
      super(message);
      this.code = code;
      this.details = details;
    }
  },
  parseCaptureBuffer,
  resampleToGrid,
}));

function stubStorage(): Map<string, string> {
  const backing = new Map<string, string>();
  (
    globalThis as unknown as {
      window: {
        localStorage: {
          getItem: (key: string) => string | null;
          setItem: (key: string, value: string) => void;
          removeItem: (key: string) => void;
        };
      };
    }
  ).window = {
    localStorage: {
      getItem: (key) => backing.get(key) ?? null,
      setItem: (key, value) => void backing.set(key, value),
      removeItem: (key) => void backing.delete(key),
    },
  };
  return backing;
}

function makeCapture(
  names: string[],
  samples: number,
  timestamp14 = "20260101120000",
): ParsedCapture {
  const channels = names.map((name) => ({
    name,
    label: `Input ${name}`,
    derived: false,
    data: Float32Array.from({ length: samples }, (_, i) => i),
  }));
  return {
    metadata: {
      version: 1,
      flavor: "synthetic",
      timebaseRaw: "1 ms/Div",
      secondsPerDiv: 1e-3,
      timestamp14,
      samples,
      deltaT: 1e-3,
      channels: channels.map((c) => ({
        name: c.name,
        label: c.label,
        derived: false,
        samples,
        deltaT: 1e-3,
        unit: "V",
      })),
    },
    channels,
    derivedChannels: [],
    warnings: [],
    timestamps: Float32Array.from({ length: samples }, (_, i) => i * 1e-3),
  };
}

describe("CaptureSession coordinator (issue #357)", () => {
  beforeEach(() => {
    stubStorage();
    parseCaptureBuffer.mockReset();
    resampleToGrid.mockReset();
    resetSession();
  });

  it("exposes all lifecycle transitions on CaptureSession", () => {
    expect(CaptureSession.ingestPrimary).toBe(ingestPrimary);
    expect(CaptureSession.ingestReference).toBe(ingestReference);
    expect(CaptureSession.clearReference).toBe(clearReference);
    expect(CaptureSession.resetView).toBe(resetView);
    expect(CaptureSession.returnToLanding).toBe(returnToLanding);
    expect(CaptureSession.resetSession).toBe(resetSession);
    expect(CaptureSession.toggleSolo).toBe(toggleSolo);
    expect(CaptureSession.clearSolo).toBe(clearSolo);
  });

  it("ingestPrimary updates per-file keys, initializes cursors/selection, resets zoom history, and drops prior comparison & solo", async () => {
    const primary1 = makeCapture(["A", "B"], 100, "20260101120000");
    const ref1 = makeCapture(["A"], 100, "20260101130000");
    const primary2 = makeCapture(["C", "D"], 200, "20260102120000");

    parseCaptureBuffer.mockResolvedValueOnce(primary1);
    await ingestPrimary(new ArrayBuffer(8), "file1.fvf");

    expect(useCaptureStore.getState().capture).toBe(primary1);
    expect(useChannelNamesStore.getState().fileKey).toBe(
      "file1.fvf::20260101120000",
    );
    expect(useLaneLayoutStore.getState().fileKey).toBe(
      "file1.fvf::20260101120000",
    );
    expect(useChannelDisplayStore.getState().fileKey).toBe(
      "file1.fvf::20260101120000",
    );
    expect(useViewportStore.getState().selectedChannel).toBe("A");
    expect(useCursorStore.getState().c1SampleIndex).toBe(
      computeDefaultSampleIndices(100).c1Index,
    );
    expect(useCursorStore.getState().c2SampleIndex).toBe(
      computeDefaultSampleIndices(100).c2Index,
    );

    // Load a reference capture, push zoom history, solo A, and add ref lane weight.
    parseCaptureBuffer.mockResolvedValueOnce(ref1);
    resampleToGrid.mockResolvedValueOnce(new Float32Array(100));
    await ingestReference(new ArrayBuffer(8), "ref1.fvf");
    useLaneLayoutStore.getState().setWeights({ A: 1.5, "Ref-A": 2.0 });
    useZoomHistoryStore.getState().push({ x: { min: 0, max: 0.05 }, y: {} });
    useZoomHistoryStore.getState().push({ x: { min: 0.01, max: 0.03 }, y: {} });
    toggleSolo("A");
    expect(useViewportStore.getState().activeChannels).toEqual(["A"]);
    expect(useReferenceStore.getState().capture).toBe(ref1);
    expect(useZoomHistoryStore.getState().canGoBack).toBe(true);

    // Replacing File 1 atomically clears reference, solo, zoom history, and updates keys + selection.
    parseCaptureBuffer.mockResolvedValueOnce(primary2);
    await ingestPrimary(new ArrayBuffer(8), "file2.fvf");

    expect(useCaptureStore.getState().capture).toBe(primary2);
    expect(useReferenceStore.getState().capture).toBeNull();
    expect(useChannelNamesStore.getState().refFileKey).toBeNull();
    expect(useChannelDisplayStore.getState().solo).toBeNull();
    expect(useViewportStore.getState().activeChannels).toEqual([
      "A",
      "B",
      "C",
      "D",
    ]);
    expect(useViewportStore.getState().selectedChannel).toBe("C");
    expect(useCursorStore.getState().c1SampleIndex).toBe(
      computeDefaultSampleIndices(200).c1Index,
    );
    expect(useCursorStore.getState().c2SampleIndex).toBe(
      computeDefaultSampleIndices(200).c2Index,
    );
    expect(useZoomHistoryStore.getState().canGoBack).toBe(false);
    expect(useChannelNamesStore.getState().fileKey).toBe(
      "file2.fvf::20260102120000",
    );
    expect(useLaneLayoutStore.getState().fileKey).toBe(
      "file2.fvf::20260102120000",
    );
    expect(useChannelDisplayStore.getState().fileKey).toBe(
      "file2.fvf::20260102120000",
    );
  });

  it("ingestReference sets refFileKey and clears stale Ref-* display transforms", async () => {
    const primary = makeCapture(["A", "B"], 50);
    const ref = makeCapture(["A", "B"], 50, "20260105090000");

    parseCaptureBuffer.mockResolvedValueOnce(primary);
    await ingestPrimary(new ArrayBuffer(8), "primary.fvf");

    useChannelDisplayStore.getState().setYScale("A", 150);
    useChannelDisplayStore.getState().setYScale("Ref-A", 200);

    parseCaptureBuffer.mockResolvedValueOnce(ref);
    resampleToGrid.mockResolvedValue(new Float32Array(50));
    await ingestReference(new ArrayBuffer(8), "compare.fvf");

    expect(useReferenceStore.getState().capture).toBe(ref);
    expect(useChannelNamesStore.getState().refFileKey).toBe(
      "compare.fvf::20260105090000",
    );
    expect(useChannelDisplayStore.getState().keyConfigs.A?.yScalePercent).toBe(
      150,
    );
    expect(
      useChannelDisplayStore.getState().keyConfigs["Ref-A"],
    ).toBeUndefined();
  });

  it("clearReference closes open Ref-* popover, clears ref store/transforms/key, and drops Ref-* lane weights", async () => {
    const primary = makeCapture(["A", "B"], 50);
    const ref = makeCapture(["A"], 50, "20260105090000");

    parseCaptureBuffer.mockResolvedValueOnce(primary);
    await ingestPrimary(new ArrayBuffer(8), "primary.fvf");
    parseCaptureBuffer.mockResolvedValueOnce(ref);
    resampleToGrid.mockResolvedValueOnce(new Float32Array(50));
    await ingestReference(new ArrayBuffer(8), "compare.fvf");

    useBadgePopoverStore.getState().setOpen("channel:Ref-A");
    useChannelDisplayStore.getState().setYScale("A", 150);
    useChannelDisplayStore.getState().setYScale("Ref-A", 200);
    useLaneLayoutStore.getState().setWeights({ A: 1.5, "Ref-A": 2.0 });

    clearReference();

    expect(useBadgePopoverStore.getState().openKey).toBeNull();
    expect(useReferenceStore.getState().capture).toBeNull();
    expect(useChannelNamesStore.getState().refFileKey).toBeNull();
    expect(
      useChannelDisplayStore.getState().keyConfigs["Ref-A"],
    ).toBeUndefined();
    expect(useChannelDisplayStore.getState().keyConfigs.A?.yScalePercent).toBe(
      150,
    );
    expect(useLaneLayoutStore.getState().weights).toEqual({ A: 1.5 });
  });

  it("toggleSolo and clearSolo coordinate both primary and reference visibility", async () => {
    const primary = makeCapture(["A", "B"], 50);
    const ref = makeCapture(["A", "B"], 50, "20260105090000");

    parseCaptureBuffer.mockResolvedValueOnce(primary);
    await ingestPrimary(new ArrayBuffer(8), "primary.fvf");
    parseCaptureBuffer.mockResolvedValueOnce(ref);
    resampleToGrid.mockResolvedValue(new Float32Array(50));
    await ingestReference(new ArrayBuffer(8), "compare.fvf");

    toggleSolo("Ref-B");
    expect(useReferenceStore.getState().refActiveChannels).toEqual(["Ref-B"]);
    expect(useChannelDisplayStore.getState().solo).toEqual({
      key: "Ref-B",
      savedActive: ["Ref-A", "Ref-B"],
    });

    clearSolo();
    expect(useReferenceStore.getState().refActiveChannels).toEqual([
      "Ref-A",
      "Ref-B",
    ]);
    expect(useChannelDisplayStore.getState().solo).toBeNull();
  });

  it("resetView restores transforms, solo, channels, time slip, stack weights, and requests fit", async () => {
    const primary = makeCapture(["A", "B"], 50);
    const ref = makeCapture(["A", "B"], 50, "20260105090000");

    parseCaptureBuffer.mockResolvedValueOnce(primary);
    await ingestPrimary(new ArrayBuffer(8), "primary.fvf");
    parseCaptureBuffer.mockResolvedValueOnce(ref);
    resampleToGrid.mockResolvedValue(new Float32Array(50));
    await ingestReference(new ArrayBuffer(8), "compare.fvf");

    useChannelDisplayStore.getState().setYScale("A", 200);
    useChannelDisplayStore.getState().setStackMode(true);
    useLaneLayoutStore.getState().setWeights({ A: 2.0, B: 0.5 });
    useReferenceStore.getState().setTimeSlip(12);
    useReferenceStore.getState().setRefActiveChannels(["Ref-A"]);
    toggleSolo("A");
    const fitBefore = useViewportStore.getState().fitRequest;

    resetView();

    expect(useChannelDisplayStore.getState().keyConfigs).toEqual({});
    expect(useChannelDisplayStore.getState().solo).toBeNull();
    expect(useChannelDisplayStore.getState().stackMode).toBe(true);
    expect(useViewportStore.getState().activeChannels).toEqual(["A", "B"]);
    expect(useReferenceStore.getState().timeSlipSamples).toBe(0);
    expect(useReferenceStore.getState().refActiveChannels).toEqual([
      "Ref-A",
      "Ref-B",
    ]);
    expect(useLaneLayoutStore.getState().weights).toEqual({});
    expect(useViewportStore.getState().fitRequest).toBe(fitBefore + 1);
  });

  it("returnToLanding clears capture, comparison, viewport, cursors, zoom history, solo, and per-file keys", async () => {
    const primary = makeCapture(["A", "B"], 50);
    const ref = makeCapture(["A"], 50, "20260105090000");

    parseCaptureBuffer.mockResolvedValueOnce(primary);
    await ingestPrimary(new ArrayBuffer(8), "primary.fvf");
    parseCaptureBuffer.mockResolvedValueOnce(ref);
    resampleToGrid.mockResolvedValueOnce(new Float32Array(50));
    await ingestReference(new ArrayBuffer(8), "compare.fvf");

    useCursorStore.getState().toggleCursor("C1", 10);
    useZoomHistoryStore.getState().push({ x: { min: 0, max: 0.02 }, y: {} });
    useZoomHistoryStore
      .getState()
      .push({ x: { min: 0.005, max: 0.015 }, y: {} });
    toggleSolo("A");

    returnToLanding();

    expect(useCaptureStore.getState().capture).toBeNull();
    expect(useReferenceStore.getState().capture).toBeNull();
    expect(useCursorStore.getState().c1Active).toBe(false);
    expect(useZoomHistoryStore.getState().canGoBack).toBe(false);
    expect(useChannelDisplayStore.getState().solo).toBeNull();
    expect(useChannelNamesStore.getState().fileKey).toBeNull();
    expect(useLaneLayoutStore.getState().fileKey).toBeNull();
    expect(useChannelDisplayStore.getState().fileKey).toBeNull();
  });

  it("resetSession resets all session stores to clean defaults", async () => {
    const primary = makeCapture(["A", "B"], 50);
    parseCaptureBuffer.mockResolvedValueOnce(primary);
    await ingestPrimary(new ArrayBuffer(8), "primary.fvf");

    useChannelDisplayStore.getState().setYScale("A", 180);
    useChannelDisplayStore.getState().setStackMode(false);
    useBadgePopoverStore.getState().setOpen("channel:A");
    useCursorStore.getState().toggleCursor("C1", 5);

    resetSession();

    expect(useCaptureStore.getState().capture).toBeNull();
    expect(useReferenceStore.getState().capture).toBeNull();
    expect(useViewportStore.getState().activeChannels).toEqual([
      "A",
      "B",
      "C",
      "D",
    ]);
    expect(useCursorStore.getState().c1Active).toBe(false);
    expect(useZoomHistoryStore.getState().canGoBack).toBe(false);
    expect(useChannelDisplayStore.getState().keyConfigs).toEqual({});
    expect(useChannelDisplayStore.getState().stackMode).toBe(true);
    expect(useChannelDisplayStore.getState().solo).toBeNull();
    expect(useChannelNamesStore.getState().fileKey).toBeNull();
    expect(useLaneLayoutStore.getState().fileKey).toBeNull();
    expect(useBadgePopoverStore.getState().openKey).toBeNull();
  });

  it("failed ingestPrimary clears prior reference, solo, Ref transforms/weights, and per-file keys", async () => {
    const primary = makeCapture(["A", "B"], 50, "20260101120000");
    const ref = makeCapture(["A"], 50, "20260101130000");

    parseCaptureBuffer.mockResolvedValueOnce(primary);
    await ingestPrimary(new ArrayBuffer(8), "file1.fvf");
    parseCaptureBuffer.mockResolvedValueOnce(ref);
    resampleToGrid.mockResolvedValueOnce(new Float32Array(50));
    await ingestReference(new ArrayBuffer(8), "ref1.fvf");

    useChannelDisplayStore.getState().setYScale("Ref-A", 200);
    useLaneLayoutStore.getState().setWeights({ A: 1.5, "Ref-A": 2.0 });
    toggleSolo("A");

    parseCaptureBuffer.mockRejectedValueOnce(new Error("corrupt file"));
    await ingestPrimary(new ArrayBuffer(8), "broken.fvf");

    expect(useCaptureStore.getState().parseState).toBe("error");
    expect(useCaptureStore.getState().capture).toBeNull();
    expect(useReferenceStore.getState().capture).toBeNull();
    expect(useChannelNamesStore.getState().fileKey).toBeNull();
    expect(useChannelNamesStore.getState().refFileKey).toBeNull();
    expect(useLaneLayoutStore.getState().fileKey).toBeNull();
    expect(useLaneLayoutStore.getState().weights).toEqual({});
    expect(useChannelDisplayStore.getState().fileKey).toBeNull();
    expect(useChannelDisplayStore.getState().solo).toBeNull();
    expect(
      useChannelDisplayStore.getState().keyConfigs["Ref-A"],
    ).toBeUndefined();
    expect(useViewportStore.getState().activeChannels).toEqual([
      "A",
      "B",
      "C",
      "D",
    ]);
  });

  it("stale ticket in ingestPrimary does not clobber a newer primary load", async () => {
    const primaryNew = makeCapture(["C", "D"], 80, "20260109100000");

    const staleTicket = beginPrimaryIngestion("slow.fvf");
    const freshTicket = beginPrimaryIngestion("fast.fvf");

    parseCaptureBuffer.mockResolvedValueOnce(primaryNew);
    await ingestPrimary(new ArrayBuffer(8), "fast.fvf", freshTicket);

    // Late arrival for staleTicket must be ignored completely.
    await ingestPrimary(new ArrayBuffer(8), "slow.fvf", staleTicket);

    expect(useCaptureStore.getState().capture).toBe(primaryNew);
    expect(useChannelNamesStore.getState().fileKey).toBe(
      "fast.fvf::20260109100000",
    );
  });

  it("failed ingestReference leaves primary capture intact and records reference error", async () => {
    const primary = makeCapture(["A", "B"], 50, "20260101120000");
    parseCaptureBuffer.mockResolvedValueOnce(primary);
    await ingestPrimary(new ArrayBuffer(8), "file1.fvf");

    parseCaptureBuffer.mockRejectedValueOnce(new Error("bad compare"));
    await ingestReference(new ArrayBuffer(8), "bad-ref.fvf");

    expect(useCaptureStore.getState().capture).toBe(primary);
    expect(useReferenceStore.getState().parseState).toBe("error");
    expect(useReferenceStore.getState().capture).toBeNull();
    expect(useChannelNamesStore.getState().refFileKey).toBeNull();
  });

  it("manages bookmark lifecycle: Reset View preserves, .oswf Primary overrides & syncs, Reference ignores, capture switch swaps", async () => {
    const backing = stubStorage();
    const fvfCapture = makeCapture(["A", "B"], 50, "20260101120000");
    parseCaptureBuffer.mockResolvedValueOnce(fvfCapture);
    await ingestPrimary(new ArrayBuffer(8), "primary.fvf");

    const created = useBookmarksStore.getState().addBookmark({
      sampleIndex: 10,
      time: 0.01,
      label: "Local bm",
      channelId: "A",
    });
    expect(created).not.toBeNull();
    expect(useBookmarksStore.getState().bookmarks).toHaveLength(1);

    // Reset View preserves bookmarks.
    resetView();
    expect(useBookmarksStore.getState().bookmarks).toHaveLength(1);
    expect(useBookmarksStore.getState().bookmarks[0]?.label).toBe("Local bm");

    // Reference .oswf annotations are ignored and Primary bookmarks stay untouched.
    const refWithAnnotations: ParsedCapture = {
      ...makeCapture(["A"], 50, "20260101130000"),
      annotations: [
        { id: "ref-bm", sampleIndex: 5, time: 0.005, label: "Ref" },
      ],
    };
    parseCaptureBuffer.mockResolvedValueOnce(refWithAnnotations);
    resampleToGrid.mockResolvedValueOnce(new Float32Array(50));
    await ingestReference(new ArrayBuffer(8), "ref.oswf");
    expect(useBookmarksStore.getState().bookmarks).toHaveLength(1);
    expect(useBookmarksStore.getState().bookmarks[0]?.label).toBe("Local bm");

    // Opening an .oswf as Primary with embedded annotations takes precedence and syncs localStorage.
    const oswfPrimary: ParsedCapture = {
      ...makeCapture(["A", "B"], 50, "20260101120000"),
      annotations: [
        { id: "oswf-bm", sampleIndex: 25, time: 0.025, label: "From OSWF" },
      ],
    };
    parseCaptureBuffer.mockResolvedValueOnce(oswfPrimary);
    await ingestPrimary(new ArrayBuffer(8), "primary.fvf");
    expect(useBookmarksStore.getState().bookmarks).toHaveLength(1);
    expect(useBookmarksStore.getState().bookmarks[0]?.id).toBe("oswf-bm");

    // Returning to landing clears in-memory bookmarks while keeping persisted storage.
    returnToLanding();
    expect(useBookmarksStore.getState().bookmarks).toEqual([]);
    expect(backing.get(BOOKMARKS_STORAGE_KEY)).toContain("From OSWF");

    // Reopening capture without embedded annotations restores persisted bookmarks.
    parseCaptureBuffer.mockResolvedValueOnce(fvfCapture);
    await ingestPrimary(new ArrayBuffer(8), "primary.fvf");
    expect(useBookmarksStore.getState().bookmarks).toHaveLength(1);
    expect(useBookmarksStore.getState().bookmarks[0]?.label).toBe("From OSWF");
  });
});

describe("CaptureSession #290 workspace, comparison bundling, AC4 isolation & local continuity", () => {
  async function loadDeps() {
    const [
      sessionMod,
      captureStoreMod,
      referenceStoreMod,
      viewportStoreMod,
      channelDisplayMod,
      channelNamesMod,
      laneLayoutMod,
      cursorStoreMod,
      cursorDisplayMod,
      measurementsMod,
      bookmarksMod,
      themeMod,
      paletteMod,
      readoutMod,
      zoomHistoryMod,
      csvExportMod,
      pngExportMod,
      oswfExportMod,
      storageMod,
      recentDbMod,
      localSessionMod,
      workerClientMod,
    ] = await Promise.all([
      import("./captureSession"),
      import("./captureStore"),
      import("./referenceStore"),
      import("./viewportStore"),
      import("./channelDisplayStore"),
      import("./channelNamesStore"),
      import("./laneLayoutStore"),
      import("./cursorStore"),
      import("./cursorDisplayStore"),
      import("./measurementsStore"),
      import("./bookmarksStore"),
      import("./themeStore"),
      import("./paletteStore"),
      import("./readoutCardStore"),
      import("./zoomHistoryStore"),
      import("./csvExportStore"),
      import("./pngExportStore"),
      import("./oswfExportStore"),
      import("./storage"),
      import("./recentCapturesDb"),
      import("./localSessionStore"),
      import("../workers/workerClient"),
    ]);
    return {
      ...sessionMod,
      ...captureStoreMod,
      ...referenceStoreMod,
      ...viewportStoreMod,
      ...channelDisplayMod,
      ...channelNamesMod,
      ...laneLayoutMod,
      ...cursorStoreMod,
      ...cursorDisplayMod,
      ...measurementsMod,
      ...bookmarksMod,
      ...themeMod,
      ...paletteMod,
      ...readoutMod,
      ...zoomHistoryMod,
      ...csvExportMod,
      ...pngExportMod,
      ...oswfExportMod,
      ...storageMod,
      ...recentDbMod,
      ...localSessionMod,
      ...workerClientMod,
    };
  }

  function makeCapture(
    name: string,
    opts?: {
      sampleCount?: number;
      dt?: number;
      withWorkspace?: boolean;
      withRef?: boolean;
    },
  ) {
    const sampleCount = opts?.sampleCount ?? 20;
    const dt = opts?.dt ?? 0.001;
    const timestamps = new Float32Array(sampleCount);
    for (let i = 0; i < sampleCount; i += 1) {
      timestamps[i] = i * dt;
    }
    const channels = (["A", "B", "C"] as const).map((ch, idx) => {
      const data = new Float32Array(sampleCount);
      for (let i = 0; i < sampleCount; i += 1) {
        data[i] = Math.sin(i * 0.25 + idx) * (idx + 1);
      }
      return {
        id: ch,
        name: ch,
        label: `Input ${ch}`,
        derived: false,
        kind: "analog" as const,
        data,
      };
    });
    const base = {
      timestamps,
      channels,
      derivedChannels: [],
      warnings: [],
      metadata: {
        capturedAt: `2026-12-14T11:00:0${name.length % 10}Z`,
        timeAxis: {
          kind: "uniform" as const,
          t0: 0,
          dt,
          sampleCount,
          unit: "s" as const,
        },
        samples: sampleCount,
        deltaT: dt,
        channels: channels.map((ch) => ({
          id: ch.id,
          name: ch.name,
          label: ch.label,
          derived: false,
          kind: "analog" as const,
          samples: sampleCount,
          deltaT: dt,
          unit: "V",
        })),
        provenance: {
          sourceFormat: "fluke-fvf" as const,
          originalFileName: `${name}.fvf`,
        },
      },
    };
    return base;
  }

  function stubNextParse(
    deps: Awaited<ReturnType<typeof loadDeps>>,
    capture: ReturnType<typeof makeCapture> & Record<string, unknown>,
  ) {
    if (vi.isMockFunction(deps.parseCaptureBuffer)) {
      vi.mocked(deps.parseCaptureBuffer).mockResolvedValueOnce(
        capture as never,
      );
    } else {
      vi.spyOn(
        deps.useCaptureStore.getState(),
        "parseBuffer",
      ).mockImplementationOnce(async (_buf, _fn, ticket) => {
        if (ticket !== undefined) {
          if (ticket !== deps.useCaptureStore.getState().currentTicket())
            return;
        }
        deps.useCaptureStore.setState({
          capture: capture as never,
          parseState: "success",
          error: null,
        });
      });
    }
    if (vi.isMockFunction(deps.resampleToGrid)) {
      vi.mocked(deps.resampleToGrid).mockImplementation(
        async (
          _ts: unknown,
          vals: Float32Array,
          grid: Float32Array | Float64Array,
        ) => {
          const out = new Float32Array(grid.length);
          for (let i = 0; i < out.length; i += 1) {
            out[i] = vals[Math.min(i, vals.length - 1)] ?? 0;
          }
          return out;
        },
      );
    }
  }

  it("restores .oswf v1.2 workspace + bundledReference + timeSlipSamples atomically and strips nested state when dropped into Reference slot", async () => {
    const deps = await loadDeps();
    const memory = deps.createMemoryStorageAdapter();
    deps.setStorageAdapter(memory);
    const blobStore = deps.createMemoryBlobStore();
    deps.setRecentCapturesBlobStore(blobStore);
    deps.useRecentCapturesStore.getState().refresh();
    deps.CaptureSession.resetSession();

    try {
      const refCap = {
        ...makeCapture("ref-cap", { sampleCount: 16 }),
        userEdits: {
          channelNames: { A: "Ref Vbus" },
          channelInvert: { B: true },
        },
      };
      const primaryCap = {
        ...makeCapture("primary-oswf", { sampleCount: 20 }),
        userEdits: {
          channelNames: { A: "Main Bus" },
          channelInvert: { A: true },
        },
        annotations: [
          {
            id: "bm-1",
            sampleIndex: 4,
            time: 0.004,
            label: "Overshoot",
            channelId: "A",
          },
        ],
        workspace: {
          viewport: {
            x: { min: 0.002, max: 0.012 },
            y: { A: { min: -1.2, max: 1.2 }, "Ref-A": { min: -2, max: 2 } },
          },
          activeChannels: ["A", "C"],
          refActiveChannels: ["Ref-A", "Ref-B"],
          selectedChannel: "C",
          solo: null,
          stackMode: false,
          laneWeights: { A: 2, C: 1 },
          channelTransforms: { C: { yScalePercent: 200, offset: -0.5 } },
          cursors: {
            c1Active: true,
            c2Active: true,
            selectedCursor: "C1" as const,
            c1SampleIndex: 5,
            c2SampleIndex: 14,
            y1Active: true,
            y2Active: false,
            selectedYCursor: "Y1" as const,
            y1Value: 1.1,
            y2Value: null,
            boundChannel: "C",
            deltaLocked: true,
            bindings: { C1: "A" as const, C2: "C" as const },
            timeUnit: "ms" as const,
            frequencyUnit: "kHz" as const,
            voltageUnit: "mV" as const,
            lineStyles: { C1: "dashed" as const, C2: "dotted" as const },
            findFeatures: { C1: "peak" as const, C2: "valley" as const },
          },
          measurements: {
            open: true,
            gatingMode: "full" as const,
            showStats: true,
          },
        },
        bundledReference: {
          capture: refCap,
          fileName: "baseline.fvf",
          timeSlipSamples: 3,
        },
      };

      stubNextParse(deps, primaryCap);
      await deps.CaptureSession.ingestPrimary(
        new ArrayBuffer(64),
        "session.oswf",
      );

      expect(deps.useViewportStore.getState().activeChannels).toEqual([
        "A",
        "C",
      ]);
      expect(deps.useViewportStore.getState().selectedChannel).toBe("C");
      expect(deps.useViewportStore.getState().pendingInitialViewport).toEqual(
        primaryCap.workspace.viewport,
      );
      // Before canvas mount, collectCurrentWorkspaceState falls back to pendingInitialViewport!
      const preMountCollected =
        deps.CaptureSession.collectCurrentWorkspaceState();
      expect(preMountCollected.viewport).toEqual(primaryCap.workspace.viewport);

      expect(deps.useChannelDisplayStore.getState().stackMode).toBe(false);
      expect(
        deps.useChannelDisplayStore.getState().keyConfigs.A?.inverted,
      ).toBe(true);
      expect(deps.useChannelDisplayStore.getState().keyConfigs.C).toEqual({
        yScalePercent: 200,
        offset: -0.5,
      });
      expect(
        deps.useChannelDisplayStore.getState().keyConfigs["Ref-B"]?.inverted,
      ).toBe(true);
      expect(deps.useReferenceStore.getState().timeSlipSamples).toBe(3);
      expect(deps.useReferenceStore.getState().refActiveChannels).toEqual([
        "Ref-A",
        "Ref-B",
      ]);
      expect(deps.useCursorStore.getState().c1SampleIndex).toBe(5);
      expect(deps.useCursorStore.getState().c2SampleIndex).toBe(14);
      expect(deps.useCursorStore.getState().y1Active).toBe(true);
      expect(deps.useCursorDisplayStore.getState().deltaLocked).toBe(true);
      expect(deps.useCursorDisplayStore.getState().timeUnit).toBe("ms");
      expect(deps.useMeasurementsStore.getState().isOpen).toBe(true);
      expect(deps.useMeasurementsStore.getState().gatingMode).toBe("full");
      expect(deps.useMeasurementsStore.getState().showStats).toBe(true);
      expect(deps.useBookmarksStore.getState().bookmarks).toHaveLength(1);
      expect(deps.useChannelNamesStore.getState().names["Ref-A"]).toBe(
        "Ref Vbus",
      );

      // Dropping a comparison-bundled .oswf into Reference slot must strip nested workspace/reference/annotations
      // and leave the primary workspace state intact.
      const nestedOswfForRef = {
        ...makeCapture("nested-oswf", { sampleCount: 16 }),
        workspace: {
          activeChannels: ["B"],
          stackMode: true,
        },
        annotations: [{ id: "nested-bm", sampleIndex: 1, time: 0.001 }],
        bundledReference: {
          capture: makeCapture("deep-ref"),
          fileName: "deep.fvf",
          timeSlipSamples: 9,
        },
        userEdits: { channelNames: { A: "Second Primary" } },
      };

      if (vi.isMockFunction(deps.parseCaptureBuffer)) {
        vi.mocked(deps.parseCaptureBuffer).mockResolvedValueOnce(
          nestedOswfForRef as never,
        );
      }
      await deps.CaptureSession.ingestReference(
        new ArrayBuffer(32),
        "nested-oswf.oswf",
      );

      const loadedRef = deps.useReferenceStore.getState().capture;
      expect(loadedRef?.workspace).toBeUndefined();
      expect(loadedRef?.annotations).toBeUndefined();
      expect(loadedRef?.bundledReference).toBeUndefined();
      expect(deps.useViewportStore.getState().activeChannels).toEqual([
        "A",
        "C",
      ]);
      expect(deps.useBookmarksStore.getState().bookmarks).toHaveLength(1);
      expect(deps.useBookmarksStore.getState().bookmarks[0]?.id).toBe("bm-1");
      expect(deps.useChannelNamesStore.getState().names["Ref-A"]).toBe(
        "Second Primary",
      );
    } finally {
      deps.CaptureSession.resetSession();
      deps.resetStorageAdapter();
      deps.resetRecentCapturesBlobStore();
    }
  });

  it("preserves all device-local preferences and storage when opening .oswf with workspace (AC4)", async () => {
    const deps = await loadDeps();
    const memory = deps.createMemoryStorageAdapter();
    deps.setStorageAdapter(memory);
    const blobStore = deps.createMemoryBlobStore();
    deps.setRecentCapturesBlobStore(blobStore);
    deps.useRecentCapturesStore.getState().refresh();
    deps.CaptureSession.resetSession();

    try {
      // Configure non-default device-local preferences before opening .oswf
      deps.useThemeStore.getState().setTheme("light");
      deps.usePaletteStore.getState().setCustomColor("A", "#ff00aa");
      deps.useReadoutCardStore.getState().setPosition({ top: 120, left: 240 });
      deps.useReadoutCardStore.getState().setCollapsed(true);
      deps.useCsvExportStore.getState().setDelimiter("semicolon");
      deps.useCsvExportStore.getState().setDataset("primary");
      deps.usePngExportStore.getState().setTheme("light");
      deps.usePngExportStore.getState().setBackground("transparent");
      deps.useCursorDisplayStore.getState().setTimeUnit("µs");
      deps.useCursorDisplayStore.getState().setDeltaLocked(false);
      deps.useMeasurementsStore.getState().setOpen(false);
      deps.useZoomHistoryStore.getState().push({
        x: { min: 0.1, max: 0.2 },
        y: { y0: { min: -1, max: 1 } },
      });
      deps.useZoomHistoryStore.getState().push({
        x: { min: 0.12, max: 0.18 },
        y: { y0: { min: -0.5, max: 0.5 } },
      });
      expect(deps.useZoomHistoryStore.getState().canGoBack).toBe(true);

      const persistedCursorBefore = memory.getItem(
        deps.CURSOR_DISPLAY_STORAGE_KEY,
      );
      const persistedMeasBefore = memory.getItem(deps.MEASUREMENTS_STORAGE_KEY);

      const oswfCap = {
        ...makeCapture("ac4-oswf", { sampleCount: 16 }),
        userEdits: {},
        workspace: {
          activeChannels: ["A", "B"],
          stackMode: false,
          cursors: {
            c1Active: true,
            c2Active: false,
            selectedCursor: "C1" as const,
            c1SampleIndex: 2,
            c2SampleIndex: 8,
            y1Active: false,
            y2Active: false,
            selectedYCursor: null,
            y1Value: null,
            y2Value: null,
            boundChannel: "A",
            deltaLocked: true,
            bindings: { C1: "B" as const, C2: "all" as const },
            timeUnit: "ns" as const,
            frequencyUnit: "MHz" as const,
            voltageUnit: "dBV" as const,
            lineStyles: { C1: "dotted" as const, C2: "solid" as const },
            findFeatures: { C1: "falling" as const, C2: "rising" as const },
          },
          measurements: {
            open: true,
            gatingMode: "full" as const,
            showStats: true,
          },
        },
      };

      stubNextParse(deps, oswfCap);
      await deps.CaptureSession.ingestPrimary(new ArrayBuffer(64), "ac4.oswf");

      // Device-local preferences stay untouched
      expect(deps.useThemeStore.getState().theme).toBe("light");
      expect(deps.usePaletteStore.getState().customColors.A).toBe("#ff00aa");
      expect(deps.useReadoutCardStore.getState().position).toEqual({
        top: 120,
        left: 240,
      });
      expect(deps.useReadoutCardStore.getState().collapsed).toBe(true);
      expect(deps.useCsvExportStore.getState().settings).toEqual({
        delimiter: "semicolon",
        dataset: "primary",
      });
      expect(deps.usePngExportStore.getState().settings.theme).toBe("light");
      expect(deps.usePngExportStore.getState().settings.background).toBe(
        "transparent",
      );
      // Zoom history is reset on new primary ingest (not restored from .oswf)
      expect(deps.useZoomHistoryStore.getState().current).toBeNull();
      expect(deps.useZoomHistoryStore.getState().past).toEqual([]);
      expect(deps.useZoomHistoryStore.getState().canGoBack).toBe(false);

      // Persisted global storage for cursor display and measurements-open MUST NOT change
      expect(memory.getItem(deps.CURSOR_DISPLAY_STORAGE_KEY)).toBe(
        persistedCursorBefore,
      );
      expect(memory.getItem(deps.MEASUREMENTS_STORAGE_KEY)).toBe(
        persistedMeasBefore,
      );
      expect(deps.useCursorDisplayStore.getState().timeUnit).toBe("ns");
      expect(deps.useMeasurementsStore.getState().isOpen).toBe(true);

      // Returning to landing rehydrates persisted cursorDisplay and measurements defaults cleanly
      deps.CaptureSession.returnToLanding();
      expect(deps.useCursorDisplayStore.getState().timeUnit).toBe("µs");
      expect(deps.useCursorDisplayStore.getState().deltaLocked).toBe(false);
      expect(deps.useMeasurementsStore.getState().isOpen).toBe(false);
    } finally {
      deps.useThemeStore.getState().setTheme("dark");
      deps.usePaletteStore.getState().resetPalette();
      deps.useReadoutCardStore.getState().reset();
      deps.useCsvExportStore.getState().reset();
      deps.usePngExportStore.getState().setTheme("dark");
      deps.usePngExportStore.getState().setBackground("opaque");
      deps.useCursorDisplayStore.getState().reset();
      deps.useMeasurementsStore.getState().reset();
      deps.CaptureSession.resetSession();
      deps.resetStorageAdapter();
      deps.resetRecentCapturesBlobStore();
    }
  });

  it("records recent captures for file source, excludes sample source, restores local continuity, handles missing blobs, and preserves bookmarks on resetView", async () => {
    const deps = await loadDeps();
    const memory = deps.createMemoryStorageAdapter();
    deps.setStorageAdapter(memory);
    const blobStore = deps.createMemoryBlobStore();
    deps.setRecentCapturesBlobStore(blobStore);
    deps.useRecentCapturesStore.getState().refresh();
    deps.CaptureSession.resetSession();

    try {
      // Sample capture must never enter recents or local sessions
      const sampleCap = makeCapture("sample-20k", { sampleCount: 16 });
      stubNextParse(deps, sampleCap);
      await deps.CaptureSession.ingestPrimary(
        new ArrayBuffer(64),
        "sample_capture.fvf",
        undefined,
        { source: "sample" },
      );
      expect(deps.useRecentCapturesStore.getState().entries).toHaveLength(0);

      // Real file capture enters recents, preserves edits across flush & reopenRecentCapture
      const fvfCap = makeCapture("bench-run", { sampleCount: 20 });
      stubNextParse(deps, fvfCap);
      await deps.CaptureSession.ingestPrimary(
        new ArrayBuffer(128),
        "bench.fvf",
      );

      expect(deps.useRecentCapturesStore.getState().entries).toHaveLength(1);
      const entry = deps.useRecentCapturesStore.getState().entries[0]!;
      expect(entry.hasComparison).toBe(false);

      // Mutate session state
      deps.useViewportStore.getState().setActiveChannels(["B"]);
      deps.useViewportStore.getState().setSelectedChannel("B");
      deps.useViewportStore.getState().setBounds({ xMin: 0.003, xMax: 0.009 });
      deps.useCursorStore.getState().setCursorActive("C1", true, 20);
      deps.useCursorStore.getState().setCursorSample("C1", 7, 20);
      deps.useBookmarksStore.getState().addBookmark({
        sampleIndex: 6,
        time: 0.006,
        label: "Hold me",
      });
      deps.CaptureSession.returnToLanding();

      // Reopen via recent list
      stubNextParse(deps, fvfCap);
      const ok = await deps.CaptureSession.reopenRecentCapture(entry.fileKey);
      expect(ok).toBe(true);
      expect(deps.useViewportStore.getState().activeChannels).toEqual(["B"]);
      expect(
        deps.useViewportStore.getState().pendingInitialViewport?.x,
      ).toEqual({
        min: 0.003,
        max: 0.009,
      });
      expect(deps.useCursorStore.getState().c1SampleIndex).toBe(7);
      expect(deps.useBookmarksStore.getState().bookmarks).toHaveLength(1);

      // resetView restores full primary channels/fit but keeps bookmarks
      deps.CaptureSession.resetView();
      expect(deps.useViewportStore.getState().activeChannels).toEqual([
        "A",
        "B",
        "C",
      ]);
      expect(deps.useBookmarksStore.getState().bookmarks).toHaveLength(1);

      // Stale missing-blob recovery: delete blob underneath and reopenRecentCapture cleans up cleanly
      deps.CaptureSession.returnToLanding();
      await blobStore.delete(entry.fileKey);
      const staleResult = await deps.CaptureSession.reopenRecentCapture(
        entry.fileKey,
      );
      expect(staleResult).toBe(false);
      expect(deps.useRecentCapturesStore.getState().entries).toHaveLength(0);
    } finally {
      deps.CaptureSession.resetSession();
      deps.resetStorageAdapter();
      deps.resetRecentCapturesBlobStore();
    }
  });
});
