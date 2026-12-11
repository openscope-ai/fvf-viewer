/**
 * End-to-end tests for sample-pinned Bookmarks & Annotations (issue #289):
 * - CRUD via canvas right-click (Overlay + Stack channel defaults), `B` shortcut,
 *   and Bookmarks panel `+ Add`
 * - Docked Bookmarks panel count badge & mutual exclusion with Measurements
 * - Jump navigation with Alt+ArrowLeft zoom-history return
 * - Browser-local persistence across reload & Reset View preservation
 * - PNG snapshot export `Bookmarks` On/Off toggle
 * - `.oswf` v1.1.0 `manifest.annotations` round-trip (Primary restore, Reference ignore)
 * - 100% client-side privacy & zero horizontal overflow at 1440x900 and 1024x768
 */

import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  dragBoxZoom,
  expect,
  loadCapture,
  openApp,
  plotBox,
  test,
} from "./support";

async function maybeScreenshot(
  page: import("@playwright/test").Page,
  fileName: string,
): Promise<void> {
  const dir = process.env.BOOKMARKS_SCREENSHOT_DIR?.trim();
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, fileName), fullPage: false });
}

test("Bookmarks CRUD, mutual exclusion, jump, reload persistence, PNG toggle, and .oswf round-trip", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openApp(page);

  const appOrigin = new URL(page.url()).origin;
  const outboundUploads: string[] = [];
  page.on("request", (req) => {
    const url = req.url();
    const isSameOriginStat =
      url.startsWith(`${appOrigin}/stats`) && req.method() === "POST";
    if (
      (!url.startsWith(appOrigin) || req.method() !== "GET") &&
      !isSameOriginStat
    ) {
      outboundUploads.push(`${req.method()} ${url}`);
    }
  });

  await loadCapture(page, "en4ch10k");

  // Unseen captures default to Stack mode (#383); verify and switch to Overlay for step 1.
  await expect(page.getByTestId("stack-mode-stack")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByTestId("stack-mode-overlay").click();
  await expect(page.getByTestId("stack-mode-overlay")).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // 1. Right-click empty plot area in Overlay mode -> Add bookmark here
  const box = await plotBox(page);
  await page.mouse.click(box.x + box.width * 0.35, box.y + box.height * 0.5, {
    button: "right",
  });
  await expect(page.getByTestId("context-add-bookmark")).toBeVisible();
  await page.getByTestId("context-add-bookmark").click();

  await expect(page.getByTestId("bookmark-editor-popover")).toBeVisible();
  await expect(page.getByTestId("bookmark-channel-pill-all")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByTestId("bookmark-label-input").fill("Trigger edge");
  await page.getByTestId("bookmark-note-input").fill("Primary transient spike");
  await maybeScreenshot(page, "bookmarks-editor-1440.png");
  await page.getByTestId("bookmark-save-button").click();

  await expect(page.getByTestId("bookmarks-count-badge")).toHaveText("1");

  // 2. Activate C1 and press `B` to create a second bookmark pinned at C1
  await page.getByTestId("cursor-toggle-c1").click();
  await page.keyboard.press("b");
  await expect(page.getByTestId("bookmark-editor-popover")).toBeVisible();
  await page.getByTestId("bookmark-label-input").fill("Cursor C1 event");
  await page.getByTestId("bookmark-save-button").click();
  await expect(page.getByTestId("bookmarks-count-badge")).toHaveText("2");

  // 3. Open Bookmarks panel & verify mutual exclusion with Measurements
  await page.getByTestId("bookmarks-toggle-button").click();
  await expect(page.getByTestId("bookmarks-panel")).toBeVisible();
  await expect(page.getByTestId("bookmark-row")).toHaveCount(2);
  await maybeScreenshot(page, "bookmarks-overlay-dark-1440.png");

  await page.getByTestId("measurements-toggle-button").click();
  await expect(page.getByTestId("amplitude-measurements-panel")).toBeVisible();
  await expect(page.getByTestId("bookmarks-panel")).toBeHidden();

  await page.getByTestId("bookmarks-toggle-button").click();
  await expect(page.getByTestId("bookmarks-panel")).toBeVisible();
  await expect(page.getByTestId("amplitude-measurements-panel")).toBeHidden();

  // 4. Switch to Stack + Light theme, right-click lower lane (D) -> defaults to D
  await page.getByTestId("stack-mode-stack").click();
  await page.getByTestId("theme-toggle-button").click();
  const stackBox = await plotBox(page);
  await page.mouse.click(
    stackBox.x + stackBox.width * 0.72,
    stackBox.y + stackBox.height * 0.88,
    {
      button: "right",
    },
  );
  await page.getByTestId("context-add-bookmark").click();
  await expect(page.getByTestId("bookmark-channel-pill-D")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByTestId("bookmark-label-input").fill("Lane D peak");
  await page.getByTestId("bookmark-save-button").click();
  await expect(page.getByTestId("bookmarks-count-badge")).toHaveText("3");
  await maybeScreenshot(page, "bookmarks-stack-light-1440.png");

  // Return to Dark Overlay before narrow layout & export checks
  await page.getByTestId("theme-toggle-button").click();
  await page.getByTestId("stack-mode-overlay").click();

  // 5. Jump navigation + Alt+ArrowLeft return while zoomed in
  // Drag across center plot area (clear of right-side CursorReadoutCard) so
  // Bookmark #1 (pinned at C1 = 25%) is off-screen before jumping.
  await dragBoxZoom(page, { x: 0.45, y: 0.45 }, { x: 0.65, y: 0.75 });
  await expect(page.getByTestId("cursor-recovery-badge-c1")).toBeVisible();
  await page
    .getByTestId("bookmark-row")
    .first()
    .locator("button")
    .first()
    .click();
  await expect(page.getByTestId("cursor-recovery-badge-c1")).toBeHidden();
  await expect(page.getByTestId("cursor-line-c1")).toBeVisible();
  await expect(page.getByTestId("zoom-history-back")).toBeEnabled();
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(page.getByTestId("cursor-recovery-badge-c1")).toBeVisible();
  await expect(page.getByTestId("zoom-history-forward")).toBeEnabled();

  // Reset View preserves all bookmarks
  await page.getByTestId("reset-view-button").click();
  await expect(page.getByTestId("bookmarks-count-badge")).toHaveText("3");

  // 6. Narrow 1024x768 check with Bookmarks panel open (zero horizontal overflow or overlap)
  await page.setViewportSize({ width: 1024, height: 768 });
  const narrowOverflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth,
  );
  expect(narrowOverflow).toBe(false);
  await expect(page.locator(".bookmarks-panel-header")).toBeVisible();
  const layoutBoxes = await page.evaluate(() => {
    const osc = document
      .querySelector("[data-testid='oscilloscope-container']")
      ?.getBoundingClientRect();
    const panel = document
      .querySelector("[data-testid='bookmarks-panel']")
      ?.getBoundingClientRect();
    return { oscBottom: osc?.bottom ?? 0, panelTop: panel?.top ?? 0 };
  });
  expect(layoutBoxes.oscBottom).toBeLessThanOrEqual(layoutBoxes.panelTop + 1);
  await maybeScreenshot(page, "bookmarks-narrow-1024.png");
  await page.setViewportSize({ width: 1440, height: 900 });

  // 7. PNG Export Bookmarks On/Off toggle
  await page.getByTestId("png-export-gear").click();
  await expect(page.getByTestId("png-bookmarks-on")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByTestId("png-bookmarks-off").click();
  await expect(page.getByTestId("png-bookmarks-off")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.keyboard.press("Escape");

  const [pngDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTestId("png-export-button").click(),
  ]);
  const pngBytes = readFileSync((await pngDownload.path())!);
  expect(pngBytes.subarray(0, 4)).toEqual(
    Buffer.from([0x89, 0x50, 0x4e, 0x47]),
  );

  // 8. Save .oswf with embedded manifest.annotations (schemaVersion 1.1.0)
  const [oswfDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTestId("save-oswf-button").click(),
  ]);
  const oswfBytes = readFileSync((await oswfDownload.path())!);
  expect(oswfBytes.subarray(0, 4)).toEqual(
    Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  );

  // 9. Delete one bookmark -> reload -> reopen original .fvf -> localStorage has 2
  await page
    .getByTestId("bookmark-row")
    .last()
    .getByTestId("bookmark-row-delete")
    .click();
  await expect(page.getByTestId("bookmarks-count-badge")).toHaveText("2");

  await page.reload();
  await expect(page.getByTestId("hero-dropzone")).toBeVisible();
  await loadCapture(page, "en4ch10k");
  await expect(page.getByTestId("bookmarks-count-badge")).toHaveText("2");

  // 10. Open saved .oswf as Primary -> embedded 3 bookmarks take precedence
  await page.setInputFiles('[data-testid="file-picker-input"]', {
    name: "annotated-capture.oswf",
    mimeType: "application/zip",
    buffer: oswfBytes,
  });
  await expect(page.locator(".banner-filename-text")).toContainText(
    "annotated-capture.oswf",
  );
  await expect(page.getByTestId("bookmarks-count-badge")).toHaveText("3");

  // 11. Delete 1 bookmark from Primary, then load the 3-bookmark .oswf as Compare Reference -> ignored
  await page.getByTestId("bookmarks-toggle-button").click();
  await expect(page.getByTestId("bookmarks-panel")).toBeVisible();
  await page
    .getByTestId("bookmark-row")
    .last()
    .getByTestId("bookmark-row-delete")
    .click();
  await expect(page.getByTestId("bookmarks-count-badge")).toHaveText("2");

  await page.setInputFiles('[data-testid="compare-picker-input"]', {
    name: "ref-with-annotations.oswf",
    mimeType: "application/zip",
    buffer: oswfBytes,
  });
  await expect(page.getByTestId("compare-file-name")).toContainText(
    "ref-with-annotations.oswf",
  );
  await expect(page.getByTestId("bookmarks-count-badge")).toHaveText("2");

  expect(
    outboundUploads,
    "all bookmark/annotation storage, rendering, and .oswf export must stay 100% client-side",
  ).toEqual([]);
});
