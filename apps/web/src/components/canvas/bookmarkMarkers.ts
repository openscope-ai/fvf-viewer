/**
 * Pure canvas rendering and layout calculation for sample-pinned waveform
 * bookmarks & annotations (issue #289).
 *
 * Executed inside `buildChartSpec`'s `draw` hook so live canvas rendering and
 * offscreen PNG snapshots stay in automatic parity. Reads zero Zustand stores.
 */

import type uPlot from "uplot";
import {
  BOOKMARK_CANVAS_LABEL_MAX_CHARS,
  bookmarkDisplayTitle,
  truncateCanvasLabel,
} from "../../capture/bookmarks";
import type { CaptureBookmark } from "../../types/capture";
import { cssPxRatio } from "./axesConfig";
import type { ChartRenderState } from "./chartRenderState";
import { laneBandCss } from "./stackLaneDecorations";

/** Top margin inside the plot border (CSS px) keeping flags clear of T/T2 glyphs. */
export const BOOKMARK_TOP_INSET_PX = 6;
export const BOOKMARK_PILL_HEIGHT_PX = 18;
export const BOOKMARK_PILL_ROW_GAP_PX = 3;
export const BOOKMARK_MAX_STAGGER_ROWS = 3;
export const BOOKMARK_PILL_FONT =
  "600 10px system-ui, -apple-system, sans-serif";

const PILL_PAD_LEFT_PX = 6;
const PILL_PAD_RIGHT_PX = 7;
const ICON_WIDTH_PX = 8;
const ICON_GAP_PX = 4;
const DOT_DIAMETER_PX = 5;
const DOT_GAP_PX = 4;
const POLE_GAP_PX = 4;
const PILL_H_GAP_PX = 3;
const EDGE_MARGIN_PX = 3;

export interface BookmarkFlagRect {
  readonly bookmark: CaptureBookmark;
  readonly oneBasedIndex: number;
  readonly displayLabel: string;
  readonly pillText: string;
  readonly channelColor: string | null;
  readonly channelDisplayName: string | null;
  readonly xCss: number;
  readonly regionTopCss: number;
  readonly regionBottomCss: number;
  readonly leftCss: number;
  readonly topCss: number;
  readonly widthCss: number;
  readonly heightCss: number;
  readonly compact: boolean;
  readonly highlighted: boolean;
}

let measureCtx: CanvasRenderingContext2D | null = null;
function measurePillTextWidth(text: string): number {
  if (!measureCtx && typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    measureCtx = canvas.getContext("2d");
  }
  if (measureCtx) {
    measureCtx.font = BOOKMARK_PILL_FONT;
    return measureCtx.measureText(text).width;
  }
  return text.length * 6.2;
}

interface CandidateBookmark {
  bookmark: CaptureBookmark;
  oneBasedIndex: number;
  displayLabel: string;
  channelColor: string | null;
  channelDisplayName: string | null;
  xCss: number;
  regionId: string;
  regionTopCss: number;
  regionBottomCss: number;
  highlighted: boolean;
}

function buildPillWidth(text: string, hasChannelDot: boolean): number {
  const textW = Math.ceil(measurePillTextWidth(text));
  const dotExtra = hasChannelDot ? DOT_DIAMETER_PX + DOT_GAP_PX : 0;
  return (
    PILL_PAD_LEFT_PX +
    ICON_WIDTH_PX +
    ICON_GAP_PX +
    dotExtra +
    textW +
    PILL_PAD_RIGHT_PX
  );
}

function resolvePillLeft(
  xCss: number,
  widthCss: number,
  plotWidthCss: number,
): number {
  const maxLeft = Math.max(
    EDGE_MARGIN_PX,
    plotWidthCss - widthCss - EDGE_MARGIN_PX,
  );
  const rightSide = xCss + POLE_GAP_PX;
  if (rightSide <= maxLeft) {
    return Math.max(EDGE_MARGIN_PX, rightSide);
  }
  const leftSide = xCss - POLE_GAP_PX - widthCss;
  if (leftSide >= EDGE_MARGIN_PX) {
    return Math.min(leftSide, maxLeft);
  }
  return Math.min(Math.max(EDGE_MARGIN_PX, rightSide), maxLeft);
}

function rectsOverlap(
  aLeft: number,
  aTop: number,
  aWidth: number,
  aHeight: number,
  b: BookmarkFlagRect,
): boolean {
  const horiz = !(
    aLeft + aWidth + PILL_H_GAP_PX <= b.leftCss ||
    b.leftCss + b.widthCss + PILL_H_GAP_PX <= aLeft
  );
  if (!horiz) return false;
  return !(
    aTop + aHeight + 1 <= b.topCss || b.topCss + b.heightCss + 1 <= aTop
  );
}

function layoutRegionGroup(
  candidates: readonly CandidateBookmark[],
  plotWidthCss: number,
  alreadyPlaced: readonly BookmarkFlagRect[],
  compact: boolean,
): { placed: BookmarkFlagRect[]; overflowed: boolean } {
  const placed: BookmarkFlagRect[] = [];
  let overflowed = false;

  for (let i = 0; i < candidates.length; i += 1) {
    const item = candidates[i]!;
    const pillText = compact
      ? `#${item.oneBasedIndex}`
      : truncateCanvasLabel(item.displayLabel, BOOKMARK_CANVAS_LABEL_MAX_CHARS);
    const widthCss = Math.min(
      buildPillWidth(pillText, item.channelColor !== null),
      Math.max(32, plotWidthCss - EDGE_MARGIN_PX * 2),
    );
    const leftCss = resolvePillLeft(item.xCss, widthCss, plotWidthCss);

    const availableHeight = item.regionBottomCss - item.regionTopCss;
    const rowStep = BOOKMARK_PILL_HEIGHT_PX + BOOKMARK_PILL_ROW_GAP_PX;
    const maxFittingRows = Math.max(
      1,
      Math.min(
        BOOKMARK_MAX_STAGGER_ROWS,
        Math.floor(
          (availableHeight - BOOKMARK_TOP_INSET_PX + BOOKMARK_PILL_ROW_GAP_PX) /
            rowStep,
        ) || 1,
      ),
    );

    let chosenRow = -1;
    for (let row = 0; row < maxFittingRows; row += 1) {
      const topCss = item.regionTopCss + BOOKMARK_TOP_INSET_PX + row * rowStep;
      const collides =
        alreadyPlaced.some((p) =>
          rectsOverlap(leftCss, topCss, widthCss, BOOKMARK_PILL_HEIGHT_PX, p),
        ) ||
        placed.some((p) =>
          rectsOverlap(leftCss, topCss, widthCss, BOOKMARK_PILL_HEIGHT_PX, p),
        );
      if (!collides) {
        chosenRow = row;
        break;
      }
    }

    if (chosenRow < 0) {
      overflowed = true;
      chosenRow = i % maxFittingRows;
    }

    const topCss =
      item.regionTopCss + BOOKMARK_TOP_INSET_PX + chosenRow * rowStep;
    placed.push({
      bookmark: item.bookmark,
      oneBasedIndex: item.oneBasedIndex,
      displayLabel: item.displayLabel,
      pillText,
      channelColor: item.channelColor,
      channelDisplayName: item.channelDisplayName,
      xCss: item.xCss,
      regionTopCss: item.regionTopCss,
      regionBottomCss: item.regionBottomCss,
      leftCss,
      topCss,
      widthCss,
      heightCss: BOOKMARK_PILL_HEIGHT_PX,
      compact,
      highlighted: item.highlighted,
    });
  }

  return { placed, overflowed };
}

/**
 * Computes plot-area-relative CSS positions and stagger rows for all visible
 * bookmarks on the active uPlot canvas.
 */
export function computeBookmarkLayout(
  u: uPlot,
  state: ChartRenderState,
): BookmarkFlagRect[] {
  const bookmarks = state.bookmarks;
  if (!bookmarks || bookmarks.length === 0) return [];
  const xMin = u.scales.x?.min;
  const xMax = u.scales.x?.max;
  if (xMin == null || xMax == null) return [];
  if (u.bbox.width <= 0 || u.bbox.height <= 0) return [];

  const pxRatio = cssPxRatio(u);
  const plotWidthCss = u.bbox.width / pxRatio;
  const plotHeightCss = u.bbox.height / pxRatio;
  const timestamps = state.capture.timestamps;
  if (timestamps.length === 0) return [];

  const groups = new Map<string, CandidateBookmark[]>();

  bookmarks.forEach((bookmark, index) => {
    if (
      !Number.isInteger(bookmark.sampleIndex) ||
      bookmark.sampleIndex < 0 ||
      bookmark.sampleIndex >= timestamps.length
    ) {
      return;
    }
    const time = Number(timestamps[bookmark.sampleIndex]);
    if (!Number.isFinite(time) || time < xMin || time > xMax) {
      return;
    }
    const xCss = u.valToPos(time, "x");
    if (!Number.isFinite(xCss) || xCss < -2 || xCss > plotWidthCss + 2) {
      return;
    }

    let channelColor: string | null = null;
    let channelDisplayName: string | null = null;
    let regionId = "__full__";
    let regionTopCss = 0;
    let regionBottomCss = plotHeightCss;

    if (bookmark.channelId) {
      const ch =
        state.catalog.primary.find(
          (c) => c.id === bookmark.channelId || c.rawTag === bookmark.channelId,
        ) ?? state.catalog.byId(bookmark.channelId);
      if (ch && ch.slot === "primary") {
        channelColor = state.chrome.channelColor(ch);
        channelDisplayName = ch.displayName;
        if (state.stackMode) {
          if (!ch.visible) return;
          const band = laneBandCss(u, state, ch.scaleKey);
          if (!band) return;
          regionId = ch.scaleKey;
          regionTopCss = band.top;
          regionBottomCss = band.bottom;
        }
      }
    }

    const candidate: CandidateBookmark = {
      bookmark,
      oneBasedIndex: index + 1,
      displayLabel: bookmarkDisplayTitle(bookmark, index + 1),
      channelColor,
      channelDisplayName,
      xCss,
      regionId,
      regionTopCss,
      regionBottomCss,
      highlighted: state.highlightedBookmarkId === bookmark.id,
    };

    const existing = groups.get(regionId);
    if (existing) {
      existing.push(candidate);
    } else {
      groups.set(regionId, [candidate]);
    }
  });

  const placed: BookmarkFlagRect[] = [];
  for (const group of groups.values()) {
    const normal = layoutRegionGroup(group, plotWidthCss, placed, false);
    if (normal.overflowed && group.length > 1) {
      const compact = layoutRegionGroup(group, plotWidthCss, placed, true);
      placed.push(...compact.placed);
    } else {
      placed.push(...normal.placed);
    }
  }

  return placed;
}

/** Hit-tests a plot-area-relative CSS pointer coordinate against rendered flags. */
export function hitTestBookmarkFlag(
  u: uPlot,
  state: ChartRenderState,
  point: { x: number; y: number },
): BookmarkFlagRect | null {
  const layout = computeBookmarkLayout(u, state);
  // Iterate top-most drawn flag last in reverse so topmost pill wins on overlap.
  for (let i = layout.length - 1; i >= 0; i -= 1) {
    const rect = layout[i]!;
    if (
      point.x >= rect.leftCss &&
      point.x <= rect.leftCss + rect.widthCss &&
      point.y >= rect.topCss &&
      point.y <= rect.topCss + rect.heightCss
    ) {
      return rect;
    }
  }
  return null;
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.arcTo(x + w, y, x + w, y + radius, radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
  ctx.lineTo(x + radius, y + h);
  ctx.arcTo(x, y + h, x, y + h - radius, radius);
  ctx.lineTo(x, y + radius);
  ctx.arcTo(x, y, x + radius, y, radius);
  ctx.closePath();
}

function drawBookmarkRibbonIcon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
): void {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + w / 2, y + h - w * 0.45);
  ctx.lineTo(x, y + h);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

/**
 * Draws fine vertical dotted bookmark guide lines and top-inside-plot flag pills
 * inside the clipped uPlot plot area (`buildChartSpec` `draw` hook).
 */
export function drawBookmarks(u: uPlot, state: ChartRenderState): void {
  const items = computeBookmarkLayout(u, state);
  if (items.length === 0) return;

  const pxRatio = cssPxRatio(u);
  const plotLeftCss = u.bbox.left / pxRatio;
  const plotTopCss = u.bbox.top / pxRatio;
  const ctx = u.ctx;

  ctx.save();
  ctx.beginPath();
  ctx.rect(u.bbox.left, u.bbox.top, u.bbox.width, u.bbox.height);
  ctx.clip();

  // 1. Vertical dotted guide lines
  for (const item of items) {
    const xDev = Math.round((plotLeftCss + item.xCss) * pxRatio - 0.5) + 0.5;
    const yStart = (plotTopCss + item.regionTopCss) * pxRatio;
    const yEnd = (plotTopCss + item.regionBottomCss) * pxRatio;

    ctx.save();
    ctx.strokeStyle = item.highlighted
      ? state.chrome.bookmarkHighlight
      : (item.channelColor ?? state.chrome.bookmarkGuide);
    ctx.lineWidth = (item.highlighted ? 2 : 1) * pxRatio;
    ctx.setLineDash([2 * pxRatio, 3 * pxRatio]);
    ctx.beginPath();
    ctx.moveTo(xDev, yStart);
    ctx.lineTo(xDev, yEnd);
    ctx.stroke();
    ctx.restore();
  }

  // 2. Flag pills (always inside top of plot area or Stack lane)
  for (const item of items) {
    const pillX = (plotLeftCss + item.leftCss) * pxRatio;
    const pillY = (plotTopCss + item.topCss) * pxRatio;
    const pillW = item.widthCss * pxRatio;
    const pillH = item.heightCss * pxRatio;

    traceRoundedRect(ctx, pillX, pillY, pillW, pillH, 4 * pxRatio);
    ctx.fillStyle = state.chrome.bookmarkBg;
    ctx.fill();

    ctx.strokeStyle = item.highlighted
      ? state.chrome.bookmarkHighlight
      : (item.channelColor ?? state.chrome.bookmarkBorder);
    ctx.lineWidth = (item.highlighted ? 1.75 : 1) * pxRatio;
    ctx.stroke();

    let cursorX = pillX + PILL_PAD_LEFT_PX * pxRatio;
    const iconH = 10 * pxRatio;
    const iconW = ICON_WIDTH_PX * pxRatio;
    const iconY = pillY + (pillH - iconH) / 2;
    drawBookmarkRibbonIcon(
      ctx,
      cursorX,
      iconY,
      iconW,
      iconH,
      item.highlighted
        ? state.chrome.bookmarkHighlight
        : (item.channelColor ?? state.chrome.bookmarkBorder),
    );
    cursorX += iconW + ICON_GAP_PX * pxRatio;

    if (item.channelColor) {
      const dotR = (DOT_DIAMETER_PX / 2) * pxRatio;
      ctx.beginPath();
      ctx.arc(cursorX + dotR, pillY + pillH / 2, dotR, 0, Math.PI * 2);
      ctx.fillStyle = item.channelColor;
      ctx.fill();
      cursorX += (DOT_DIAMETER_PX + DOT_GAP_PX) * pxRatio;
    }

    ctx.font = `600 ${10 * pxRatio}px system-ui, -apple-system, sans-serif`;
    ctx.fillStyle = state.chrome.bookmarkText;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.fillText(item.pillText, cursorX, pillY + pillH / 2 + 0.5 * pxRatio);
  }

  ctx.restore();
}
