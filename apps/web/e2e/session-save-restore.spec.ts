/**
 * End-to-end verification for issue #290:
 * - AC1: Save .oswf ▾ workspace/cursors (`Include` / `Data only`) & conditional
 *   Reference + Δt bundling (`With comparison` / `Primary only`) options.
 * - AC2: Atomic restoration of viewport, channels, transforms, Stack/Overlay,
 *   cursors (C1/C2/Y1/Y2, Δt lock, units), measurements, and bookmarks on reopen,
 *   plus clean Reset View over unmodified physical waveforms.
 * - AC3: Comparison-bundled .oswf primary restore (Primary + Reference + Δt),
 *   Reference-slot ingestion strips nested state, and Data-only default fit.
 * - AC4: Device-local preferences (theme, palette, CSV/PNG settings, persisted
 *   global cursor display / measurements-open) remain untouched across .oswf loads.
 * - AC5: Browser-local Recent captures continuity across reload, 1-click reopen,
 *   immediate × remove, and Clear all without confirmation.
 * - AC6: 100% client-side operation with zero outbound uploads.
 * - UI1: Anchored popover & landing recent-captures strip visual evidence at
 *   1440×900 & 1024×768 in Dark and Light themes with zero outer scroll.
 */

import { mkdirSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import {
  ctrlDragCursor,
  dragBoxZoom,
  expect,
  fixtureBasename,
  fixturePath,
  loadCapture,
  openApp,
  test,
} from "./support";

const SCREENSHOT_DIR = process.env["SESSION_SCREENSHOT_DIR"];

async function maybeCaptureScreenshot(page: Page, name: string): Promise<void> {
  if (!SCREENSHOT_DIR) return;
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, name) });
}

async function assertNoOuterScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => ({
    vertical: document.documentElement.scrollHeight > window.innerHeight + 1,
    horizontal: document.documentElement.scrollWidth > window.innerWidth + 1,
    scrollHeight: document.documentElement.scrollHeight,
    innerHeight: window.innerHeight,
  }));
  expect(overflow.vertical, JSON.stringify(overflow)).toBe(false);
  expect(overflow.horizontal, JSON.stringify(overflow)).toBe(false);
}

async function readPlotXBounds(
  page: Page,
): Promise<{ min: number; max: number } | null> {
  return page.evaluate(() => {
    for (const el of document.querySelectorAll("*")) {
      const u = (
        el as {
          __uplot?: { scales?: { x?: { min?: number; max?: number } } };
        }
      ).__uplot;
      if (
        u?.scales?.x &&
        typeof u.scales.x.min === "number" &&
        typeof u.scales.x.max === "number"
      ) {
        return { min: u.scales.x.min, max: u.scales.x.max };
      }
    }
    return null;
  });
}

test.describe("Issue #290: Portable .oswf workspace, comparison bundling & local continuity", () => {
  test("saves and restores full workspace + comparison + Δt, preserves device prefs, and manages local recent captures cleanly", async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    const outboundUploads: string[] = [];
    page.on("request", (req) => {
      if (req.method() !== "GET" && req.method() !== "HEAD") {
        outboundUploads.push(`${req.method()} ${req.url()}`);
      }
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);

    // UI1: empty landing hides recent-captures-strip completely.
    await expect(page.getByTestId("recent-captures-strip")).toHaveCount(0);
    await maybeCaptureScreenshot(page, "01-landing-empty-1440x900.png");

    // Load Primary .fvf
    await loadCapture(page, "en4ch10k");
    const fullBounds = await readPlotXBounds(page);
    expect(fullBounds).not.toBeNull();
    const fullSpan = fullBounds!.max - fullBounds!.min;
    expect(fullSpan).toBeGreaterThan(0);

    // AC1: Save .oswf ▾ defaults View & cursors to Include and hides Dataset until Compare is active.
    await page.getByTestId("save-oswf-options-button").click();
    await expect(page.getByTestId("oswf-export-popover")).toBeVisible();
    await expect(page.getByTestId("oswf-workspace-include")).toBeVisible();
    await expect(page.getByTestId("oswf-workspace-include")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.getByTestId("oswf-workspace-data-only")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await expect(page.getByTestId("oswf-ref-with-comparison")).toHaveCount(0);
    await maybeCaptureScreenshot(
      page,
      "02-save-popover-single-dark-1440x900.png",
    );
    await page.getByTestId("oswf-popover-close").click();

    // Verify Light theme styling & capture visual evidence
    await page.getByTestId("theme-toggle-button").click();
    await expect(page.getByTestId("oscilloscope-container")).toHaveAttribute(
      "data-theme",
      "light",
    );
    await page.getByTestId("channel-gear-A").click();
    await expect(page.getByTestId("badge-config-popover")).toBeVisible();
    await page.getByTestId("hero-color-square").click();
    await page.getByTestId("config-swatch-#FF4444").click();
    await page.getByTestId("popover-close").click();
    await maybeCaptureScreenshot(page, "03-workspace-light-1440x900.png");

    // Return to Dark theme for dark popover comparison evidence
    await page.getByTestId("theme-toggle-button").click();
    await expect(page.getByTestId("oscilloscope-container")).toHaveAttribute(
      "data-theme",
      "dark",
    );

    // Customize workspace: zoom, overlay mode, cursors + Δt lock + ms unit, measurements, bookmark, File 2 + non-zero Δt
    await dragBoxZoom(page, { x: 0.22, y: 0.2 }, { x: 0.72, y: 0.8 });
    await expect(page.getByTestId("zoom-history-back")).toBeEnabled();
    const zoomedBounds = await readPlotXBounds(page);
    expect(zoomedBounds).not.toBeNull();
    const zoomedSpan = zoomedBounds!.max - zoomedBounds!.min;
    expect(zoomedSpan).toBeLessThan(fullSpan * 0.8);

    await page.getByTestId("stack-mode-overlay").click();
    await expect(page.getByTestId("stack-mode-overlay")).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // Activate C1 + C2, move C1, enable Δt lock + ms time unit
    await page.getByTestId("cursor-toggle-c1").click();
    await page.getByTestId("cursor-toggle-c2").click();
    await ctrlDragCursor(page, "c1", 64);
    await page.getByTestId("cursor-gear-c1").click();
    await page.getByTestId("setting-delta-lock").click();
    await page.getByTestId("setting-time-ms").click();
    await page.getByTestId("popover-close").click();
    await expect(page.getByTestId("cursor-dt-lock-badge")).toBeVisible();

    // Load File 2 Reference capture and align to produce non-zero timeSlipSamples
    // before opening docked bottom panels so the readout card has full plot height.
    await page.setInputFiles(
      '[data-testid="compare-picker-input"]',
      fixturePath("abd3ch"),
    );
    await expect(page.getByTestId("channel-badge-Ref-A")).toBeVisible();
    await expect(page.getByTestId("align-at-cursors-btn")).toBeVisible();
    await page.getByTestId("align-at-cursors-btn").click();
    const expectedSlipTitle = await page
      .getByTestId("align-at-cursors-btn")
      .getAttribute("title");
    expect(expectedSlipTitle).toBeTruthy();
    expect(expectedSlipTitle).not.toContain("current slip 0.000000 s");

    // Add a bookmark (#289)
    await page.getByTestId("bookmarks-toggle-button").click();
    await page.getByTestId("bookmarks-add-button").click();
    await expect(page.getByTestId("bookmark-editor-popover")).toBeVisible();
    await page.getByTestId("bookmark-label-input").fill("Session Marker");
    await page.getByTestId("bookmark-save-button").click();
    await expect(page.getByTestId("bookmark-row")).toHaveCount(1);
    await expect(page.getByTestId("bookmarks-count-badge")).toHaveText("1");
    await page.getByTestId("bookmarks-close-button").click();

    // Open Save .oswf ▾ popover -> Dataset row appears with With comparison selected
    await page.getByTestId("save-oswf-options-button").click();
    await expect(page.getByTestId("oswf-export-popover")).toBeVisible();
    await expect(page.getByTestId("oswf-ref-with-comparison")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.getByTestId("oswf-ref-primary-only")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await expect(page.getByTestId("oswf-ref-with-comparison")).toBeVisible();
    await maybeCaptureScreenshot(
      page,
      "04-save-popover-compare-dark-1440x900.png",
    );

    // Check 1024×768 responsiveness: popover stays inside viewport, zero horizontal overflow
    await page.getByTestId("oswf-popover-close").click();
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.getByTestId("save-oswf-options-button").click();
    await expect(page.getByTestId("oswf-export-popover")).toBeVisible();
    await expect(page.getByTestId("oswf-ref-with-comparison")).toBeVisible();
    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(hasHorizontalOverflow).toBe(false);
    const popoverBox = await page
      .getByTestId("oswf-export-popover")
      .boundingBox();
    expect(popoverBox).not.toBeNull();
    expect(popoverBox!.x).toBeGreaterThanOrEqual(0);
    expect(popoverBox!.x + popoverBox!.width).toBeLessThanOrEqual(1024);
    expect(popoverBox!.y).toBeGreaterThanOrEqual(0);
    expect(popoverBox!.y + popoverBox!.height).toBeLessThanOrEqual(768);
    await maybeCaptureScreenshot(page, "05-save-popover-compare-1024x768.png");
    await page.getByTestId("oswf-popover-close").click();
    await page.setViewportSize({ width: 1440, height: 900 });

    // Configure measurements panel (open: true, gating: full, stats: true) before saving
    await page.getByTestId("measurements-toggle-button").click();
    await expect(
      page.getByTestId("amplitude-measurements-panel"),
    ).toBeVisible();
    await page.getByTestId("gating-mode-full").click();
    await page.getByTestId("stats-toggle").click();
    await expect(page.getByTestId("measurements-stats-table")).toBeVisible();

    // Save comparison + workspace .oswf
    const compareDownloadPromise = page.waitForEvent("download");
    await page.getByTestId("save-oswf-button").click();
    const compareDownload = await compareDownloadPromise;
    const compareOswfPath = testInfo.outputPath("session-compare.oswf");
    await compareDownload.saveAs(compareOswfPath);

    // Save Data only + Primary only .oswf
    if (!(await page.getByTestId("oswf-export-popover").isVisible())) {
      await page.getByTestId("save-oswf-options-button").click();
      await expect(page.getByTestId("oswf-export-popover")).toBeVisible();
    }
    await page.getByTestId("oswf-workspace-data-only").click();
    await page.getByTestId("oswf-ref-primary-only").click();
    const dataOnlyDownloadPromise = page.waitForEvent("download");
    await page.getByTestId("save-oswf-button").click();
    const dataOnlyDownload = await dataOnlyDownloadPromise;
    const dataOnlyOswfPath = testInfo.outputPath("session-data-only.oswf");
    await dataOnlyDownload.saveAs(dataOnlyOswfPath);

    // Return to landing & reload browser -> verify Recent captures continuity (AC5)
    await page.getByTestId("brand-lockup").click();
    await expect(page.getByTestId("hero-dropzone")).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("hero-dropzone")).toBeVisible();
    await expect(page.getByTestId("recent-captures-strip")).toBeVisible();
    await expect(page.getByTestId("recent-capture-open").first()).toContainText(
      fixtureBasename("en4ch10k"),
    );
    await expect(page.getByTestId("recent-capture-item").first()).toContainText(
      "1 bookmark",
    );
    await maybeCaptureScreenshot(page, "06-landing-recent-1440x900.png");

    await page.setViewportSize({ width: 1024, height: 768 });
    await assertNoOuterScroll(page);
    await maybeCaptureScreenshot(page, "07-landing-recent-1024x768.png");
    await page.setViewportSize({ width: 1440, height: 900 });

    // 1-click reopen from Recent captures restores cursors, zoomed bounds & bookmark
    await page.getByTestId("recent-capture-open").first().click();
    await expect(page.getByTestId("oscilloscope-container")).toBeVisible();
    await expect(page.locator(".u-over")).toBeVisible();
    await expect(page.getByTestId("bookmarks-count-badge")).toHaveText("1");
    await expect(page.getByTestId("cursor-toggle-c1")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const recentBounds = await readPlotXBounds(page);
    expect(recentBounds).not.toBeNull();
    expect(recentBounds!.max - recentBounds!.min).toBeCloseTo(zoomedSpan, 4);

    // AC4: configure distinct device-local prefs before opening comparison-bundled .oswf
    await page.getByTestId("brand-lockup").click();
    await expect(page.getByTestId("hero-dropzone")).toBeVisible();
    await page.evaluate(() => {
      localStorage.setItem("fvf.viewport-theme", "light");
      localStorage.setItem("fvf.measurements-open", "false");
      localStorage.setItem(
        "fvf.cursor-display",
        JSON.stringify({
          timeUnit: "µs",
          frequencyUnit: "MHz",
          voltageUnit: "dBV",
          lineStyles: { C1: "solid", C2: "solid" },
          bindings: { C1: "all", C2: "all" },
          deltaLocked: false,
          findFeatures: { C1: "rising", C2: "rising" },
        }),
      );
      localStorage.setItem(
        "fvf.csv-export",
        JSON.stringify({ delimiter: "semicolon", dataset: "primary" }),
      );
    });
    await page.reload();
    await expect(page.getByTestId("hero-dropzone")).toBeVisible();

    // Open comparison-bundled .oswf (AC2 + AC3 + AC4)
    await page.setInputFiles(
      '[data-testid="file-picker-input"]',
      compareOswfPath,
    );
    await expect(page.getByTestId("oscilloscope-container")).toBeVisible();
    await expect(page.locator(".u-over")).toBeVisible();
    await expect(page.getByTestId("channel-badge-Ref-A")).toBeVisible();
    await expect(page.getByTestId("stack-mode-overlay")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.getByTestId("cursor-toggle-c1")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.getByTestId("cursor-toggle-c2")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.getByTestId("cursor-dt-lock-badge")).toBeVisible();
    await expect(page.getByTestId("bookmarks-count-badge")).toHaveText("1");
    await expect(
      page.getByTestId("amplitude-measurements-panel"),
    ).toBeVisible();
    await expect(page.getByTestId("gating-mode-full")).toHaveClass(
      /\bactive\b/,
    );
    await expect(page.getByTestId("measurements-stats-table")).toBeVisible();
    await expect(page.getByTestId("align-at-cursors-btn")).toHaveAttribute(
      "title",
      expectedSlipTitle!,
    );

    const restoredBounds = await readPlotXBounds(page);
    expect(restoredBounds).not.toBeNull();
    expect(restoredBounds!.min).toBeCloseTo(zoomedBounds!.min, 5);
    expect(restoredBounds!.max).toBeCloseTo(zoomedBounds!.max, 5);

    // AC4: device-local theme, palette & persisted cursor/measurement/CSV storage untouched
    await expect(page.getByTestId("oscilloscope-container")).toHaveAttribute(
      "data-theme",
      "light",
    );
    const storedAfterOswf = await page.evaluate(() => ({
      theme: localStorage.getItem("fvf.viewport-theme"),
      measOpen: localStorage.getItem("fvf.measurements-open"),
      cursorDisplay: JSON.parse(
        localStorage.getItem("fvf.cursor-display") ?? "{}",
      ),
      csvExport: JSON.parse(localStorage.getItem("fvf.csv-export") ?? "{}"),
      palette: JSON.parse(localStorage.getItem("fvf.channel-palette") ?? "{}"),
    }));
    expect(storedAfterOswf.theme).toBe("light");
    expect(storedAfterOswf.measOpen).toBe("false");
    expect(storedAfterOswf.cursorDisplay.timeUnit).toBe("µs");
    expect(storedAfterOswf.csvExport.delimiter).toBe("semicolon");
    expect(storedAfterOswf.palette.A?.color).toBe("#ff4444");

    // Close the docked Measurements panel after asserting it restored so the
    // Light-theme screenshot also shows the restored canvas, cursors & bookmarks.
    await page.getByTestId("measurements-close-button").click();
    await maybeCaptureScreenshot(
      page,
      "08-restored-workspace-light-1440x900.png",
    );

    // Reset View restores clean full fit + zeros slip while preserving bookmarks
    await page.getByTestId("reset-view-button").click();
    await expect(page.getByTestId("align-at-cursors-btn")).toHaveAttribute(
      "title",
      /current slip 0\.000000 s/,
    );
    const resetBounds = await readPlotXBounds(page);
    expect(resetBounds).not.toBeNull();
    expect(resetBounds!.max - resetBounds!.min).toBeCloseTo(fullSpan, 4);
    await expect(page.getByTestId("bookmarks-count-badge")).toHaveText("1");

    // AC3: Dropping comparison-bundled .oswf into Reference slot strips nested workspace/reference/annotations
    await page.getByTestId("brand-lockup").click();
    await loadCapture(page, "minute2ch");
    await page.getByTestId("bookmarks-toggle-button").click();
    await page.getByTestId("bookmarks-add-button").click();
    await expect(page.getByTestId("bookmark-editor-popover")).toBeVisible();
    await page
      .getByTestId("bookmark-label-input")
      .fill("Minute Primary Marker");
    await page.getByTestId("bookmark-save-button").click();
    await page.getByTestId("bookmarks-close-button").click();
    await expect(page.getByTestId("bookmarks-count-badge")).toHaveText("1");

    await page.setInputFiles(
      '[data-testid="compare-picker-input"]',
      compareOswfPath,
    );
    await expect(page.getByTestId("channel-badge-Ref-A")).toBeVisible();
    await expect(page.locator(".banner-filename-text").first()).toContainText(
      fixtureBasename("minute2ch"),
    );
    await expect(page.locator(".banner-filename-text").nth(1)).toContainText(
      "session-compare.oswf",
    );
    await expect(page.getByTestId("bookmarks-count-badge")).toHaveText("1");

    // AC3: Data-only .oswf opens cleanly at default fit without bundled reference or workspace cursors
    await page.setInputFiles(
      '[data-testid="file-picker-input"]',
      dataOnlyOswfPath,
    );
    await expect(page.getByTestId("oscilloscope-container")).toBeVisible();
    await expect(page.getByTestId("channel-badge-Ref-A")).toHaveCount(0);
    await expect(page.getByTestId("cursor-toggle-c1")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await expect(page.getByTestId("amplitude-measurements-panel")).toHaveCount(
      0,
    );

    // Per-item × remove & Clear all without confirmation dialogs
    await page.getByTestId("brand-lockup").click();
    await expect(page.getByTestId("recent-captures-strip")).toBeVisible();
    const initialCount = await page.getByTestId("recent-capture-item").count();
    expect(initialCount).toBeGreaterThanOrEqual(2);

    await page.getByTestId("recent-capture-remove").first().click();
    await expect(page.getByTestId("recent-capture-item")).toHaveCount(
      initialCount - 1,
    );

    await page.getByTestId("recent-captures-clear-all").click();
    await expect(page.getByTestId("recent-captures-strip")).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId("recent-captures-strip")).toHaveCount(0);

    // AC6: zero outbound uploads or POST/PUT/PATCH requests
    expect(outboundUploads).toEqual([]);
  });
});
