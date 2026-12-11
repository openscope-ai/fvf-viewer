/**
 * Bookmark interaction uPlot plugin (issue #289):
 * - Left-click on a bookmark flag opens the anchored edit popover (intercepting
 *   `mousedown` / `mouseup` before `boxZoomPlugin` or trace focus selection).
 * - Right-click (`contextmenu`) on a bookmark flag offers Edit / Delete;
 *   right-click on empty plot area snaps to the nearest Primary sampleIndex
 *   and offers `Add bookmark here` (defaulting Channel to `All` in Overlay
 *   mode or the clicked Primary lane in Stack mode).
 * - Hovering a flag updates cursor pointer and notifies the hover tooltip host.
 */

import type uPlot from "uplot";
import { resolveBookmarkTime } from "../../../capture/bookmarks";
import type { CaptureBookmark, ParsedCapture } from "../../../types/capture";
import { findNearestSampleIndex } from "../../cursors/cursorPlugin";
import { hitTestBookmarkFlag, type BookmarkFlagRect } from "../bookmarkMarkers";
import type { ChartRenderState } from "../chartRenderState";
import { laneBandsCss } from "../stackLaneDecorations";

const FLAG_CLICK_DRAG_LIMIT_PX = 8;

export type BookmarkContextMenuEvent =
  | {
      kind: "empty";
      sampleIndex: number;
      time: number;
      defaultChannelId?: string;
      clientX: number;
      clientY: number;
    }
  | {
      kind: "flag";
      bookmark: CaptureBookmark;
      clientX: number;
      clientY: number;
    };

export interface BookmarkHoverEvent {
  rect: BookmarkFlagRect;
  screenLeft: number;
  screenTop: number;
  screenWidth: number;
  screenHeight: number;
}

export interface BookmarkPluginOptions {
  getCapture: () => ParsedCapture | null;
  getRenderState: (capture: ParsedCapture) => ChartRenderState;
  onContextMenu?: (event: BookmarkContextMenuEvent) => void;
  onFlagClick?: (
    bookmark: CaptureBookmark,
    clientX: number,
    clientY: number,
  ) => void;
  onHoverChange?: (hover: BookmarkHoverEvent | null) => void;
  onHoverPointChange?: (point: { xCss: number; yCss: number } | null) => void;
}

export function bookmarkPlugin(options: BookmarkPluginOptions): uPlot.Plugin {
  let uplot: uPlot | null = null;
  let plotArea: HTMLElement | null = null;
  let hoveredFlagId: string | null = null;
  let pendingFlagClick: {
    bookmark: CaptureBookmark;
    startX: number;
    startY: number;
  } | null = null;

  function toPlotPoint(event: MouseEvent): { x: number; y: number } {
    const rect = plotArea!.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(event.clientX - rect.left, rect.width)),
      y: Math.max(0, Math.min(event.clientY - rect.top, rect.height)),
    };
  }

  function clearHover(): void {
    if (hoveredFlagId !== null) {
      hoveredFlagId = null;
      if (plotArea && plotArea.style.cursor === "pointer") {
        plotArea.style.cursor = "";
      }
      options.onHoverChange?.(null);
    }
  }

  function onMouseMove(event: MouseEvent): void {
    if (!uplot || !plotArea) return;
    const capture = options.getCapture();
    if (!capture) {
      clearHover();
      options.onHoverPointChange?.(null);
      return;
    }
    const point = toPlotPoint(event);
    options.onHoverPointChange?.({ xCss: point.x, yCss: point.y });

    const state = options.getRenderState(capture);
    const hit = hitTestBookmarkFlag(uplot, state, point);
    if (!hit) {
      clearHover();
      return;
    }

    hoveredFlagId = hit.bookmark.id;
    plotArea.style.cursor = "pointer";
    const overRect = plotArea.getBoundingClientRect();
    options.onHoverChange?.({
      rect: hit,
      screenLeft: overRect.left + hit.leftCss,
      screenTop: overRect.top + hit.topCss,
      screenWidth: hit.widthCss,
      screenHeight: hit.heightCss,
    });
  }

  function onMouseLeave(): void {
    options.onHoverPointChange?.(null);
    clearHover();
  }

  function onMouseDown(event: MouseEvent): void {
    if (
      !uplot ||
      !plotArea ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    ) {
      pendingFlagClick = null;
      return;
    }
    const capture = options.getCapture();
    if (!capture) return;
    const point = toPlotPoint(event);
    const hit = hitTestBookmarkFlag(
      uplot,
      options.getRenderState(capture),
      point,
    );
    if (!hit) {
      pendingFlagClick = null;
      return;
    }

    pendingFlagClick = {
      bookmark: hit.bookmark,
      startX: point.x,
      startY: point.y,
    };
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  }

  function onMouseUp(event: MouseEvent): void {
    const pending = pendingFlagClick;
    pendingFlagClick = null;
    if (!pending || !uplot || !plotArea || event.button !== 0) return;

    const point = toPlotPoint(event);
    const dist = Math.hypot(point.x - pending.startX, point.y - pending.startY);
    event.stopPropagation();
    event.stopImmediatePropagation();
    if (dist < FLAG_CLICK_DRAG_LIMIT_PX) {
      options.onFlagClick?.(pending.bookmark, event.clientX, event.clientY);
    }
  }

  function onContextMenu(event: MouseEvent): void {
    if (!uplot || !plotArea) return;
    const capture = options.getCapture();
    if (!capture || capture.timestamps.length === 0) return;

    event.preventDefault();
    event.stopPropagation();

    const point = toPlotPoint(event);
    const state = options.getRenderState(capture);
    const hit = hitTestBookmarkFlag(uplot, state, point);
    if (hit) {
      clearHover();
      options.onContextMenu?.({
        kind: "flag",
        bookmark: hit.bookmark,
        clientX: event.clientX,
        clientY: event.clientY,
      });
      return;
    }

    const timeVal = uplot.posToVal(point.x, "x");
    const sampleIndex = findNearestSampleIndex(capture.timestamps, timeVal);
    const time = resolveBookmarkTime(capture.timestamps, sampleIndex);

    let defaultChannelId: string | undefined;
    if (state.stackMode) {
      const bands = laneBandsCss(uplot, state);
      const hitBand = bands.find(
        (b) => point.y >= b.top && point.y <= b.bottom,
      );
      if (hitBand) {
        const ch = state.catalog.primary.find(
          (c) => c.scaleKey === hitBand.scaleKey,
        );
        if (ch) {
          defaultChannelId = ch.id;
        }
      }
    }

    clearHover();
    options.onContextMenu?.({
      kind: "empty",
      sampleIndex,
      time,
      ...(defaultChannelId !== undefined ? { defaultChannelId } : {}),
      clientX: event.clientX,
      clientY: event.clientY,
    });
  }

  return {
    hooks: {
      init(u) {
        uplot = u;
        plotArea = u.over;
        plotArea.addEventListener("mousemove", onMouseMove);
        plotArea.addEventListener("mouseleave", onMouseLeave);
        plotArea.addEventListener("mousedown", onMouseDown);
        plotArea.addEventListener("mouseup", onMouseUp);
        plotArea.addEventListener("contextmenu", onContextMenu);
      },
      destroy() {
        clearHover();
        if (plotArea) {
          plotArea.removeEventListener("mousemove", onMouseMove);
          plotArea.removeEventListener("mouseleave", onMouseLeave);
          plotArea.removeEventListener("mousedown", onMouseDown);
          plotArea.removeEventListener("mouseup", onMouseUp);
          plotArea.removeEventListener("contextmenu", onContextMenu);
        }
        uplot = null;
        plotArea = null;
        pendingFlagClick = null;
      },
    },
  };
}
