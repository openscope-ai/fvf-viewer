/**
 * Shared export filename helpers (issue #87): generates unique, chronological
 * filenames for PNG snapshot and CSV exports by appending a compact local
 * timestamp in YYYYMMDD-HHmmss format.
 *
 * This prevents browser download collisions ((1), (2)) across repeated exports
 * and preserves chronological ordering in the user's Downloads folder.
 */

/**
 * Formats a Date instance into a compact local timestamp: YYYYMMDD-HHmmss.
 */
export function formatCompactTimestamp(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const year = date.getFullYear();
  const month = pad(date.getMonth() + 1);
  const day = pad(date.getDate());
  const hours = pad(date.getHours());
  const minutes = pad(date.getMinutes());
  const seconds = pad(date.getSeconds());
  return `${year}${month}${day}-${hours}${minutes}${seconds}`;
}

const CAPTURE_EXT_RE = /\.(fvf|oswf)$/i;

/** Strips `.fvf` or `.oswf` extensions and unsafe path characters from a filename stem. */
export function captureFileStem(
  fileName: string | null | undefined,
  fallback: string = "capture",
): string {
  const trimmed = (fileName ?? "").trim();
  if (!trimmed) return fallback;
  const stem = trimmed.replace(CAPTURE_EXT_RE, "").trim();
  return stem || fallback;
}

/**
 * Returns the timestamped filename for a PNG snapshot export.
 * - `${stem}-snapshot-${timestamp}.png` (when a file is loaded)
 * - `snapshot-${timestamp}.png` (fallback when no file is loaded)
 */
export function snapshotFileName(
  fileName: string | null,
  date: Date = new Date(),
): string {
  const timestamp = formatCompactTimestamp(date);
  if (!fileName) return `snapshot-${timestamp}.png`;
  const stem = captureFileStem(fileName, "snapshot");
  return `${stem}-snapshot-${timestamp}.png`;
}

/**
 * Returns the timestamped filename for a CSV export.
 * - `${stem}-${timestamp}.csv` (when a file is loaded)
 * - `capture-${timestamp}.csv` (fallback when no file is loaded)
 */
export function csvFileName(
  fileName: string | null,
  date: Date = new Date(),
): string {
  const timestamp = formatCompactTimestamp(date);
  if (!fileName) return `capture-${timestamp}.csv`;
  const stem = captureFileStem(fileName);
  return `${stem}-${timestamp}.csv`;
}

/**
 * Returns the timestamped filename for a composite synchronized CSV export (issue #99).
 * - `${stem1}-vs-${stem2}-composite-${timestamp}.csv`
 */
export function compositeCsvFileName(
  primaryFileName: string | null,
  referenceFileName: string | null,
  date: Date = new Date(),
): string {
  const timestamp = formatCompactTimestamp(date);
  const stem1 = captureFileStem(primaryFileName, "capture1");
  const stem2 = captureFileStem(referenceFileName, "capture2");
  return `${stem1}-vs-${stem2}-composite-${timestamp}.csv`;
}

/**
 * Default `.oswf` export filename (`<stem>.oswf`, fallback `capture.oswf`).
 */
export function oswfFileName(fileName: string | null): string {
  return `${captureFileStem(fileName)}.oswf`;
}

/**
 * Sanitizes a user-supplied custom `.oswf` filename, ensuring a safe `.oswf` suffix.
 */
export function normalizeOswfFileName(
  rawName: string | null | undefined,
  fallbackFileName: string | null,
): string {
  const cleaned = (rawName ?? "")
    .replace(/[\\/\0\r\n]+/g, " ")
    .trim()
    .replace(/^\.+/, "");
  if (!cleaned) {
    return oswfFileName(fallbackFileName);
  }
  const withoutExt = cleaned.replace(/\.(oswf|fvf)$/i, "").trim();
  const base = withoutExt || captureFileStem(fallbackFileName);
  return `${base}.oswf`;
}
