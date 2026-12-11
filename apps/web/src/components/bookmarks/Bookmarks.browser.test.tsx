import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type uPlot from "uplot";
import fourChUrl from "../../../../../crates/fvf-wasm/tests/fixtures/synthetic/accepted-en-4ch-10000-10ms-div.fvf.bin?url";
import "../../index.css";
import App from "../../App";
import { computeBookmarkLayout } from "../canvas/bookmarkMarkers";
import { getLiveRenderState } from "../canvas/liveRenderState";
import { DARK_THEME } from "../canvas/themePalette";
import { cssPxRatio } from "../canvas/axesConfig";
import { composePrintSnapshot } from "../export/pngSnapshot";
import { buildPrintRenderContext } from "../export/snapshotExporter";
import { useSnapshotStore } from "../export/snapshotStore";
import { resetSession, ingestPrimary } from "../../state/captureSession";
import { useBookmarksStore } from "../../state/bookmarksStore";
import { useCaptureStore } from "../../state/captureStore";
import { useChannelDisplayStore } from "../../state/channelDisplayStore";
import { useCursorStore } from "../../state/cursorStore";
import { useMeasurementsStore } from "../../state/measurementsStore";
import {
  PNG_EXPORT_DEFAULTS,
  usePngExportStore,
} from "../../state/pngExportStore";
import { useThemeStore } from "../../state/themeStore";
import { useViewportStore } from "../../state/viewportStore";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

async function fixture(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  expect(response.ok, `fetching ${url}`).toBeTruthy();
  return response.arrayBuffer();
}

function getUplot(): uPlot {
  const el = document.querySelector(
    "[data-testid='oscilloscope-container']",
  ) as (HTMLElement & { __uplot?: uPlot }) | null;
  if (!el?.__uplot) {
    throw new Error("uPlot instance not mounted");
  }
  return el.__uplot;
}

function colorPresentInRegion(
  canvas: HTMLCanvasElement,
  x0: number,
  y0: number,
  width: number,
  height: number,
  target: [number, number, number],
): boolean {
  const ctx = canvas.getContext("2d")!;
  const sx = Math.max(0, Math.floor(x0));
  const sy = Math.max(0, Math.floor(y0));
  const sw = Math.max(1, Math.min(Math.ceil(width), canvas.width - sx));
  const sh = Math.max(1, Math.min(Math.ceil(height), canvas.height - sy));
  const image = ctx.getImageData(sx, sy, sw, sh).data;
  for (let i = 0; i < image.length; i += 4) {
    if (
      Math.abs(image[i]! - target[0]) <= 12 &&
      Math.abs(image[i + 1]! - target[1]) <= 12 &&
      Math.abs(image[i + 2]! - target[2]) <= 12
    ) {
      return true;
    }
  }
  return false;
}

describe("Bookmarks and annotations (browser, issue #289)", () => {
  let host: HTMLDivElement;
  let root: Root;

  const settle = async (ms = 60): Promise<void> => {
    await act(async () => {
      await new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(r)),
      );
      await new Promise((r) => setTimeout(r, ms));
    });
  };

  const mountAppWithCapture = async (): Promise<void> => {
    await ingestPrimary(await fixture(fourChUrl), "four.fvf");
    await act(async () => {
      root.render(<App />);
    });
    await settle(180);
  };

  beforeEach(async () => {
    await page.viewport(1280, 800);
    window.localStorage.clear();
    resetSession();
    useThemeStore.getState().setTheme("dark");
    usePngExportStore.getState().setTheme("dark");
    usePngExportStore.getState().setBackground("opaque");
    usePngExportStore.getState().setReadoutCard("full");
    usePngExportStore.getState().setCursors(true);
    usePngExportStore.getState().setGrid(true);
    usePngExportStore.getState().setBookmarks(true);
    usePngExportStore.getState().setFileName("");

    host = document.createElement("div");
    host.style.width = "1200px";
    host.style.height = "800px";
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    act(() => {
      root.unmount();
    });
    host.remove();
    resetSession();
    window.localStorage.clear();
    await page.viewport(414, 896);
  });

  it("AC1/AC2/AC5: creates via canvas right-click (Overlay & Stack defaults), shows hover tooltip, edits via flag click, and survives Reset View", async () => {
    await mountAppWithCapture();
    expect(useChannelDisplayStore.getState().stackMode).toBe(true);
    await act(async () => {
      useChannelDisplayStore.getState().setStackMode(false);
      await new Promise((r) => setTimeout(r, 60));
    });
    const u = getUplot();
    const over = u.over;
    const overRect = over.getBoundingClientRect();

    // Right-click empty plot area in Overlay mode -> Channel defaults to All.
    await act(async () => {
      over.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: overRect.left + overRect.width * 0.4,
          clientY: overRect.top + overRect.height * 0.5,
        }),
      );
    });
    const addMenu = document.querySelector(
      "[data-testid='context-add-bookmark']",
    ) as HTMLButtonElement | null;
    expect(addMenu).not.toBeNull();

    await act(async () => {
      addMenu!.click();
    });
    const editor = document.querySelector(
      "[data-testid='bookmark-editor-popover']",
    );
    expect(editor).not.toBeNull();
    expect(
      document
        .querySelector("[data-testid='bookmark-channel-pill-all']")
        ?.getAttribute("aria-pressed"),
    ).toBe("true");

    const labelInput = document.querySelector(
      "[data-testid='bookmark-label-input']",
    ) as HTMLInputElement;
    const noteInput = document.querySelector(
      "[data-testid='bookmark-note-input']",
    ) as HTMLTextAreaElement;
    await act(async () => {
      const valSetter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!;
      valSetter.call(labelInput, "Surge edge");
      labelInput.dispatchEvent(new Event("input", { bubbles: true }));

      const taSetter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )!.set!;
      taSetter.call(noteInput, "Check inductive spike");
      noteInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      (
        document.querySelector(
          "[data-testid='bookmark-save-button']",
        ) as HTMLButtonElement
      ).click();
    });
    await settle();

    expect(useBookmarksStore.getState().bookmarks).toHaveLength(1);
    expect(
      document.querySelector("[data-testid='bookmarks-count-badge']")
        ?.textContent,
    ).toBe("1");

    // Hovering the rendered flag displays tooltip with full label, channel, and note preview.
    const capture = useCaptureStore.getState().capture!;
    const layout = computeBookmarkLayout(u, getLiveRenderState(capture));
    expect(layout).toHaveLength(1);
    const flag = layout[0]!;
    expect(flag.topCss).toBeGreaterThanOrEqual(6);

    await act(async () => {
      over.dispatchEvent(
        new MouseEvent("mousemove", {
          bubbles: true,
          clientX: overRect.left + flag.leftCss + 6,
          clientY: overRect.top + flag.topCss + 6,
        }),
      );
    });
    const tooltip = document.querySelector(
      "[data-testid='bookmark-hover-tooltip']",
    );
    expect(tooltip?.textContent).toContain("Surge edge");
    expect(tooltip?.textContent).toContain("Check inductive spike");

    // Clicking the flag opens the editor in edit mode without initiating box-zoom.
    const preClickMin = u.scales.x!.min;
    const preClickMax = u.scales.x!.max;
    await act(async () => {
      over.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: overRect.left + flag.leftCss + 6,
          clientY: overRect.top + flag.topCss + 6,
        }),
      );
      over.dispatchEvent(
        new MouseEvent("mouseup", {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: overRect.left + flag.leftCss + 6,
          clientY: overRect.top + flag.topCss + 6,
        }),
      );
    });
    expect(u.scales.x!.min).toBe(preClickMin);
    expect(u.scales.x!.max).toBe(preClickMax);
    expect(
      document.querySelector("[data-testid='bookmark-editor-delete-button']"),
    ).not.toBeNull();
    await act(async () => {
      (
        document.querySelector(
          "[data-testid='bookmark-cancel-button']",
        ) as HTMLButtonElement
      ).click();
    });

    // Stack mode right-click on second lane defaults Channel pill to B.
    await act(async () => {
      useChannelDisplayStore.getState().setStackMode(true);
    });
    await settle();
    await act(async () => {
      over.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: overRect.left + overRect.width * 0.65,
          clientY: overRect.top + overRect.height * 0.35,
        }),
      );
    });
    await act(async () => {
      (
        document.querySelector(
          "[data-testid='context-add-bookmark']",
        ) as HTMLButtonElement
      ).click();
    });
    expect(
      document
        .querySelector("[data-testid='bookmark-channel-pill-B']")
        ?.getAttribute("aria-pressed"),
    ).toBe("true");
    // 1-click switchable to All and save.
    await act(async () => {
      (
        document.querySelector(
          "[data-testid='bookmark-channel-pill-all']",
        ) as HTMLButtonElement
      ).click();
    });
    await act(async () => {
      (
        document.querySelector(
          "[data-testid='bookmark-save-button']",
        ) as HTMLButtonElement
      ).click();
    });
    expect(useBookmarksStore.getState().bookmarks).toHaveLength(2);

    // Reset View preserves bookmarks.
    await act(async () => {
      (
        document.querySelector(
          "[data-testid='reset-view-button']",
        ) as HTMLButtonElement
      ).click();
    });
    expect(useBookmarksStore.getState().bookmarks).toHaveLength(2);
  });

  it("AC1/AC3: B shortcut respects input focus, Bookmarks & Measurements panels are mutually exclusive, and row click jumps with Alt+Left return", async () => {
    await mountAppWithCapture();
    const u = getUplot();
    const capture = useCaptureStore.getState().capture!;

    // Activate C1 at sample 1500 so B shortcut and panel + Add pin at C1.
    await act(async () => {
      useCursorStore.getState().toggleCursor("C1", capture.timestamps.length);
      useCursorStore
        .getState()
        .setCursorSample("C1", 1500, capture.timestamps.length);
    });
    await settle();

    // Pressing B opens editor at C1.
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "b", bubbles: true }),
      );
    });
    const tsLabel = document.querySelector(
      "[data-testid='bookmark-editor-timestamp']",
    );
    expect(tsLabel?.textContent).toContain("sample 1500");

    // Pressing B inside input must NOT reopen/interfere; save with Enter.
    const labelInput = document.querySelector(
      "[data-testid='bookmark-label-input']",
    ) as HTMLInputElement;
    labelInput.focus();
    await act(async () => {
      labelInput.dispatchEvent(
        new KeyboardEvent("keydown", { key: "b", bubbles: true }),
      );
    });
    await act(async () => {
      (
        document.querySelector(
          "[data-testid='bookmark-save-button']",
        ) as HTMLButtonElement
      ).click();
    });
    expect(useBookmarksStore.getState().bookmarks[0]?.sampleIndex).toBe(1500);

    // Toggle Bookmarks panel open, verify "+ Add at C1", and mutual exclusion with Measurements.
    await act(async () => {
      (
        document.querySelector(
          "[data-testid='bookmarks-toggle-button']",
        ) as HTMLButtonElement
      ).click();
    });
    expect(
      document.querySelector("[data-testid='bookmarks-panel']"),
    ).not.toBeNull();
    expect(
      document.querySelector("[data-testid='bookmarks-add-button']")
        ?.textContent,
    ).toBe("+ Add at C1");

    await act(async () => {
      (
        document.querySelector(
          "[data-testid='measurements-toggle-button']",
        ) as HTMLButtonElement
      ).click();
    });
    expect(
      document.querySelector("[data-testid='bookmarks-panel']"),
    ).toBeNull();
    expect(useMeasurementsStore.getState().isOpen).toBe(true);

    await act(async () => {
      (
        document.querySelector(
          "[data-testid='bookmarks-toggle-button']",
        ) as HTMLButtonElement
      ).click();
    });
    expect(useMeasurementsStore.getState().isOpen).toBe(false);
    expect(
      document.querySelector("[data-testid='bookmarks-panel']"),
    ).not.toBeNull();

    // Zoom into right half [0.0, 0.05] so sample 1500 is off-screen, then click row to jump & center.
    const tTarget = capture.timestamps[1500]!;
    await act(async () => {
      u.setScale("x", { min: 0, max: 0.02 });
    });
    await settle();
    const zoomedMinBeforeJump = u.scales.x!.min!;
    const zoomedMaxBeforeJump = u.scales.x!.max!;

    const jumpBtn = document.querySelector(
      `[data-testid='bookmark-jump-${useBookmarksStore.getState().bookmarks[0]!.id}']`,
    ) as HTMLButtonElement;
    await act(async () => {
      jumpBtn.click();
    });
    await settle();

    const jumpedMin = u.scales.x!.min!;
    const jumpedMax = u.scales.x!.max!;
    expect(jumpedMin).toBeLessThanOrEqual(tTarget);
    expect(jumpedMax).toBeGreaterThanOrEqual(tTarget);
    expect(jumpedMax - jumpedMin).toBeCloseTo(
      zoomedMaxBeforeJump - zoomedMinBeforeJump,
      6,
    );
    expect(useBookmarksStore.getState().highlightedBookmarkId).toBe(
      useBookmarksStore.getState().bookmarks[0]!.id,
    );
    const { useZoomHistoryStore } =
      await import("../../state/zoomHistoryStore");
    expect({
      past: useZoomHistoryStore.getState().past.map((s) => s.x),
      current: useZoomHistoryStore.getState().current?.x,
    }).toEqual({
      past: [
        { min: expect.closeTo(-0.05, 3), max: expect.closeTo(0.05, 3) },
        { min: expect.closeTo(0, 6), max: expect.closeTo(0.02, 6) },
      ],
      current: {
        min: expect.closeTo(jumpedMin, 6),
        max: expect.closeTo(jumpedMax, 6),
      },
    });

    // Alt+ArrowLeft returns to the pre-jump zoomed viewport.
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowLeft",
          altKey: true,
          bubbles: true,
        }),
      );
    });
    await settle();
    expect(u.scales.x!.min).toBeCloseTo(zoomedMinBeforeJump, 6);
    expect(u.scales.x!.max).toBeCloseTo(zoomedMaxBeforeJump, 6);
  });

  it("AC4: PngExportPopover includes persisted Bookmarks On/Off toggle and composePrintSnapshot omits flags when Off", async () => {
    await mountAppWithCapture();
    const u = getUplot();
    const capture = useCaptureStore.getState().capture!;
    await act(async () => {
      useBookmarksStore.getState().addBookmark({
        sampleIndex: 4000,
        time: capture.timestamps[4000]!,
        label: "SnapshotFlag",
      });
    });
    await settle();

    // Default export settings include bookmarks: true
    expect(usePngExportStore.getState().settings).toEqual(PNG_EXPORT_DEFAULTS);
    expect(usePngExportStore.getState().settings.bookmarks).toBe(true);

    // Toggle Bookmarks Off via PngExportPopover
    await act(async () => {
      (
        document.querySelector(
          "[data-testid='png-export-gear']",
        ) as HTMLButtonElement
      ).click();
    });
    const offChip = document.querySelector(
      "[data-testid='png-bookmarks-off']",
    ) as HTMLButtonElement;
    expect(offChip).not.toBeNull();
    await act(async () => {
      offChip.click();
    });
    expect(usePngExportStore.getState().settings.bookmarks).toBe(false);

    // Pixel parity check: On draws flag pixels; Off omits them without changing live canvas.
    const layout = computeBookmarkLayout(u, getLiveRenderState(capture));
    expect(layout).toHaveLength(1);
    const flag = layout[0]!;
    const pxRatio = cssPxRatio(u);
    const plotLeftCss = u.bbox.left / pxRatio;
    const plotTopCss = u.bbox.top / pxRatio;

    const series = capture.channels.map((ch) => ({
      label: ch.name,
      color: DARK_THEME.traces[ch.name] ?? "#FFD700",
      show: true,
    }));
    const renderContext = buildPrintRenderContext(capture, series, "dark");

    const withBookmarks = await composePrintSnapshot(
      u,
      capture,
      {
        cursor1: DARK_THEME.cursor1,
        cursor2: DARK_THEME.cursor2,
        background: DARK_THEME.background,
        legend: [],
        selected: null,
      },
      {
        series,
        palette: "dark",
        omitBookmarks: false,
        renderContext,
        pixelRatio: 1,
      },
    );
    const withoutBookmarks = await composePrintSnapshot(
      u,
      capture,
      {
        cursor1: DARK_THEME.cursor1,
        cursor2: DARK_THEME.cursor2,
        background: DARK_THEME.background,
        legend: [],
        selected: null,
      },
      {
        series,
        palette: "dark",
        omitBookmarks: true,
        renderContext,
        pixelRatio: 1,
      },
    );

    const textRgb: [number, number, number] = [241, 245, 249]; // DARK_THEME.bookmarkText #F1F5F9
    expect(
      colorPresentInRegion(
        withBookmarks.canvas,
        plotLeftCss + flag.leftCss,
        plotTopCss + flag.topCss,
        flag.widthCss,
        flag.heightCss,
        textRgb,
      ),
    ).toBe(true);
    expect(
      colorPresentInRegion(
        withoutBookmarks.canvas,
        plotLeftCss + flag.leftCss,
        plotTopCss + flag.topCss,
        flag.widthCss,
        flag.heightCss,
        textRgb,
      ),
    ).toBe(false);

    // Live exporter produces valid PNG blob even when bookmarks are toggled Off.
    const blob = await useSnapshotStore.getState().exporter!(
      usePngExportStore.getState().settings,
    );
    expect(blob.type).toBe("image/png");
    expect(blob.size).toBeGreaterThan(200);
    // Live bookmarks remain intact after export with Bookmarks Off.
    expect(useViewportStore.getState().activeChannels.length).toBeGreaterThan(
      0,
    );
    expect(useBookmarksStore.getState().bookmarks).toHaveLength(1);
  });
});
