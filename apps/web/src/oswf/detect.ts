/**
 * Capture file format detection by magic signature (`spec/oswf-v1.md` §2.1).
 * Filename extensions are strictly advisory — `.oswf` ZIP containers uploaded
 * under arbitrary filenames (`.dat`, `.bin`, `.fvf`) route to the `.oswf`
 * decoder whenever ZIP magic bytes lead the buffer.
 */

export type DetectedCaptureFormat = "oswf" | "fvf";

/**
 * Inspects the opening signature bytes of a capture buffer:
 * - `PK\x03\x04` (`0x50 0x4B 0x03 0x04`): ZIP Local File Header -> `"oswf"`
 * - `PK\x05\x06` (`0x50 0x4B 0x05 0x06`): ZIP empty archive EOCD -> `"oswf"`
 * - Otherwise `"fvf"`
 */
export function detectCaptureFormat(
  buffer: ArrayBuffer,
): DetectedCaptureFormat {
  if (buffer.byteLength < 4) {
    return "fvf";
  }
  const view = new Uint8Array(buffer, 0, 4);
  if (view[0] === 0x50 && view[1] === 0x4b) {
    if (
      (view[2] === 0x03 && view[3] === 0x04) ||
      (view[2] === 0x05 && view[3] === 0x06)
    ) {
      return "oswf";
    }
  }
  return "fvf";
}
