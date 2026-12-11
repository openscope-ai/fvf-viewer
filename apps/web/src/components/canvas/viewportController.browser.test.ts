/**
 * Direct interface-level tests for pure TypeScript `ViewportController`
 * (issue #356 AC4): exercises real uPlot lifecycle transitions against a bare
 * DOM host element with zero React mounting — Stack <-> Overlay toggle,
 * compare add/remove view preservation, first-paint gating, and display
 * transforms.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ViewportController, areAxesReady } from "./viewportController";
import type { ParsedCapture } from "../../types/capture";
import { useViewportStore } from "../../state/viewportStore";
import { useReferenceStore } from "../../state/referenceStore";
import { useChannelDisplayStore } from "../../state/channelDisplayStore";
import { useChannelNamesStore } from "../../state/channelNamesStore";
import { useLaneLayoutStore } from "../../state/laneLayoutStore";
import { usePaletteStore } from "../../state/paletteStore";
import { useThemeStore } from "../../state/themeStore";
import {
  createViewportSnapshot,
  useZoomHistoryStore,
} from "../../state/zoomHistoryStore";
import { resetSession } from "../../state/captureSession";

function makeCapture(channelNames: string[], amplitude = 10): ParsedCapture {
  const n = 200;
  const timestamps = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    timestamps[i] = (i - n / 2) * 1e-4;
  }
  return {
    timestamps,
    channels: channelNames.map((name, chIdx) => {
      const data = new Float32Array(n);
      for (let i = 0; i < n; i += 1) {
        data[i] = Math.sin((i / n) * Math.PI * 4 + chIdx) * amplitude;
      }
      return {
        name,
        label: `Input ${name}`,
        data,
        derived: false,
      };
    }),
    derivedChannels: [],
    warnings: [],
    metadata: {
      version: 1,
      flavor: "synthetic",
      timebaseRaw: "2 ms/Div",
      secondsPerDiv: 2e-3,
      timestamp14: "12000020260101",
      samples: n,
      deltaT: 1e-4,
      channels: channelNames.map((name) => ({
        name,
        label: `Input ${name}`,
        unit: "V",
        samples: n,
        deltaT: 1e-4,
        derived: false,
      })),
    },
  };
}

async function settle(ms = 60): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

describe("ViewportController (issue #356, pure TS without React)", () => {
  let host: HTMLDivElement;
  let controller: ViewportController;

  beforeEach(() => {
    window.localStorage.clear();
    resetSession();
    useChannelNamesStore.setState({
      fileKey: null,
      refFileKey: null,
      names: {},
    });
    useLaneLayoutStore.getState().equalize();
    usePaletteStore.getState().resetPalette();
    useThemeStore.getState().setTheme("dark");
    useZoomHistoryStore.getState().reset();

    host = document.createElement("div");
    host.style.width = "800px";
    host.style.height = "400px";
    document.body.appendChild(host);
    controller = new ViewportController(host);
  });

  afterEach(() => {
    controller.destroy();
    host.remove();
  });

  it("mounts uPlot, applies initial show->hide axis visibility, and handles Stack <-> Overlay toggle cleanly", async () => {
    const capture = makeCapture(["A", "B", "C"]);
    useViewportStore.getState().setActiveChannels(["A", "B"]);
    useViewportStore.getState().setSelectedChannel("A");
    useChannelDisplayStore.getState().setStackMode(false);

    controller.syncCapture(capture, null, { width: 800, height: 400 });
    const u = controller.getInstance();
    expect(u).not.toBeNull();
    // Initial visibility applied after show: true construction (issue #338)
    expect(u!.axes.find((a) => a.scale === "y0")?.show).toBe(true);
    expect(u!.axes.find((a) => a.scale === "y1")?.show).toBe(true);
    expect(u!.axes.find((a) => a.scale === "y2")?.show).toBe(false);

    await settle();
    expect(areAxesReady(u!)).toBe(true);

    const overlayY0Min = u!.scales.y0!.min!;
    const overlayY0Max = u!.scales.y0!.max!;

    // Transition to Stack mode: Y0 span expands to partition into 2 lanes
    useChannelDisplayStore.getState().setStackMode(true);
    controller.applyStackLayout(true, {});
    await settle();
    expect(u!.scales.y0!.max! - u!.scales.y0!.min!).toBeCloseTo(
      (overlayY0Max - overlayY0Min) * 2,
      1,
    );
    expect(controller.getPreStackMap().has("y0")).toBe(true);

    // Transition back to Overlay: restores saved pre-stack bounds and clears preStack
    useChannelDisplayStore.getState().setStackMode(false);
    controller.applyStackLayout(false, {});
    await settle();
    expect(u!.scales.y0!.min!).toBeCloseTo(overlayY0Min, 3);
    expect(u!.scales.y0!.max!).toBeCloseTo(overlayY0Max, 3);
    expect(controller.getPreStackMap().size).toBe(0);
  });

  it("preserves user X/Y zoom across compare add/remove remounts without wiping scales.x", async () => {
    const primary = makeCapture(["A", "B"]);
    const refCap = makeCapture(["A"], 5);
    const refLanes = [refCap.channels[0]!.data];

    useViewportStore.getState().setActiveChannels(["A", "B"]);
    useChannelDisplayStore.getState().setStackMode(false);
    controller.syncCapture(primary, null, { width: 800, height: 400 });
    await settle();

    // Zoom in on X and Y0
    const u1 = controller.getInstance()!;
    u1.setScale("x", { min: -0.004, max: 0.004 });
    u1.setScale("y0", { min: -5, max: 5 });
    await settle();

    // Add comparison capture -> remounts same primary capture with refLanes
    useReferenceStore.setState({
      capture: refCap,
      lanes: refLanes,
      refActiveChannels: ["Ref-A"],
    });
    controller.syncCapture(primary, refLanes, { width: 800, height: 400 });
    // Calling applyStackLayout before first paint must not wipe scales.x (issue #350)
    controller.applyStackLayout(false, {});
    await settle();

    const u2 = controller.getInstance()!;
    expect(u2).not.toBe(u1);
    expect(u2.scales.x?.min).toBeCloseTo(-0.004, 5);
    expect(u2.scales.x?.max).toBeCloseTo(0.004, 5);
    expect(u2.scales.y0?.min).toBeCloseTo(-5, 3);
    expect(u2.scales.y0?.max).toBeCloseTo(5, 3);
    expect(u2.series.length).toBe(4); // Time + A + B + Ref-A

    // Remove comparison capture -> remounts primary-only preserving zoomed bounds
    useReferenceStore.getState().clear();
    controller.syncCapture(primary, null, { width: 800, height: 400 });
    await settle();

    const u3 = controller.getInstance()!;
    expect(u3.scales.x?.min).toBeCloseTo(-0.004, 5);
    expect(u3.scales.x?.max).toBeCloseTo(0.004, 5);
    expect(u3.series.length).toBe(3); // Time + A + B
  });

  it("applies display transforms (scale, offset, invert) in place without remounting and updates custom names", async () => {
    const capture = makeCapture(["A", "B"], 10);
    useViewportStore.getState().setActiveChannels(["A", "B"]);

    controller.syncCapture(capture, null, { width: 800, height: 400 });
    await settle();
    const u = controller.getInstance()!;
    const rawSample = capture.channels[0]!.data[25]!;

    // Apply 200% scale, +3 offset, inverted on channel A
    const configs = {
      A: { yScalePercent: 200, offset: 3, inverted: true },
    };
    useChannelDisplayStore.setState({ keyConfigs: configs });
    controller.applyDisplayTransforms(configs);

    expect(controller.getInstance()).toBe(u); // in-place, no remount
    const transformed = u.data[1]![25]!;
    expect(transformed).toBeCloseTo(-rawSample * 2 + 3, 4);

    // Update custom channel name in place
    useChannelNamesStore.setState({ names: { A: "V_grid" } });
    controller.applyThemeOrNames("light", {}, { A: "V_grid" });
    expect(u.series[1]?.label).toBe("A: V_grid");
  });

  it("restores pre-stack Overlay bounds for hidden channels when exiting Stack mode (#383)", async () => {
    const capture = makeCapture(["A", "B"], 10);
    useViewportStore.getState().setActiveChannels(["A", "B"]);
    useViewportStore.getState().setSelectedChannel("A");
    expect(useChannelDisplayStore.getState().stackMode).toBe(true);

    controller.syncCapture(capture, null, { width: 800, height: 400 });
    await settle();
    const u = controller.getInstance()!;
    const expectedB = controller.getPreStackMap().get("y1")!;
    expect(expectedB).toBeDefined();
    expect(u.scales.y1!.max! - u.scales.y1!.min!).toBeCloseTo(
      (expectedB.max - expectedB.min) * 2,
      1,
    );

    // Hide channel B while in Stack mode, then switch to Overlay before re-showing B.
    useViewportStore.getState().setActiveChannels(["A"]);
    controller.setVisibilityAndSelection(["A"], "A", null);
    controller.applyStackLayout(true, {});
    await settle();

    useChannelDisplayStore.getState().setStackMode(false);
    controller.applyStackLayout(false, {});
    await settle();
    expect(controller.getPreStackMap().size).toBe(0);

    // Re-showing B in Overlay must surface unstacked bounds, not stale lane bounds.
    useViewportStore.getState().setActiveChannels(["A", "B"]);
    controller.setVisibilityAndSelection(["A", "B"], "A", null);
    await settle();
    expect(u.scales.y1!.min!).toBeCloseTo(expectedB.min, 3);
    expect(u.scales.y1!.max!).toBeCloseTo(expectedB.max, 3);

    // Also verify hiding all channels in Stack -> switching to Overlay restores preStack.
    useChannelDisplayStore.getState().setStackMode(true);
    controller.applyStackLayout(true, {});
    await settle();
    const expectedA = controller.getPreStackMap().get("y0")!;
    useViewportStore.getState().setActiveChannels([]);
    controller.setVisibilityAndSelection([], null, null);
    useChannelDisplayStore.getState().setStackMode(false);
    controller.applyStackLayout(false, {});
    await settle();
    expect(controller.getPreStackMap().size).toBe(0);
    useViewportStore.getState().setActiveChannels(["A"]);
    controller.setVisibilityAndSelection(["A"], "A", null);
    await settle();
    expect(u.scales.y0!.min!).toBeCloseTo(expectedA.min, 3);
    expect(u.scales.y0!.max!).toBeCloseTo(expectedA.max, 3);
  });

  it("adapts zoom-history snapshots across Stack <-> Overlay mode changes (#383)", async () => {
    const capture = makeCapture(["A", "B"], 10);
    useViewportStore.getState().setActiveChannels(["A", "B"]);
    useViewportStore.getState().setSelectedChannel("A");
    expect(useChannelDisplayStore.getState().stackMode).toBe(true);

    // Mount in default Stack mode -> pushes initial Stack snapshot (with preStack).
    controller.syncCapture(capture, null, { width: 800, height: 400 });
    await settle();
    const u = controller.getInstance()!;
    const fullXMin = u.scales.x!.min!;
    const fullXMax = u.scales.x!.max!;

    // Switch to Overlay, record full Overlay bounds, then zoom & push Overlay snapshot.
    useChannelDisplayStore.getState().setStackMode(false);
    controller.applyStackLayout(false, {});
    await settle();
    const overlayY0 = { min: u.scales.y0!.min!, max: u.scales.y0!.max! };
    const overlayY1 = { min: u.scales.y1!.min!, max: u.scales.y1!.max! };

    u.batch(() => {
      u.setScale("x", { min: -0.002, max: 0.002 });
      u.setScale("y0", { min: -4, max: 4 });
      u.setScale("y1", { min: -3, max: 3 });
    });
    useZoomHistoryStore.getState().push({
      x: { min: -0.002, max: 0.002 },
      y: { y0: { min: -4, max: 4 }, y1: { min: -3, max: 3 } },
    });

    // Navigate Back while in Overlay -> initial Stack fit adapts to Overlay fit bounds.
    useZoomHistoryStore.getState().goBack();
    const backReq = useZoomHistoryStore.getState().restoreRequest!;
    expect(backReq).not.toBeNull();
    controller.restoreSnapshot(backReq.target);
    await settle();

    expect(u.scales.x!.min!).toBeCloseTo(fullXMin, 6);
    expect(u.scales.x!.max!).toBeCloseTo(fullXMax, 6);
    expect(u.scales.y0!.min!).toBeCloseTo(overlayY0.min, 3);
    expect(u.scales.y0!.max!).toBeCloseTo(overlayY0.max, 3);
    expect(u.scales.y1!.min!).toBeCloseTo(overlayY1.min, 3);
    expect(u.scales.y1!.max!).toBeCloseTo(overlayY1.max, 3);
    expect(controller.getPreStackMap().size).toBe(0);

    // Switch back to Stack and navigate Forward -> zoomed Overlay snapshot adapts to Stack lanes.
    useChannelDisplayStore.getState().setStackMode(true);
    controller.applyStackLayout(true, {});
    await settle();
    useZoomHistoryStore.getState().goForward();
    const fwdReq = useZoomHistoryStore.getState().restoreRequest!;
    expect(fwdReq).not.toBeNull();
    controller.restoreSnapshot(fwdReq.target);
    await settle();

    expect(u.scales.x!.min!).toBeCloseTo(-0.002, 6);
    expect(u.scales.x!.max!).toBeCloseTo(0.002, 6);
    expect(u.scales.y0!.max! - u.scales.y0!.min!).toBeCloseTo(16, 2);
    expect(u.scales.y1!.max! - u.scales.y1!.min!).toBeCloseTo(12, 2);
    expect(controller.getPreStackMap().get("y0")).toEqual({ min: -4, max: 4 });
    expect(controller.getPreStackMap().get("y1")).toEqual({ min: -3, max: 3 });
  });

  it("preserves Compare channel bounds across zoom-history Back/Forward and Stack <-> Overlay transitions (#383)", async () => {
    const primary = makeCapture(["A", "B"], 10);
    const refCap = makeCapture(["A"], 5);
    const refLanes = [refCap.channels[0]!.data];

    useViewportStore.getState().setActiveChannels(["A", "B"]);
    useViewportStore.getState().setSelectedChannel("A");
    expect(useChannelDisplayStore.getState().stackMode).toBe(true);

    // 1. Mount primary in default Stack mode -> pushes pre-Compare initial snapshot (no y2).
    controller.syncCapture(primary, null, { width: 800, height: 400 });
    await settle();

    // 2. Add Compare File 2 (Ref-A on y2) -> preserves view across remount with 3 stacked lanes.
    useReferenceStore.setState({
      capture: refCap,
      lanes: refLanes,
      refActiveChannels: ["Ref-A"],
    });
    controller.syncCapture(primary, refLanes, { width: 800, height: 400 });
    await settle();

    const uWithRef = controller.getInstance()!;
    const expectedRefA = { ...controller.getPreStackMap().get("y2")! };
    expect(expectedRefA).toBeDefined();
    expect(uWithRef.scales.y2!.max! - uWithRef.scales.y2!.min!).toBeCloseTo(
      (expectedRefA.max - expectedRefA.min) * 3,
      2,
    );

    // 3. Zoom X and push Compare-era snapshot.
    uWithRef.setScale("x", { min: -0.002, max: 0.002 });
    const compareSnap = createViewportSnapshot(
      uWithRef,
      controller.getPreStackMap(),
    )!;
    expect(compareSnap.preStack?.y2).toBeDefined();
    useZoomHistoryStore.getState().push(compareSnap);

    // 4. Navigate Back to pre-Compare snapshot (which has no y2 entry).
    useZoomHistoryStore.getState().goBack();
    const backReq = useZoomHistoryStore.getState().restoreRequest!;
    expect(backReq.target.y.y2).toBeUndefined();
    expect(backReq.target.preStack?.y2).toBeUndefined();
    controller.restoreSnapshot(backReq.target);
    await settle();

    // 5. preStack keeps Ref-A's unstacked bounds and y2 remains 3-lane stacked.
    const restoredRefA = controller.getPreStackMap().get("y2");
    expect(restoredRefA?.min).toBeCloseTo(expectedRefA.min, 3);
    expect(restoredRefA?.max).toBeCloseTo(expectedRefA.max, 3);
    expect(uWithRef.scales.y2!.max! - uWithRef.scales.y2!.min!).toBeCloseTo(
      (expectedRefA.max - expectedRefA.min) * 3,
      2,
    );

    // 6. Switch to Overlay -> y2 restores Ref-A's unstacked fit bounds cleanly.
    useChannelDisplayStore.getState().setStackMode(false);
    controller.applyStackLayout(false, {});
    await settle();
    expect(controller.getPreStackMap().size).toBe(0);
    expect(uWithRef.scales.y2!.min!).toBeCloseTo(expectedRefA.min, 3);
    expect(uWithRef.scales.y2!.max!).toBeCloseTo(expectedRefA.max, 3);

    // 7. Return to Stack, remove Compare, and go Forward to the Compare-era snapshot -> drops stale y2.
    useChannelDisplayStore.getState().setStackMode(true);
    controller.applyStackLayout(true, {});
    await settle();

    useReferenceStore.getState().clear();
    controller.syncCapture(primary, null, { width: 800, height: 400 });
    await settle();

    const uPrimaryOnly = controller.getInstance()!;
    useZoomHistoryStore.getState().goForward();
    const fwdReq = useZoomHistoryStore.getState().restoreRequest!;
    expect(fwdReq.target.preStack?.y2).toBeDefined();
    controller.restoreSnapshot(fwdReq.target);
    await settle();

    expect(controller.getPreStackMap().has("y2")).toBe(false);
    const preY0 = controller.getPreStackMap().get("y0")!;
    expect(
      uPrimaryOnly.scales.y0!.max! - uPrimaryOnly.scales.y0!.min!,
    ).toBeCloseTo((preY0.max - preY0.min) * 2, 2);
  });
});
