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
    expect(resavedManifest.schemaVersion).toBe("1.0.0");
    expect(resavedManifest.annotations).toBeUndefined();

    await act(async () => {
      await CaptureSession.ingestPrimary(
        resavedBytes.slice(0),
        "resaved-empty.oswf",
      );
    });
    expect(useBookmarksStore.getState().bookmarks).toHaveLength(0);
  });
});
