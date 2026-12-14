/**
 * Browser integration tests for `.oswf` export, Web Worker Transferable IPC,
 * signature-routed reopening, arbitrary channel IDs / omitted scope / f64 time axes,
 * and typed error surfacing in Chromium (`issue #378`).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import App from "../../App";
import { buildDisplayData } from "../../capture/channelUnits";
import { decodeOswf } from "../../oswf/decode";
import { createZip, readZip } from "../../oswf/zip";
import { useBookmarksStore } from "../../state/bookmarksStore";
import { CaptureSession, resetSession } from "../../state/captureSession";
import { useCaptureStore } from "../../state/captureStore";
import { useChannelDisplayStore } from "../../state/channelDisplayStore";
import { useChannelNamesStore } from "../../state/channelNamesStore";
import { useCursorStore } from "../../state/cursorStore";
import { useOswfExportStore } from "../../state/oswfExportStore";
import { useReferenceStore } from "../../state/referenceStore";
import { useViewportStore } from "../../state/viewportStore";
import type { ParsedCapture } from "../../types/capture";
import { encodeCaptureToOswf } from "../../workers/workerClient";
import { useBadgePopoverStore } from "../toolbar/badgeConfig/anchoredPopover";
import "../../index.css";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function makeOverloadCapture(): ParsedCapture {
  return {
    timestamps: new Float32Array([0, 0.001, 0.002, 0.003]),
    channels: [
      {
        id: "A",
        name: "A",
        label: "Input A",
        derived: false,
        kind: "analog",
        data: new Float32Array([2.5, Number.NaN, Number.NaN, -3.5]),
        overloadFlags: new Uint8Array([0, 1, 2, 0]),
      },
      {
        id: "B",
        name: "B",
        label: "Input B",
        derived: false,
        kind: "analog",
        data: new Float32Array([-1, 0, 1, 2]),
      },
    ],
    derivedChannels: [
      {
        label: "Mathematik A",
        recordLabel: "Mathematik A-B",
        sourceChannels: ["A", "B"],
        samples: 4,
        deltaT: 0.001,
        data: new Float32Array([3.5, 0, 0, -5.5]),
      },
    ],
    warnings: [],
    metadata: {
      capturedAt: "2026-12-04T12:00:00Z",
      timeAxis: {
        kind: "uniform",
        t0: 0,
        dt: 0.001,
        sampleCount: 4,
        unit: "s",
      },
      scopeHints: {
        timebaseRaw: "1 ms/Div",
        secondsPerDiv: 0.001,
      },
      provenance: {
        sourceFormat: "fluke-fvf",
        vendor: "Fluke",
        instrument: "ScopeMeter",
        flavor: "empirical",
        version: 1,
        originalFileName: "overload-sample.fvf",
      },
      samples: 4,
      deltaT: 0.001,
      channels: [
        {
          id: "A",
          name: "A",
          label: "Input A",
          derived: false,
          kind: "analog",
          samples: 4,
          deltaT: 0.001,
          unit: "V",
          perDiv: 5,
          windowMin: -10,
          windowMax: 10,
          saturatedSamples: 2,
          overloadCount: 2,
        },
        {
          id: "B",
          name: "B",
          label: "Input B",
          derived: false,
          kind: "analog",
          samples: 4,
          deltaT: 0.001,
          unit: "V",
          perDiv: 5,
          windowMin: -10,
          windowMax: 10,
        },
        {
          id: "derived-0",
          name: "Mathematik A",
          label: "Mathematik A",
          derived: true,
          kind: "derived",
          samples: 4,
          deltaT: 0.001,
        },
      ],
      version: 1,
      flavor: "empirical",
      timebaseRaw: "1 ms/Div",
      secondsPerDiv: 0.001,
      timestamp14: "12000020261204",
    },
  };
}

describe("Save .oswf & worker round-trip (browser)", () => {
  let hostElement: HTMLDivElement;
  let root: Root;
  let capturedBlobs: Array<{ blob: Blob; downloadName: string }>;
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(async () => {
    await page.viewport(1280, 800);
    localStorage.clear();
    resetSession();
    capturedBlobs = [];

    hostElement = document.createElement("div");
    hostElement.style.width = "1280px";
    hostElement.style.height = "800px";
    document.body.appendChild(hostElement);
    root = createRoot(hostElement);

    vi.spyOn(URL, "createObjectURL").mockImplementation(
      (obj: Blob | MediaSource) => {
        const url = `blob:test-oswf-${capturedBlobs.length}`;
        if (obj instanceof Blob) {
          capturedBlobs.push({ blob: obj, downloadName: "" });
        }
        return url;
      },
    );
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      const latest = capturedBlobs[capturedBlobs.length - 1];
      if (latest) {
        latest.downloadName = this.download;
      }
    });

    await act(async () => {
      root.render(<App />);
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
      root.unmount();
    });
    hostElement.remove();
    resetSession();
    localStorage.clear();
    await page.viewport(414, 896);
  });

  it("saves via Web Worker without detaching live buffers, supports custom filename popover, and round-trips edits under arbitrary filename extensions", async () => {
    const initial = makeOverloadCapture();
    await act(async () => {
      useCaptureStore.setState({
        capture: initial,
        fileName: "overload-sample.fvf",
        parseState: "success",
        error: null,
      });
      useViewportStore.getState().setActiveChannels(["A", "B"]);
      useViewportStore.getState().setSelectedChannel("A");
      useCursorStore.getState().initForCapture(4);
      useChannelNamesStore.getState().setName("A", "Mains L1");
      useChannelDisplayStore.getState().setInverted("B", true);
    });

    // Open Save .oswf popover, test Escape close & refocus, then set custom filename
    const optionsBtn = page.getByTestId("save-oswf-options-button");
    await optionsBtn.click();
    await expect.element(page.getByTestId("oswf-export-popover")).toBeVisible();

    await userEvent.keyboard("{Escape}");
    await expect
      .element(page.getByTestId("oswf-export-popover"))
      .not.toBeInTheDocument();
    await expect.element(optionsBtn).toHaveFocus();

    await optionsBtn.click();
    await expect.element(page.getByTestId("oswf-export-popover")).toBeVisible();

    const field = page.getByTestId("oswf-filename-field");
    await field.fill("custom-bench.oswf");
    expect(useOswfExportStore.getState().customFileName).toBe(
      "custom-bench.oswf",
    );

    await page.getByTestId("oswf-popover-close").click();
    await expect
      .element(page.getByTestId("oswf-export-popover"))
      .not.toBeInTheDocument();
    await expect.element(optionsBtn).toHaveFocus();

    // 1-click Save .oswf via Web Worker
    await page.getByTestId("save-oswf-button").click();
    await vi.waitFor(() => {
      expect(capturedBlobs.length).toBe(1);
    });

    const saved = capturedBlobs[0]!;
    expect(saved.downloadName).toBe("custom-bench.oswf");
    const savedBytes = await saved.blob.arrayBuffer();

    // Live capture arrays MUST NOT be detached after worker encode!
    expect(initial.timestamps.byteLength).toBeGreaterThan(0);
    expect(initial.channels[0]!.data.byteLength).toBeGreaterThan(0);

    // Direct worker encode call preserves live buffers too
    const secondBuf = await encodeCaptureToOswf(initial, {
      channelInvert: { A: true },
    });
    expect(secondBuf.byteLength).toBeGreaterThan(0);
    expect(initial.timestamps.byteLength).toBeGreaterThan(0);

    // Reset session cleanly and reopen the saved .oswf renamed with `.dat` extension
    await act(async () => {
      await CaptureSession.ingestPrimary(savedBytes.slice(0), "reopened.dat");
    });

    const reopened = useCaptureStore.getState().capture!;
    expect(reopened).not.toBeNull();
    expect(reopened.channels[0]!.data[0]).toBe(2.5);
    expect(Number.isNaN(reopened.channels[0]!.data[1]!)).toBe(true);
    expect(Array.from(reopened.channels[0]!.overloadFlags!)).toEqual([
      0, 1, 2, 0,
    ]);
    // Invert ± MUST NOT be baked into raw physical float32 bytes of channel B
    expect(Array.from(reopened.channels[1]!.data)).toEqual([-1, 0, 1, 2]);
    // Instead, custom names & Invert ± restore reversibly into UI stores
    expect(useChannelNamesStore.getState().names.A).toBe("Mains L1");
    expect(useChannelDisplayStore.getState().keyConfigs.B?.inverted).toBe(true);
    // Edge rail-clipping display preserves high/low rails visually
    expect(
      Array.from(
        buildDisplayData(
          reopened.channels[0]!.data,
          undefined,
          reopened.metadata.channels[0]!.windowMin,
          reopened.metadata.channels[0]!.windowMax,
          reopened.channels[0]!.overloadFlags,
        ),
      ),
    ).toEqual([2.5, 10, -10, -3.5]);

    // Also ingest `.bin` renamed copy as File 2 Reference capture (+ Compare)
    await act(async () => {
      await CaptureSession.ingestReference(
        savedBytes.slice(0),
        "reference-copy.bin",
      );
    });
    const refState = useReferenceStore.getState();
    expect(refState.parseState).toBe("success");
    expect(useChannelNamesStore.getState().names["Ref-A"]).toBe("Mains L1");
    expect(
      useChannelDisplayStore.getState().keyConfigs["Ref-B"]?.inverted,
    ).toBe(true);
  });

  it("renders external .oswf captures with arbitrary channel IDs, omitted scope hints, and explicit f64 time axes across Overlay and Stack modes", async () => {
    const tAxis = new Float64Array([10.0, 10.0005, 10.001, 10.0015]);
    const tBytes = new Uint8Array(tAxis.length * 8);
    const tv = new DataView(tBytes.buffer);
    tAxis.forEach((v, i) => tv.setFloat64(i * 8, v, true));

    const samples = new Float32Array([0, 3.3, 1.65, -1.65]);
    const sBytes = new Uint8Array(samples.length * 4);
    const sv = new DataView(sBytes.buffer);
    samples.forEach((v, i) => sv.setFloat32(i * 4, v, true));

    const externalOswf = await createZip([
      {
        name: "manifest.json",
        data: new TextEncoder().encode(
          JSON.stringify({
            format: "oswf",
            schemaVersion: "1.0.0",
            capture: {
              capturedAt: "2026-12-04T18:00:00Z",
              timeAxis: {
                kind: "explicit",
                sampleCount: 4,
                stream: "data/time.f64",
                encoding: "f64le",
                unit: "s",
              },
            },
            channels: [
              {
                id: "V_BUS",
                name: "V_BUS",
                label: "Main Bus",
                kind: "analog",
                unit: "V",
                sampleCount: 4,
                dataStream: "data/vbus.f32",
                encoding: "f32le",
              },
            ],
          }),
        ),
      },
      { name: "data/time.f64", data: tBytes },
      { name: "data/vbus.f32", data: sBytes },
    ]);

    const decodedDirect = await decodeOswf(externalOswf.slice(0));
    expect(decodedDirect.timestamps).toBeInstanceOf(Float64Array);

    await act(async () => {
      await CaptureSession.ingestPrimary(externalOswf, "external.oswf");
    });

    await expect
      .element(page.getByTestId("oscilloscope-container"))
      .toBeVisible();
    await expect.element(page.getByTestId("channel-badge-V_BUS")).toBeVisible();

    // Switch Stack / Overlay cleanly with arbitrary IDs (must not throw or blank)
    await page.getByTestId("stack-mode-stack").click();
    expect(useChannelDisplayStore.getState().stackMode).toBe(true);
    await page.getByTestId("stack-mode-overlay").click();
    expect(useChannelDisplayStore.getState().stackMode).toBe(false);
  });

  it("surfaces typed ErrorModal rejections for unsupported .oswf major versions", async () => {
    useBadgePopoverStore.getState().setOpen(null);
    const futureOswf = await createZip([
      {
        name: "manifest.json",
        data: new TextEncoder().encode(
          JSON.stringify({
            format: "oswf",
            schemaVersion: "2.0.0",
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
          }),
        ),
      },
      { name: "data/ch-0.f32", data: new Uint8Array(8) },
    ]);

    await act(async () => {
      await CaptureSession.ingestPrimary(futureOswf, "future-v2.oswf");
    });

    await expect.element(page.getByTestId("error-modal")).toBeVisible();
    await expect
      .element(page.getByTestId("error-modal"))
      .toHaveTextContent(/Unsupported \.oswf Version/i);
  });

  it("omits deleted bookmarks instead of resurrecting stale capture.annotations when re-saving an annotated .oswf", async () => {
    const capture = makeOverloadCapture();
    const annotated = await encodeCaptureToOswf(capture, undefined, {
      annotations: [
        {
          id: "bm-to-delete",
          sampleIndex: 1,
          time: 0.001,
          label: "Transient",
          note: "Will be removed",
        },
      ],
    });

    await act(async () => {
      await CaptureSession.ingestPrimary(
        annotated.slice(0),
        "annotated-resave.oswf",
      );
    });
    expect(useBookmarksStore.getState().bookmarks).toHaveLength(1);

    await act(async () => {
      useBookmarksStore.getState().deleteBookmark("bm-to-delete");
    });
    expect(useBookmarksStore.getState().bookmarks).toHaveLength(0);

    await page.getByTestId("save-oswf-button").click();
    await vi.waitFor(() => {
      expect(capturedBlobs.length).toBe(1);
    });
    const resavedBytes = await capturedBlobs[0]!.blob.arrayBuffer();
    const resavedFiles = await readZip(resavedBytes);
    const resavedManifest = JSON.parse(
      new TextDecoder().decode(resavedFiles.get("manifest.json")!),
    );
    expect(resavedManifest.schemaVersion).toBe("1.2.0");
    expect(resavedManifest.workspace).toBeDefined();
    expect(resavedManifest.annotations).toBeUndefined();

    // Switching to Data only emits 1.0.0 without workspace or annotations
    await page.getByTestId("save-oswf-options-button").click();
    await page.getByTestId("oswf-workspace-data-only").click();
    await page.getByTestId("save-oswf-button").click();
    await vi.waitFor(() => {
      expect(capturedBlobs.length).toBe(2);
    });
    const dataOnlyBytes = await capturedBlobs[1]!.blob.arrayBuffer();
    const dataOnlyFiles = await readZip(dataOnlyBytes);
    const dataOnlyManifest = JSON.parse(
      new TextDecoder().decode(dataOnlyFiles.get("manifest.json")!),
    );
    expect(dataOnlyManifest.schemaVersion).toBe("1.0.0");
    expect(dataOnlyManifest.workspace).toBeUndefined();
    expect(dataOnlyManifest.annotations).toBeUndefined();

    await act(async () => {
      await CaptureSession.ingestPrimary(
        dataOnlyBytes.slice(0),
        "resaved-empty.oswf",
      );
    });
    expect(useBookmarksStore.getState().bookmarks).toHaveLength(0);
  });
});

describe("SaveOswfButton #290 workspace, comparison bundling & AC4 isolation (browser)", () => {
  async function loadMods() {
    const [
      reactDomMod,
      viewportMod,
      displayMod,
      namesMod,
      cursorMod,
      cursorDisplayMod,
      measurementsMod,
      bookmarksMod,
      refMod,
      captureMod,
      sessionMod,
      oswfExportMod,
      themeMod,
      paletteMod,
      readoutMod,
      csvMod,
      pngMod,
      laneMod,
      popoverMod,
      encodeMod,
      zipMod,
      localSessionMod,
      bannerMod,
      toolbarMod,
      oscMod,
      popoverUiMod,
    ] = await Promise.all([
      import("react-dom/client"),
      import("../../state/viewportStore"),
      import("../../state/channelDisplayStore"),
      import("../../state/channelNamesStore"),
      import("../../state/cursorStore"),
      import("../../state/cursorDisplayStore"),
      import("../../state/measurementsStore"),
      import("../../state/bookmarksStore"),
      import("../../state/referenceStore"),
      import("../../state/captureStore"),
      import("../../state/captureSession"),
      import("../../state/oswfExportStore"),
      import("../../state/themeStore"),
      import("../../state/paletteStore"),
      import("../../state/readoutCardStore"),
      import("../../state/csvExportStore"),
      import("../../state/pngExportStore"),
      import("../../state/laneLayoutStore"),
      import("../toolbar/badgeConfig/anchoredPopover"),
      import("../../oswf/encode"),
      import("../../oswf/zip"),
      import("../../state/localSessionStore"),
      import("../banner/MetadataBanner"),
      import("../toolbar/WaveformToolbar"),
      import("../canvas/Oscilloscope"),
      import("../../index.css"),
    ]);
    return {
      ...reactDomMod,
      ...viewportMod,
      ...displayMod,
      ...namesMod,
      ...cursorMod,
      ...cursorDisplayMod,
      ...measurementsMod,
      ...bookmarksMod,
      ...refMod,
      ...captureMod,
      ...sessionMod,
      ...oswfExportMod,
      ...themeMod,
      ...paletteMod,
      ...readoutMod,
      ...csvMod,
      ...pngMod,
      ...laneMod,
      ...popoverMod,
      ...encodeMod,
      ...zipMod,
      ...localSessionMod,
      MetadataBanner: bannerMod.default,
      WaveformToolbar: toolbarMod.default,
      Oscilloscope: oscMod.default,
      popoverUiMod,
    };
  }

  function buildCapturePayload(prefix: string, samples = 32, dt = 0.001) {
    const timestamps = Float32Array.from({ length: samples }, (_, i) => i * dt);
    const channelNames = ["A", "B", "C", "D"] as const;
    const channels = channelNames.map((name, idx) => ({
      id: name,
      name,
      label: `Input ${name}`,
      derived: false,
      kind: "analog" as const,
      data: Float32Array.from(
        { length: samples },
        (_, i) => Math.sin(i * 0.25 + idx) * (idx + 1),
      ),
    }));
    return {
      timestamps,
      channels,
      derivedChannels: [],
      warnings: [],
      metadata: {
        capturedAt: `2026-12-14T12:00:0${prefix.length % 10}Z`,
        timeAxis: {
          kind: "uniform" as const,
          t0: 0,
          dt,
          sampleCount: samples,
          unit: "s" as const,
        },
        samples,
        deltaT: dt,
        channels: channels.map((ch) => ({
          id: ch.id,
          name: ch.name,
          label: ch.label,
          derived: false,
          kind: "analog" as const,
          samples,
          deltaT: dt,
          unit: "V",
        })),
        provenance: {
          sourceFormat: "fluke-fvf" as const,
          originalFileName: `${prefix}.fvf`,
        },
      },
    };
  }

  let cleanupHost: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (cleanupHost) {
      await cleanupHost();
      cleanupHost = null;
    }
    vi.restoreAllMocks();
    const m = await loadMods();
    m.CaptureSession.resetSession();
    m.useThemeStore.getState().setTheme("dark");
    m.usePaletteStore.getState().resetPalette();
    m.useReadoutCardStore.getState().reset();
    m.useCsvExportStore.getState().reset();
    m.useCursorDisplayStore.getState().reset();
    m.useMeasurementsStore.getState().reset();
    await m.clearAllRecentCaptures();
    localStorage.clear();
  });

  async function setupHarness() {
    const m = await loadMods();
    await m.clearAllRecentCaptures();
    localStorage.clear();
    m.CaptureSession.resetSession();

    const downloaded: Array<{ blob: Blob; download: string }> = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((obj) => {
      if (obj instanceof Blob) {
        downloaded.push({ blob: obj, download: "" });
      }
      return `blob:test-oswf-${downloaded.length}`;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      const last = downloaded[downloaded.length - 1];
      if (last) last.download = this.download;
    });

    const host = document.createElement("div");
    host.style.width = "1280px";
    host.style.height = "800px";
    host.style.display = "flex";
    host.style.flexDirection = "column";
    document.body.appendChild(host);
    const root = m.createRoot(host);

    const HarnessShell = () => {
      const capture = m.useCaptureStore((s) => s.capture);
      const fileName = m.useCaptureStore((s) => s.fileName);
      if (!capture) return null;
      return (
        <div
          style={{
            width: "1280px",
            height: "800px",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
          }}
        >
          <m.MetadataBanner
            capture={capture}
            fileName={fileName}
            onOpenFile={() => {}}
            onCompareFile={() => {}}
            onReturnToLanding={m.CaptureSession.returnToLanding}
          />
          <m.WaveformToolbar />
          <m.Oscilloscope />
        </div>
      );
    };

    const mountApp = async () => {
      await act(async () => {
        root.render(<HarnessShell />);
      });
      await act(async () => {
        await new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(r)),
        );
        await new Promise((r) => setTimeout(r, 120));
      });
    };

    cleanupHost = async () => {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    };

    return { m, downloaded, mountApp };
  }

  it("defaults Include View & cursors ON, hides Dataset until Compare is active, and supports Primary only", async () => {
    const { m, downloaded, mountApp } = await setupHarness();
    const oswfBuf = await m.encodeOswf(buildCapturePayload("single"), {});
    await act(async () => {
      await m.CaptureSession.ingestPrimary(oswfBuf, "single.oswf");
    });
    await mountApp();

    await page.getByTestId("save-oswf-options-button").click();
    await expect
      .element(page.getByTestId("oswf-workspace-include"))
      .toHaveAttribute("aria-pressed", "true");
    await expect
      .element(page.getByTestId("oswf-workspace-data-only"))
      .toHaveAttribute("aria-pressed", "false");
    expect(
      document.querySelector('[data-testid="oswf-ref-with-comparison"]'),
    ).toBeNull();

    // Load a File 2 Reference capture
    const refBuf = await m.encodeOswf(buildCapturePayload("refcap"), {});
    await act(async () => {
      await m.CaptureSession.ingestReference(refBuf, "refcap.oswf");
    });

    await expect
      .element(page.getByTestId("oswf-ref-with-comparison"))
      .toHaveAttribute("aria-pressed", "true");
    await expect
      .element(page.getByTestId("oswf-ref-primary-only"))
      .toHaveAttribute("aria-pressed", "false");

    // Select Primary only while keeping Include View & cursors ON
    await page.getByTestId("oswf-ref-primary-only").click();
    await page.getByTestId("save-oswf-button").click();
    await vi.waitFor(() => {
      expect(downloaded.length).toBe(1);
    });
    const zipMap = await m.readZip(await downloaded[0]!.blob.arrayBuffer());
    const manifest = JSON.parse(
      new TextDecoder().decode(zipMap.get("manifest.json")!),
    );
    expect(manifest.schemaVersion).toBe("1.2.0");
    expect(manifest.workspace).toBeDefined();
    expect(manifest.reference).toBeUndefined();
  });

  it("round-trips workspace + comparison capture + Δt in 1.2.0 and restores atomically", async () => {
    const { m, downloaded, mountApp } = await setupHarness();
    const primBuf = await m.encodeOswf(buildCapturePayload("main-rt", 40), {});
    const refBuf = await m.encodeOswf(buildCapturePayload("ref-rt", 40), {});
    await act(async () => {
      await m.CaptureSession.ingestPrimary(primBuf, "main-rt.oswf");
      await m.CaptureSession.ingestReference(refBuf, "ref-rt.oswf");
    });
    await mountApp();

    await act(async () => {
      m.useViewportStore.getState().setActiveChannels(["A", "C"]);
      m.useViewportStore.getState().setSelectedChannel("C");
      m.useChannelDisplayStore.getState().setStackMode(false);
      m.useChannelDisplayStore.getState().setYScale("C", 200);
      m.useChannelDisplayStore.getState().setOffset("C", 0.5);
      m.useChannelNamesStore.getState().setName("Ref-A", "Baseline Bus");
      m.useReferenceStore.getState().setTimeSlip(4);
      m.useCursorStore.getState().setCursorActive("C1", true, 40);
      m.useCursorStore.getState().setCursorActive("C2", true, 40);
      m.useCursorStore.getState().setCursorSample("C1", 6, 40);
      m.useCursorStore.getState().setCursorSample("C2", 22, 40);
      m.useCursorDisplayStore.getState().setDeltaLocked(true);
      m.useCursorDisplayStore.getState().setTimeUnit("ms");
      m.useCursorDisplayStore.getState().setFindFeature("C2", "peak");
      m.useMeasurementsStore
        .getState()
        .applyWorkspaceConfig(
          { open: true, gatingMode: "full", showStats: true },
          { persistOpen: false },
        );
      m.useBookmarksStore.getState().addBookmark({
        sampleIndex: 10,
        time: 0.01,
        label: "Ring peak",
        channelId: "C",
      });
    });

    await page.getByTestId("save-oswf-button").click();
    await vi.waitFor(() => {
      expect(downloaded.length).toBe(1);
    });
    const savedBytes = await downloaded[0]!.blob.arrayBuffer();
    const files = await m.readZip(savedBytes);
    const manifest = JSON.parse(
      new TextDecoder().decode(files.get("manifest.json")!),
    );
    expect(manifest.schemaVersion).toBe("1.2.0");
    expect(manifest.reference.timeSlipSamples).toBe(4);
    expect(manifest.workspace.stackMode).toBe(false);
    expect(manifest.workspace.cursors.deltaLocked).toBe(true);
    expect(manifest.workspace.measurements).toEqual({
      open: true,
      gatingMode: "full",
      showStats: true,
    });

    // Reset session completely and reopen the saved 1.2.0 .oswf
    await act(async () => {
      m.CaptureSession.resetSession();
      m.useCursorDisplayStore.getState().reset();
      m.useMeasurementsStore.getState().reset();
    });
    await act(async () => {
      await m.CaptureSession.ingestPrimary(
        savedBytes.slice(0),
        "saved-workspace.oswf",
      );
    });
    await vi.waitFor(() => {
      expect(m.useCaptureStore.getState().parseState).toBe("success");
    });

    expect(m.useViewportStore.getState().activeChannels).toEqual(["A", "C"]);
    expect(m.useViewportStore.getState().selectedChannel).toBe("C");
    expect(m.useChannelDisplayStore.getState().stackMode).toBe(false);
    expect(m.useChannelDisplayStore.getState().keyConfigs.C).toEqual({
      yScalePercent: 200,
      offset: 0.5,
    });
    expect(m.useReferenceStore.getState().timeSlipSamples).toBe(4);
    expect(m.useChannelNamesStore.getState().names["Ref-A"]).toBe(
      "Baseline Bus",
    );
    expect(m.useCursorStore.getState().c1SampleIndex).toBe(6);
    expect(m.useCursorStore.getState().c2SampleIndex).toBe(22);
    expect(m.useCursorDisplayStore.getState().deltaLocked).toBe(true);
    expect(m.useCursorDisplayStore.getState().timeUnit).toBe("ms");
    expect(m.useCursorDisplayStore.getState().findFeatures.C2).toBe("peak");
    expect(m.useMeasurementsStore.getState().isOpen).toBe(true);
    expect(m.useMeasurementsStore.getState().gatingMode).toBe("full");
    expect(m.useMeasurementsStore.getState().showStats).toBe(true);
    expect(m.useBookmarksStore.getState().bookmarks).toHaveLength(1);
    expect(m.useBookmarksStore.getState().bookmarks[0]?.label).toBe(
      "Ring peak",
    );
  });

  it("opens Data-only .oswf at default fit and preserves device-local preferences (AC4)", async () => {
    const { m, downloaded, mountApp } = await setupHarness();
    // Set non-default device-local preferences
    m.useThemeStore.getState().setTheme("light");
    m.usePaletteStore.getState().setCustomColor("B", "#abcdef");
    m.useReadoutCardStore.getState().setCollapsed(true);
    m.useCsvExportStore.getState().setDelimiter("semicolon");
    m.usePngExportStore.getState().setBackground("transparent");
    m.useCursorDisplayStore.getState().setTimeUnit("µs");
    m.useMeasurementsStore.getState().setOpen(false);
    const savedCursorJson = localStorage.getItem(m.CURSOR_DISPLAY_STORAGE_KEY);
    const savedMeasOpen = localStorage.getItem(m.MEASUREMENTS_STORAGE_KEY);

    const srcBuf = await m.encodeOswf(buildCapturePayload("src-cap", 32), {});
    await act(async () => {
      await m.CaptureSession.ingestPrimary(srcBuf, "src-cap.oswf");
    });
    await mountApp();

    // Verify opening an .oswf with workspace does not mutate device-local prefs/storage
    const wsBuf = await m.encodeOswf(
      buildCapturePayload("ws-ac4", 32),
      {},
      {
        workspace: {
          activeChannels: ["A", "D"],
          cursors: {
            c1Active: true,
            c2Active: false,
            selectedCursor: "C1",
            c1SampleIndex: 5,
            c2SampleIndex: 10,
            y1Active: false,
            y2Active: false,
            selectedYCursor: null,
            y1Value: null,
            y2Value: null,
            boundChannel: "A",
            deltaLocked: true,
            bindings: { C1: "A", C2: "all" },
            timeUnit: "ns",
            frequencyUnit: "MHz",
            voltageUnit: "dBV",
            lineStyles: { C1: "dotted", C2: "solid" },
            findFeatures: { C1: "falling", C2: "rising" },
          },
          measurements: { open: true, gatingMode: "full", showStats: true },
        },
      },
    );
    await act(async () => {
      await m.CaptureSession.ingestPrimary(wsBuf, "ws-ac4.oswf");
    });

    expect(m.useThemeStore.getState().theme).toBe("light");
    expect(m.usePaletteStore.getState().customColors.B).toBe("#abcdef");
    expect(m.useReadoutCardStore.getState().collapsed).toBe(true);
    expect(m.useCsvExportStore.getState().settings.delimiter).toBe("semicolon");
    expect(m.usePngExportStore.getState().settings.background).toBe(
      "transparent",
    );
    expect(localStorage.getItem(m.CURSOR_DISPLAY_STORAGE_KEY)).toBe(
      savedCursorJson,
    );
    expect(localStorage.getItem(m.MEASUREMENTS_STORAGE_KEY)).toBe(
      savedMeasOpen,
    );

    // Save as Data only -> reopens with all channels active at default fit
    await page.getByTestId("save-oswf-options-button").click();
    await page.getByTestId("oswf-workspace-data-only").click();
    await page.getByTestId("save-oswf-button").click();
    await vi.waitFor(() => {
      expect(downloaded.length).toBe(1);
    });
    const dataOnlyBytes = await downloaded[0]!.blob.arrayBuffer();
    const files = await m.readZip(dataOnlyBytes);
    const manifest = JSON.parse(
      new TextDecoder().decode(files.get("manifest.json")!),
    );
    expect(manifest.schemaVersion).toBe("1.0.0");
    expect(manifest.workspace).toBeUndefined();

    await act(async () => {
      await m.CaptureSession.ingestPrimary(dataOnlyBytes, "data-only.oswf");
    });
    expect(m.useViewportStore.getState().activeChannels).toEqual([
      "A",
      "B",
      "C",
      "D",
    ]);
    expect(m.useCursorDisplayStore.getState().timeUnit).toBe("µs");
    expect(m.useMeasurementsStore.getState().isOpen).toBe(false);
  });
});
