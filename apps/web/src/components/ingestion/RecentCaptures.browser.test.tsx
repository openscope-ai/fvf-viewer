/**
 * Browser integration tests for the landing-only Recent Captures strip and
 * real IndexedDB + localStorage continuity (issue #290).
 */

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import fourChUrlQ from "../../../../../crates/fvf-wasm/tests/fixtures/synthetic/accepted-en-4ch-10000-10ms-div.fvf.bin?url";
import abd3ChUrlQ from "../../../../../crates/fvf-wasm/tests/fixtures/synthetic/nonsequential-abd-3ch-10000-20ms-div.fvf.bin?url";
import "../../index.css";
import { useBookmarksStore } from "../../state/bookmarksStore";
import { CaptureSession } from "../../state/captureSession";
import { useCaptureStore } from "../../state/captureStore";
import { useChannelDisplayStore } from "../../state/channelDisplayStore";
import { useCursorStore } from "../../state/cursorStore";
import {
  LOCAL_SESSIONS_STORAGE_KEY,
  RECENT_CAPTURES_STORAGE_KEY,
  clearAllRecentCaptures,
  useRecentCapturesStore,
} from "../../state/localSessionStore";
import { getRecentCapturesBlobStore } from "../../state/recentCapturesDb";
import { useViewportStore } from "../../state/viewportStore";
import FileIngestion from "./FileIngestion";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

async function fetchFixture(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  expect(res.ok, `fetching ${url}`).toBeTruthy();
  return res.arrayBuffer();
}

describe("RecentCapturesStrip (browser + real IndexedDB, #290)", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    localStorage.clear();
    await clearAllRecentCaptures();
    CaptureSession.resetSession();
    host = document.createElement("div");
    host.className = "app-frame";
    host.style.width = "1280px";
    host.style.height = "800px";
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    CaptureSession.resetSession();
    await clearAllRecentCaptures();
    localStorage.clear();
  });

  const renderLanding = async () => {
    await act(async () => {
      root.render(<FileIngestion />);
    });
  };

  it("stays hidden when empty and renders zero recent-captures-strip chrome", async () => {
    await renderLanding();
    await expect.element(page.getByTestId("hero-dropzone")).toBeVisible();
    expect(
      document.querySelector('[data-testid="recent-captures-strip"]'),
    ).toBeNull();
  });

  it("persists local workspace + bookmark continuity in real IndexedDB + localStorage and reopens in 1 click", async () => {
    const fvfBytes = await fetchFixture(fourChUrlQ);
    await act(async () => {
      await CaptureSession.ingestPrimary(
        fvfBytes.slice(0),
        "bench-four-ch.fvf",
      );
    });
    expect(useCaptureStore.getState().parseState).toBe("success");

    await act(async () => {
      useViewportStore.getState().setActiveChannels(["A", "C"]);
      useViewportStore.getState().setSelectedChannel("C");
      useViewportStore.getState().setBounds({ xMin: -0.02, xMax: 0.03 });
      useChannelDisplayStore.getState().setYScale("C", 200);
      useCursorStore.getState().setCursorActive("C1", true, 10000);
      useCursorStore.getState().setCursorSample("C1", 2500, 10000);
      useBookmarksStore.getState().addBookmark({
        sampleIndex: 1200,
        time: -0.038,
        label: "Rising pulse",
        channelId: "C",
      });
      CaptureSession.returnToLanding();
    });

    await renderLanding();
    await expect
      .element(page.getByTestId("recent-captures-strip"))
      .toBeVisible();
    await expect
      .element(page.getByTestId("recent-capture-open"))
      .toHaveTextContent("bench-four-ch.fvf");
    await expect
      .element(page.getByTestId("recent-capture-item"))
      .toHaveTextContent("4 ch");
    await expect
      .element(page.getByTestId("recent-capture-item"))
      .toHaveTextContent("10k pts");
    await expect
      .element(page.getByTestId("recent-capture-item"))
      .toHaveTextContent("1 bookmark");

    const fileKey = useRecentCapturesStore.getState().entries[0]!.fileKey;
    expect(await getRecentCapturesBlobStore().get(fileKey)).not.toBeNull();

    // Simulate memory teardown before 1-click reopen
    CaptureSession.resetSession();
    expect(useCaptureStore.getState().capture).toBeNull();

    await page.getByTestId("recent-capture-open").click();
    await vi.waitFor(() => {
      expect(useCaptureStore.getState().parseState).toBe("success");
    });

    expect(useCaptureStore.getState().fileName).toBe("bench-four-ch.fvf");
    expect(useViewportStore.getState().activeChannels).toEqual(["A", "C"]);
    expect(useViewportStore.getState().selectedChannel).toBe("C");
    expect(useViewportStore.getState().pendingInitialViewport?.x).toEqual({
      min: -0.02,
      max: 0.03,
    });
    expect(useChannelDisplayStore.getState().keyConfigs.C?.yScalePercent).toBe(
      200,
    );
    expect(useCursorStore.getState().c1Active).toBe(true);
    expect(useCursorStore.getState().c1SampleIndex).toBe(2500);
    expect(useBookmarksStore.getState().bookmarks).toHaveLength(1);
    expect(useBookmarksStore.getState().bookmarks[0]?.label).toBe(
      "Rising pulse",
    );
  });

  it("removes individual items immediately with × and clears everything with Clear all without confirmation", async () => {
    const buf1 = await fetchFixture(fourChUrlQ);
    const buf2 = await fetchFixture(abd3ChUrlQ);

    await act(async () => {
      await CaptureSession.ingestPrimary(buf1.slice(0), "first-run.fvf");
      CaptureSession.returnToLanding();
      await CaptureSession.ingestPrimary(buf2.slice(0), "second-run.fvf");
      CaptureSession.returnToLanding();
    });

    const entries = useRecentCapturesStore.getState().entries;
    expect(entries).toHaveLength(2);
    const firstKey = entries[0]!.fileKey; // second-run.fvf (MRU)
    const secondKey = entries[1]!.fileKey;

    await renderLanding();
    expect(
      document.querySelectorAll('[data-testid="recent-capture-item"]'),
    ).toHaveLength(2);

    // Click × on top item
    await page
      .getByLabelText("Remove second-run.fvf from recent captures")
      .click();
    await vi.waitFor(() => {
      expect(
        document.querySelectorAll('[data-testid="recent-capture-item"]'),
      ).toHaveLength(1);
    });
    expect(await getRecentCapturesBlobStore().get(firstKey)).toBeNull();
    expect(await getRecentCapturesBlobStore().get(secondKey)).not.toBeNull();

    // Click Clear all
    await page.getByTestId("recent-captures-clear-all").click();
    await vi.waitFor(() => {
      expect(
        document.querySelector('[data-testid="recent-captures-strip"]'),
      ).toBeNull();
    });
    expect(localStorage.getItem(RECENT_CAPTURES_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(LOCAL_SESSIONS_STORAGE_KEY)).toBeNull();
    expect(await getRecentCapturesBlobStore().get(secondKey)).toBeNull();
  });
});
