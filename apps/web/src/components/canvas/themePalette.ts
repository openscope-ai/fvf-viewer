/**
 * Viewport theme palettes (issue #38): the default Dark OLED theme per
 * architecture.md §4.1 and a contrast-adapted Light/Lab theme for
 * bright environments. Light-theme trace strokes use darkened, high-contrast
 * variants (darkened yellow/amber, dodger blue, crimson, forest green) so
 * traces stay legible against the white canvas without washing out.
 */

export type ViewportTheme = "dark" | "light";

export interface ThemePalette {
  background: string;
  grid: string;
  laneSeparator: string;
  ticks: string;
  axisText: string;
  cursor1: string;
  cursor2: string;
  cursorY1: string;
  cursorY2: string;
  /** Text color drawn on top of cursor handles. */
  cursorHandleText: string;
  /** Graticule-matched accent tone for the t=0 trigger reference (issue #61). */
  triggerAccent: string;
  /** Bookmark flag pill and guide line chrome (issue #289). */
  bookmarkBg: string;
  bookmarkBorder: string;
  bookmarkText: string;
  bookmarkGuide: string;
  bookmarkHighlight: string;
  /** Per-channel trace strokes; keys are channel tags (A, B, C, D). */
  traces: Record<string, string>;
  /** Fallback stroke for unknown channel names. */
  traceFallback: string;
}

/** Default Dark OLED theme (architecture.md §4.1 standard palette). */
export const DARK_THEME: ThemePalette = {
  background: "#000000",
  grid: "#222222",
  laneSeparator: "#4A5568",
  ticks: "#333333",
  axisText: "#888888",
  cursor1: "#E040FB",
  cursor2: "#B0B0B0",
  cursorY1: "#00E5FF",
  cursorY2: "#FF9100",
  cursorHandleText: "#000000",
  triggerAccent: "#555555",
  bookmarkBg: "rgba(24, 28, 34, 0.92)",
  bookmarkBorder: "#94A3B8",
  bookmarkText: "#F1F5F9",
  bookmarkGuide: "rgba(148, 163, 184, 0.65)",
  bookmarkHighlight: "#38BDF8",
  traces: {
    A: "#FFD700",
    B: "#00BFFF",
    C: "#FF4500",
    D: "#00FF7F",
    // Issue #96: high-contrast secondary palette for File 2 reference
    // channels — distinct hues/families from every primary trace and the
    // C1/C2 cursor strokes.
    "Ref-A": "#FF6EC7",
    "Ref-B": "#00CED1",
    "Ref-C": "#C8A2FF",
    "Ref-D": "#C8FF4D",
  },
  traceFallback: "#00BFFF",
};

/**
 * Light/Lab theme: white canvas with high-contrast graticule and
 * contrast-adapted trace strokes (issue #38 acceptance: darkened
 * yellow/amber, dodger blue, crimson, forest green; Channel B revised by
 * issue #145).
 */
export const LIGHT_THEME: ThemePalette = {
  background: "#FFFFFF",
  grid: "#C8C8C8",
  laneSeparator: "#64748B",
  ticks: "#ADADAD",
  axisText: "#555555",
  cursor1: "#6A1B9A",
  cursor2: "#4B5563",
  cursorY1: "#0097A7",
  cursorY2: "#E65100",
  cursorHandleText: "#FFFFFF",
  triggerAccent: "#888888",
  bookmarkBg: "rgba(248, 250, 252, 0.94)",
  bookmarkBorder: "#475569",
  bookmarkText: "#0F172A",
  bookmarkGuide: "rgba(71, 85, 105, 0.55)",
  bookmarkHighlight: "#0284C7",
  traces: {
    // Issue #96: darkened secondary reference variants holding contrast
    // on the white canvas (same adaptation rule as the primaries).
    "Ref-A": "#C2185B",
    "Ref-B": "#00838F",
    "Ref-C": "#6D4C41",
    "Ref-D": "#9E9D24",
    A: "#B8860B",
    // Issue #145: dodger blue replaces navy (#00008B), which was easily
    // confused with the C1 cursor purple (#6A1B9A) and invisible on the
    // dark toolbar chrome. #1E90FF keeps Channel B blue, holds 3.24:1 on
    // the white canvas, 6.04:1 on dark chrome, and sits far from C1.
    B: "#1E90FF",
    C: "#B22222",
    D: "#228B22",
  },
  traceFallback: "#1E90FF",
};

export const THEME_PALETTES: Record<ViewportTheme, ThemePalette> = {
  dark: DARK_THEME,
  light: LIGHT_THEME,
};

export function resolveThemePalette(theme: ViewportTheme): ThemePalette {
  return THEME_PALETTES[theme] ?? DARK_THEME;
}

/**
 * Resolves the trace stroke for a channel under a theme. Accepts both bare
 * tags ("A") and labeled names ("Input A"), mirroring channelPalette's
 * lookup rules.
 */
export function resolveTraceColor(
  theme: ViewportTheme,
  channelName: string,
): string {
  const palette = resolveThemePalette(theme);
  const clean = channelTag(channelName);
  return palette.traces[clean] ?? palette.traceFallback;
}

// ---------------------------------------------------------------------------
// User-configurable palette (issue #40): individual channel traces and
// measurement cursors can override the theme defaults.
// ---------------------------------------------------------------------------

/** Entries of the palette a user may customize (issue #40). */
export type PaletteKey =
  | "A"
  | "B"
  | "C"
  | "D"
  | "Ref-A"
  | "Ref-B"
  | "Ref-C"
  | "Ref-D"
  | "C1"
  | "C2"
  | "Y1"
  | "Y2";

export const PALETTE_KEYS: readonly PaletteKey[] = [
  "A",
  "B",
  "C",
  "D",
  "Ref-A",
  "Ref-B",
  "Ref-C",
  "Ref-D",
  "C1",
  "C2",
  "Y1",
  "Y2",
];

export type CustomColors = Partial<Record<PaletteKey, string>>;

/** Normalizes a channel tag from a bare tag or "Input X" channel name. */
export function channelTag(channelName: string): string {
  return channelName.replace(/^Input\s+/i, "");
}

/** Returns the theme-default color for a palette key (issue #40 baseline). */
export function defaultColorForKey(
  theme: ViewportTheme,
  key: PaletteKey,
): string {
  const palette = resolveThemePalette(theme);
  if (key === "C1") return palette.cursor1;
  if (key === "C2") return palette.cursor2;
  if (key === "Y1") return palette.cursorY1;
  if (key === "Y2") return palette.cursorY2;
  return palette.traces[key] ?? palette.traceFallback;
}

/** Accepts #RGB or #RRGGBB hex colors (case-insensitive). */
export function isHexColor(value: unknown): value is string {
  return (
    typeof value === "string" && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)
  );
}

/**
 * Effective color for a palette key: a user override when set (rendered as
 * authored in both themes), otherwise the theme default.
 */
export function effectiveColorForKey(
  theme: ViewportTheme,
  customColors: CustomColors,
  key: PaletteKey,
): string {
  const custom = customColors[key];
  if (isHexColor(custom)) return custom;
  return defaultColorForKey(theme, key);
}

/**
 * Effective trace stroke for a channel under a theme with user overrides.
 * Accepts bare tags ("A") and labeled names ("Input A").
 */
export function effectiveTraceColor(
  theme: ViewportTheme,
  customColors: CustomColors,
  channelName: string,
): string {
  const tag = channelTag(channelName);
  if ((PALETTE_KEYS as readonly string[]).includes(tag)) {
    return effectiveColorForKey(theme, customColors, tag as PaletteKey);
  }
  return resolveTraceColor(theme, channelName);
}

/** Effective cursor color for C1/C2/Y1/Y2 under a theme with user overrides. */
export function effectiveCursorColor(
  theme: ViewportTheme,
  customColors: CustomColors,
  cursorId: "C1" | "C2" | "Y1" | "Y2",
): string {
  return effectiveColorForKey(theme, customColors, cursorId);
}

// ---------------------------------------------------------------------------
// Per-key trace appearance (issue #204): opacity joins color in one
// per-key config record ({ color, opacity }); strokes render as rgba()
// at the chosen opacity (hex stays canonical at full opacity).
// ---------------------------------------------------------------------------

/** Persisted per-key appearance record (issue #204 growth path). */
export interface PaletteKeyConfig {
  /** Canonical lowercase hex override; absent = theme default. */
  color?: string;
  /** Trace opacity percent 5–100; absent/100 = fully opaque. */
  opacity?: number;
}

export type PaletteKeyConfigs = Partial<Record<PaletteKey, PaletteKeyConfig>>;

/** Expands a #RGB/#RRGGBB hex color to its [r, g, b] byte triple. */
export function hexRgb(hex: string): [number, number, number] {
  let h = hex.replace(/^#/, "");
  if (h.length === 3) h = [...h].map((c) => c + c).join("");
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

/**
 * Stroke CSS for a hex color at an opacity percentage: the canonical hex
 * at full opacity (so default-state consumers keep seeing plain hex),
 * `rgba(r, g, b, a)` below 100%.
 */
export function rgbaFromHex(hex: string, opacityPercent: number): string {
  const clamped = Math.max(0, Math.min(100, opacityPercent));
  if (clamped >= 100) return hex;
  const [r, g, b] = hexRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${(clamped / 100).toFixed(2)})`;
}

/** Expands #RGB/#RRGGBB to canonical 6-digit lowercase hex. */
export function expandHex(hex: string): string {
  let h = hex.replace(/^#/, "");
  if (h.length === 3) h = [...h].map((c) => c + c).join("");
  return `#${h.toLowerCase()}`;
}

/** WCAG relative luminance (0–1) of a hex color. */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** Effective opacity percent for a palette key (5–100; 100 when unset). */
export function effectiveOpacityForKey(
  keyConfigs: PaletteKeyConfigs,
  key: PaletteKey,
): number {
  const op = keyConfigs[key]?.opacity;
  if (typeof op !== "number" || !Number.isFinite(op)) return 100;
  return Math.max(5, Math.min(100, Math.round(op)));
}

/** Resolves a channel name to its palette key, or null for non-palette channels. */
export function paletteKeyForChannel(channelName: string): PaletteKey | null {
  const tag = channelTag(channelName);
  return (PALETTE_KEYS as readonly string[]).includes(tag)
    ? (tag as PaletteKey)
    : null;
}

/**
 * Effective channel trace stroke with per-key opacity applied as rgba()
 * (issue #204): user color override first, theme default second; opacity
 * from the per-key config record, hex at full opacity.
 */
export function effectiveTraceStroke(
  theme: ViewportTheme,
  customColors: CustomColors,
  keyConfigs: PaletteKeyConfigs,
  channelName: string,
): string {
  const color = effectiveTraceColor(theme, customColors, channelName);
  const key = paletteKeyForChannel(channelName);
  const opacity = key ? effectiveOpacityForKey(keyConfigs, key) : 100;
  return rgbaFromHex(color, opacity);
}

/** Effective cursor stroke (C1/C2) with per-key opacity applied as rgba(). */
export function effectiveCursorStroke(
  theme: ViewportTheme,
  customColors: CustomColors,
  keyConfigs: PaletteKeyConfigs,
  cursorId: "C1" | "C2",
): string {
  return rgbaFromHex(
    effectiveCursorColor(theme, customColors, cursorId),
    effectiveOpacityForKey(keyConfigs, cursorId),
  );
}
