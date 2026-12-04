/**
 * `.oswf` v1 End-to-End round-trip, client-side privacy, signature detection,
 * reversible edit preservation, error-modal, and visual layout checks (`#378`).
 *
 * When `OSWF_SCREENSHOT_DIR` is set, writes desktop/narrow/popover/error
 * evidence PNGs to that directory for UI consistency inspection.
 */

import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, loadCapture, openApp, test } from "./support";

async function maybeScreenshot(
  page: import("@playwright/test").Page,
  fileName: string,
): Promise<void> {
  const dir = process.env.OSWF_SCREENSHOT_DIR?.trim();
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, fileName), fullPage: false });
}

test("100% client-side .fvf -> Save .oswf -> reopen under .bin extension as Primary and Compare, plus error modal", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openApp(page);

  const appOrigin = new URL(page.url()).origin;
  const outboundUploads: string[] = [];
  page.on("request", (req) => {
    if (!req.url().startsWith(appOrigin) || req.method() !== "GET") {
      outboundUploads.push(`${req.method()} ${req.url()}`);
    }
  });

  await loadCapture(page, "en4ch10k");

  await expect(page.getByTestId("save-oswf-button")).toBeVisible();
  await expect(page.getByTestId("save-oswf-options-button")).toBeVisible();

  // Apply non-destructive reversible edits: rename channel A & Invert ± channel B
  const badgeA = page.getByTestId("channel-badge-A");
  await badgeA.dblclick();
  const inputA = page.getByTestId("channel-name-input-A");
  await inputA.fill("Mains");
  await inputA.press("Enter");
  await expect(page.getByTestId("channel-badge-A")).toContainText("A: Mains");

  await page.getByTestId("channel-gear-B").click();
  const invertBtn = page.getByTestId("invert-toggle");
  await expect(invertBtn).toBeVisible();
  await invertBtn.click();
  await page.keyboard.press("Escape");

  await maybeScreenshot(page, "oswf-header-1440.png");

  // Open Save .oswf options popover, set custom filename, capture screenshot
  await page.getByTestId("save-oswf-options-button").click();
  await expect(page.getByTestId("oswf-export-popover")).toBeVisible();
  await page.getByTestId("oswf-filename-field").fill("bench-capture");
  await maybeScreenshot(page, "oswf-popover-1440.png");

  // Trigger client-side .oswf ZIP download
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTestId("save-oswf-button").click(),
  ]);
  expect(download.suggestedFilename()).toBe("bench-capture.oswf");

  const downloadPath = await download.path();
  const oswfBytes = readFileSync(downloadPath!);
  expect(oswfBytes.subarray(0, 4)).toEqual(
    Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  );

  // Return to landing and reopen the `.oswf` bytes under a misleading `.bin` extension
  await page.locator(".banner-lockup").click();
  await expect(page.getByTestId("hero-dropzone")).toBeVisible();

  await page.setInputFiles('[data-testid="file-picker-input"]', {
    name: "reopened-waveform.bin",
    mimeType: "application/octet-stream",
    buffer: oswfBytes,
  });

  await expect(page.locator(".banner-filename-text")).toContainText(
    "reopened-waveform.bin",
  );
  await expect(page.getByTestId("oscilloscope-container")).toBeVisible();
  await expect(page.getByTestId("channel-badge-A")).toContainText("A: Mains");
  await expect(page.locator(".banner-field-samples")).toContainText(
    "10,000 samples",
  );

  // Verify Invert ± restored reversibly on channel B
  await page.getByTestId("channel-gear-B").click();
  await expect(page.getByTestId("invert-toggle")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.keyboard.press("Escape");

  // Open same capture (with misleading extension) via Compare (+ Compare input)
  await page.setInputFiles('[data-testid="compare-picker-input"]', {
    name: "compare-waveform.dat",
    mimeType: "application/octet-stream",
    buffer: oswfBytes,
  });
  await expect(page.getByTestId("compare-file-name")).toContainText(
    "compare-waveform.dat",
  );
  await expect(page.getByTestId("channel-badge-Ref-A")).toContainText(
    "Ref-A: Mains",
  );

  // Narrow viewport 1024x768 header wrapping & zero horizontal overflow check
  await page.setViewportSize({ width: 1024, height: 768 });
  const hasHorizontalOverflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth,
  );
  expect(hasHorizontalOverflow).toBe(false);
  await maybeScreenshot(page, "oswf-compare-1024.png");

  // Upload a corrupt `.oswf` archive (ZIP signature + truncated body) -> ErrorModal
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.setInputFiles('[data-testid="file-picker-input"]', {
    name: "corrupt-archive.oswf",
    mimeType: "application/zip",
    buffer: Buffer.from([
      0x50, 0x4b, 0x03, 0x04, 0x00, 0x00, 0xde, 0xad, 0xbe, 0xef,
    ]),
  });

  await expect(page.getByTestId("error-modal")).toBeVisible();
  await expect(page.locator("#error-modal-title")).toContainText(
    /Invalid \.oswf Archive/i,
  );
  await maybeScreenshot(page, "oswf-error-modal-1440.png");

  expect(
    outboundUploads,
    "all .oswf encoding, decoding, and validation must remain 100% client-side",
  ).toEqual([]);
});
