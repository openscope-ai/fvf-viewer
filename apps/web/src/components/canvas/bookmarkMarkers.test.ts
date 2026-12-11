import { describe, expect, it } from "vitest";
import type uPlot from "uplot";
import { buildChannelCatalog } from "../../capture/channelCatalog";
import type { CaptureBookmark, ParsedCapture } from "../../types/capture";
import {
  BOOKMARK_TOP_INSET_PX,
  computeBookmarkLayout,
  hitTestBookmarkFlag,
} from "./bookmarkMarkers";
import type { ChartRenderState } from "./chartRenderState";
import { DARK_THEME } from "./themePalette";

function makeCapture(sampleCount = 100): ParsedCapture {
  return {
    timestamps: Float32Array.from({ length: sampleCount }, (_, i) => i * 1e-3),
    channels: [
      {
        name: "A",
        label: "Input A",
        derived: false,
        data: new Float32Array(sampleCount),
      },
      {
        name: "B",
        label: "Input B",
        derived: false,
        data: new Float32Array(sampleCount),
      },
    ],
    derivedChannels: [],
    warnings: [],
    metadata: {
      samples: sampleCount,
      deltaT: 1e-3,
      channels: [
        {
          name: "A",
          label: "Input A",
          derived: false,
          samples: sampleCount,
          deltaT: 1e-3,
          unit: "V",
        },
        {
          name: "B",
          label: "Input B",
          derived: false,
          samples: sampleCount,
          deltaT: 1e-3,
          unit: "V",
        },
      ],
    },
  };
}

function makeMockUplot(
  xMin = 0,
  xMax = 0.099,
  width = 800,
  height = 400,
): uPlot {
  return {
    width,
    height,
    bbox: { left: 60, top: 18, width: 720, height: 340 },
    scales: { x: { min: xMin, max: xMax } },
    valToPos(val: number, scale: string) {
      if (scale === "x") {
        return ((val - xMin) / (xMax - xMin)) * 720;
      }
      return 0;
    },
    constructor: { pxRatio: 1 },
  } as unknown as uPlot;
}

function makeState(
  capture: ParsedCapture,
  bookmarks: CaptureBookmark[],
  opts: { stackMode?: boolean; activeChannels?: string[] } = {},
): ChartRenderState {
  const catalog = buildChannelCatalog({
    primaryCapture: capture,
    activeChannels: opts.activeChannels ?? ["A", "B"],
    selectedChannel: "A",
    theme: "dark",
  });
  return {
    capture,
    catalog,
    stackMode: opts.stackMode ?? false,
    laneWeights: {},
    displayConfigs: {},
    bookmarks,
    highlightedBookmarkId: bookmarks[0]?.id ?? null,
    chrome: {
      background: DARK_THEME.background,
      grid: DARK_THEME.grid,
      ticks: DARK_THEME.ticks,
      axisText: DARK_THEME.axisText,
      triggerAccent: DARK_THEME.triggerAccent,
      triggerGlyphClear: DARK_THEME.background,
      separatorColor: DARK_THEME.laneSeparator,
      drawLaneHandles: true,
      fillBackground: true,
      omitGrid: false,
      groundFlagText: DARK_THEME.axisText,
      bookmarkBg: DARK_THEME.bookmarkBg,
      bookmarkBorder: DARK_THEME.bookmarkBorder,
      bookmarkText: DARK_THEME.bookmarkText,
      bookmarkGuide: DARK_THEME.bookmarkGuide,
      bookmarkHighlight: DARK_THEME.bookmarkHighlight,
      channelColor: (ch) => ch.color,
      channelStroke: (ch) => ch.stroke,
    },
  };
}

describe("bookmarkMarkers layout (issue #289)", () => {
  it("positions flags inside top of plot area clear of T/T2 margin and truncates long labels to 20 chars", () => {
    const capture = makeCapture(100);
    const u = makeMockUplot();
    const state = makeState(capture, [
      {
        id: "b1",
        sampleIndex: 50,
        time: 0.05,
        label: "VeryLongBookmarkLabelBeyondTwentyCharacters",
      },
      {
        id: "b2",
        sampleIndex: 80,
        time: 0.08,
      },
    ]);

    const layout = computeBookmarkLayout(u, state);
    expect(layout).toHaveLength(2);
    expect(layout[0]!.topCss).toBe(BOOKMARK_TOP_INSET_PX);
    expect(layout[0]!.topCss).toBeGreaterThanOrEqual(6);
    expect(layout[0]!.pillText.length).toBeLessThanOrEqual(20);
    expect(layout[0]!.pillText.endsWith("…")).toBe(true);
    expect(layout[0]!.highlighted).toBe(true);
    expect(layout[1]!.pillText).toBe("#2");

    const hit = hitTestBookmarkFlag(u, state, {
      x: layout[0]!.leftCss + 4,
      y: layout[0]!.topCss + 4,
    });
    expect(hit?.bookmark.id).toBe("b1");
  });

  it("scopes channel-tagged bookmarks to their lane in Stack mode and skips hidden channels", () => {
    const capture = makeCapture(100);
    const u = makeMockUplot();
    const bookmarks: CaptureBookmark[] = [
      { id: "all", sampleIndex: 20, time: 0.02, label: "All" },
      { id: "chA", sampleIndex: 40, time: 0.04, label: "ChA", channelId: "A" },
      { id: "chB", sampleIndex: 60, time: 0.06, label: "ChB", channelId: "B" },
    ];

    const stackState = makeState(capture, bookmarks, { stackMode: true });
    const stackLayout = computeBookmarkLayout(u, stackState);
    expect(stackLayout).toHaveLength(3);

    const allItem = stackLayout.find((l) => l.bookmark.id === "all")!;
    const aItem = stackLayout.find((l) => l.bookmark.id === "chA")!;
    const bItem = stackLayout.find((l) => l.bookmark.id === "chB")!;

    expect(allItem.regionTopCss).toBe(0);
    expect(allItem.regionBottomCss).toBe(340);
    expect(aItem.regionTopCss).toBe(0);
    expect(aItem.regionBottomCss).toBe(170);
    expect(bItem.regionTopCss).toBe(170);
    expect(bItem.regionBottomCss).toBe(340);
    expect(bItem.topCss).toBe(170 + BOOKMARK_TOP_INSET_PX);
    expect(bItem.channelColor).toBe(DARK_THEME.traces.B);

    const hiddenBState = makeState(capture, bookmarks, {
      stackMode: true,
      activeChannels: ["A"],
    });
    const hiddenBLayout = computeBookmarkLayout(u, hiddenBState);
    expect(hiddenBLayout.map((l) => l.bookmark.id)).toEqual(["all", "chA"]);
  });

  it("auto-staggers overlapping flags up to 3 rows and collapses to compact #N pills when dense", () => {
    const capture = makeCapture(100);
    const u = makeMockUplot();

    const threeClose: CaptureBookmark[] = [
      { id: "b1", sampleIndex: 20, time: 0.02, label: "Overlap 1" },
      { id: "b2", sampleIndex: 21, time: 0.021, label: "Overlap 2" },
      { id: "b3", sampleIndex: 22, time: 0.022, label: "Overlap 3" },
    ];
    const staggered = computeBookmarkLayout(u, makeState(capture, threeClose));
    expect(staggered.map((s) => s.topCss)).toEqual([6, 27, 48]);
    expect(staggered.every((s) => !s.compact)).toBe(true);

    const fourClose: CaptureBookmark[] = [
      ...threeClose,
      { id: "b4", sampleIndex: 23, time: 0.023, label: "Overlap 4" },
    ];
    const collapsed = computeBookmarkLayout(u, makeState(capture, fourClose));
    expect(collapsed.every((s) => s.compact)).toBe(true);
    expect(collapsed.map((s) => s.pillText)).toEqual(["#1", "#2", "#3", "#4"]);
  });

  it("filters out bookmarks outside the zoomed X window", () => {
    const capture = makeCapture(100);
    const u = makeMockUplot(0.03, 0.06);
    const layout = computeBookmarkLayout(
      u,
      makeState(capture, [
        { id: "left", sampleIndex: 10, time: 0.01 },
        { id: "inside", sampleIndex: 45, time: 0.045 },
        { id: "right", sampleIndex: 80, time: 0.08 },
      ]),
    );
    expect(layout.map((l) => l.bookmark.id)).toEqual(["inside"]);
  });
});
