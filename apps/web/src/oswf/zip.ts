/**
 * Zero-dependency ZIP32 container codec (`STORE` method 0 and RFC 1951
 * `DEFLATE` method 8 via native Web Streams `CompressionStream` /
 * `DecompressionStream`), with strict untrusted-archive validation
 * (`spec/oswf-v1.md` Sections 2 & 6).
 */

import {
  OSWF_MAX_ARCHIVE_BYTES,
  OSWF_MAX_ENTRIES,
  OSWF_MAX_ENTRY_BYTES,
  OSWF_MAX_MANIFEST_BYTES,
  OSWF_MAX_TOTAL_UNCOMPRESSED_BYTES,
  OswfError,
  validateArchivePath,
} from "./schema";

const SIG_LFH = 0x04034b50;
const SIG_CDH = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const SIG_ZIP64_LOCATOR = 0x07064b50;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;
const METHOD_WINZIP_AES = 99;
const FLAG_ENCRYPTED = 0x0001;
const FLAG_DATA_DESCRIPTOR = 0x0008;
const FLAG_UTF8 = 0x0800;
const UNIX_SYMLINK_TYPE = 0o120000;
const UNIX_FILE_ATTR = 0o100644 << 16;

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

/** Standard IEEE CRC-32 checksum (`>>> 0`). */
export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ZipWriteEntry {
  name: string;
  data: Uint8Array;
  /** Default: `"deflate"` (automatically falls back to STORE if compressed is larger). */
  compression?: "store" | "deflate";
}

export interface ZipReadLimits {
  maxArchiveBytes?: number;
  maxEntries?: number;
  maxEntryBytes?: number;
  maxManifestBytes?: number;
  maxTotalUncompressedBytes?: number;
}

async function runDeflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === "undefined") {
    return data;
  }
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(
        new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
      );
      controller.close();
    },
  }).pipeThrough(
    new CompressionStream("deflate-raw") as unknown as ReadableWritablePair<
      Uint8Array,
      Uint8Array
    >,
  );

  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        chunks.push(value);
        total += value.byteLength;
      }
    }
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/**
 * Streaming raw RFC 1951 inflate with hard cumulative and per-entry byte caps.
 * Never enforces a naive compression ratio so legitimate flatline/DC signals
 * that compress > 1000:1 pass, while true zip bombs abort mid-stream without
 * buffering past `maxEntryBytes`.
 */
async function inflateRawBounded(
  compressed: Uint8Array,
  maxEntryBytes: number,
  expectedUncompressedSize: number,
  cumulativeSoFar: number,
  maxTotalBytes: number,
  entryName: string,
): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new OswfError(
      "oswf_invalid_archive",
      "DecompressionStream('deflate-raw') is not supported in this runtime.",
    );
  }
  if (compressed.byteLength === 0) {
    throw new OswfError(
      "oswf_invalid_archive",
      `Entry "${entryName}" has empty DEFLATE payload.`,
      JSON.stringify({ entryName }),
    );
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(
        new Uint8Array(
          compressed.buffer,
          compressed.byteOffset,
          compressed.byteLength,
        ),
      );
      controller.close();
    },
  }).pipeThrough(
    new DecompressionStream("deflate-raw") as unknown as ReadableWritablePair<
      Uint8Array,
      Uint8Array
    >,
  );

  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      total += value.byteLength;
      if (total > maxEntryBytes) {
        await reader.cancel().catch(() => {});
        throw new OswfError(
          "oswf_security_violation",
          `Entry "${entryName}" uncompressed stream exceeded limit (${maxEntryBytes} bytes).`,
          JSON.stringify({ entryName, maxEntryBytes }),
        );
      }
      if (total > expectedUncompressedSize) {
        await reader.cancel().catch(() => {});
        throw new OswfError(
          "oswf_security_violation",
          `Entry "${entryName}" uncompressed stream exceeded declared directory size (${expectedUncompressedSize} bytes).`,
          JSON.stringify({ entryName, expectedUncompressedSize }),
        );
      }
      if (cumulativeSoFar + total > maxTotalBytes) {
        await reader.cancel().catch(() => {});
        throw new OswfError(
          "oswf_security_violation",
          `Archive decompressed payload exceeded total cap (${maxTotalBytes} bytes).`,
          JSON.stringify({ maxTotalBytes }),
        );
      }
      chunks.push(value);
    }
  } catch (err) {
    if (err instanceof OswfError) {
      throw err;
    }
    throw new OswfError(
      "oswf_invalid_archive",
      `Corrupt DEFLATE stream in archive entry "${entryName}".`,
      JSON.stringify({
        entryName,
        reason: err instanceof Error ? err.message : String(err),
      }),
    );
  } finally {
    reader.releaseLock();
  }

  if (total !== expectedUncompressedSize) {
    throw new OswfError(
      "oswf_invalid_archive",
      `Entry "${entryName}" uncompressed byte count (${total}) does not match declared size (${expectedUncompressedSize}).`,
      JSON.stringify({
        entryName,
        actual: total,
        expected: expectedUncompressedSize,
      }),
    );
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

function dosDateTimeNow(): { time: number; date: number } {
  const now = new Date();
  const year = Math.max(1980, Math.min(2107, now.getUTCFullYear())) - 1980;
  const month = now.getUTCMonth() + 1;
  const day = now.getUTCDate();
  const hours = now.getUTCHours();
  const minutes = now.getUTCMinutes();
  const seconds = Math.floor(now.getUTCSeconds() / 2);
  const time = (hours << 11) | (minutes << 5) | seconds;
  const date = (year << 9) | (month << 5) | day;
  return { time, date };
}

/** Creates a deterministic ZIP32 archive (`STORE` / `DEFLATE`) cleanly without third-party packages. */
export async function createZip(
  entries: readonly ZipWriteEntry[],
): Promise<ArrayBuffer> {
  const { time, date } = dosDateTimeNow();
  const seen = new Set<string>();
  const prepared: Array<{
    nameBytes: Uint8Array;
    method: number;
    crc: number;
    compressed: Uint8Array;
    uncompressedSize: number;
    localHeaderOffset: number;
  }> = [];

  let localTotalBytes = 0;
  let cdTotalBytes = 0;

  for (const entry of entries) {
    const cleanName = validateArchivePath(entry.name, { field: "zip entry" });
    if (seen.has(cleanName)) {
      throw new OswfError(
        "oswf_security_violation",
        `Duplicate ZIP entry path "${cleanName}".`,
      );
    }
    seen.add(cleanName);

    const nameBytes = utf8Encoder.encode(cleanName);
    const uncompressedSize = entry.data.byteLength;
    const checksum = crc32(entry.data);

    let method = METHOD_STORE;
    let payload: Uint8Array = entry.data;
    if (
      entry.compression !== "store" &&
      uncompressedSize > 0 &&
      typeof CompressionStream !== "undefined"
    ) {
      const deflated = await runDeflateRaw(entry.data);
      if (deflated.byteLength < uncompressedSize) {
        method = METHOD_DEFLATE;
        payload = deflated;
      }
    }

    const localHeaderOffset = localTotalBytes;
    localTotalBytes += 30 + nameBytes.byteLength + payload.byteLength;
    cdTotalBytes += 46 + nameBytes.byteLength;

    prepared.push({
      nameBytes,
      method,
      crc: checksum,
      compressed: payload,
      uncompressedSize,
      localHeaderOffset,
    });
  }

  const eocdOffset = localTotalBytes;
  const totalBytes = localTotalBytes + cdTotalBytes + 22;
  const out = new Uint8Array(totalBytes);
  const view = new DataView(out.buffer);

  let cursor = 0;
  for (const item of prepared) {
    // Local file header (30 bytes)
    view.setUint32(cursor, SIG_LFH, true);
    view.setUint16(cursor + 4, 20, true); // version needed: 2.0
    view.setUint16(cursor + 6, FLAG_UTF8, true);
    view.setUint16(cursor + 8, item.method, true);
    view.setUint16(cursor + 10, time, true);
    view.setUint16(cursor + 12, date, true);
    view.setUint32(cursor + 14, item.crc, true);
    view.setUint32(cursor + 18, item.compressed.byteLength, true);
    view.setUint32(cursor + 22, item.uncompressedSize, true);
    view.setUint16(cursor + 26, item.nameBytes.byteLength, true);
    view.setUint16(cursor + 28, 0, true); // extra length
    cursor += 30;
    out.set(item.nameBytes, cursor);
    cursor += item.nameBytes.byteLength;
    out.set(item.compressed, cursor);
    cursor += item.compressed.byteLength;
  }

  for (const item of prepared) {
    // Central directory header (46 bytes)
    view.setUint32(cursor, SIG_CDH, true);
    view.setUint16(cursor + 4, (3 << 8) | 20, true); // UNIX + v2.0
    view.setUint16(cursor + 6, 20, true);
    view.setUint16(cursor + 8, FLAG_UTF8, true);
    view.setUint16(cursor + 10, item.method, true);
    view.setUint16(cursor + 12, time, true);
    view.setUint16(cursor + 14, date, true);
    view.setUint32(cursor + 16, item.crc, true);
    view.setUint32(cursor + 20, item.compressed.byteLength, true);
    view.setUint32(cursor + 24, item.uncompressedSize, true);
    view.setUint16(cursor + 28, item.nameBytes.byteLength, true);
    view.setUint16(cursor + 30, 0, true); // extra length
    view.setUint16(cursor + 32, 0, true); // comment length
    view.setUint16(cursor + 34, 0, true); // disk number start
    view.setUint16(cursor + 36, 0, true); // internal attrs
    view.setUint32(cursor + 38, UNIX_FILE_ATTR, true);
    view.setUint32(cursor + 42, item.localHeaderOffset, true);
    cursor += 46;
    out.set(item.nameBytes, cursor);
    cursor += item.nameBytes.byteLength;
  }

  // End of central directory (22 bytes)
  view.setUint32(cursor, SIG_EOCD, true);
  view.setUint16(cursor + 4, 0, true);
  view.setUint16(cursor + 6, 0, true);
  view.setUint16(cursor + 8, prepared.length, true);
  view.setUint16(cursor + 10, prepared.length, true);
  view.setUint32(cursor + 12, cdTotalBytes, true);
  view.setUint32(cursor + 16, eocdOffset, true);
  view.setUint16(cursor + 20, 0, true);

  return out.buffer;
}

function extraHasZip64(
  bytes: Uint8Array,
  offset: number,
  length: number,
): boolean {
  let pos = 0;
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, length);
  while (pos + 4 <= length) {
    const headerId = view.getUint16(pos, true);
    const dataSize = view.getUint16(pos + 2, true);
    if (headerId === 0x0001) {
      return true;
    }
    pos += 4 + dataSize;
  }
  return false;
}

function findEocdOffset(bytes: Uint8Array): number {
  const minOffset = Math.max(0, bytes.byteLength - 22 - 0xffff);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let pos = bytes.byteLength - 22; pos >= minOffset; pos -= 1) {
    if (view.getUint32(pos, true) !== SIG_EOCD) continue;
    const commentLen = view.getUint16(pos + 20, true);
    if (pos + 22 + commentLen === bytes.byteLength) {
      return pos;
    }
  }
  return -1;
}

interface ParsedCdEntry {
  name: string;
  isDir: boolean;
  method: number;
  flags: number;
  crc: number;
  compSize: number;
  uncompSize: number;
  localHeaderOffset: number;
}

/** Strictly parses and decompresses a ZIP32 archive into a path -> bytes map. */
export async function readZip(
  buffer: ArrayBuffer,
  limits?: ZipReadLimits,
): Promise<Map<string, Uint8Array>> {
  const maxArchiveBytes = limits?.maxArchiveBytes ?? OSWF_MAX_ARCHIVE_BYTES;
  const maxEntries = limits?.maxEntries ?? OSWF_MAX_ENTRIES;
  const maxEntryBytes = limits?.maxEntryBytes ?? OSWF_MAX_ENTRY_BYTES;
  const maxManifestBytes = limits?.maxManifestBytes ?? OSWF_MAX_MANIFEST_BYTES;
  const maxTotalUncompressedBytes =
    limits?.maxTotalUncompressedBytes ?? OSWF_MAX_TOTAL_UNCOMPRESSED_BYTES;

  if (buffer.byteLength > maxArchiveBytes) {
    throw new OswfError(
      "oswf_security_violation",
      `.oswf archive (${buffer.byteLength} bytes) exceeds max limit (${maxArchiveBytes} bytes).`,
      JSON.stringify({ byteLength: buffer.byteLength, maxArchiveBytes }),
    );
  }
  if (buffer.byteLength < 22) {
    throw new OswfError(
      "oswf_invalid_archive",
      "File is too small to be a valid .oswf ZIP archive.",
    );
  }

  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const eocdOffset = findEocdOffset(bytes);
  if (eocdOffset < 0) {
    throw new OswfError(
      "oswf_invalid_archive",
      "Missing or truncated ZIP End of Central Directory record.",
    );
  }

  if (
    eocdOffset >= 20 &&
    view.getUint32(eocdOffset - 20, true) === SIG_ZIP64_LOCATOR
  ) {
    throw new OswfError(
      "oswf_security_violation",
      "ZIP64 archives are not supported by .oswf v1.",
    );
  }

  const diskNumber = view.getUint16(eocdOffset + 4, true);
  const cdDisk = view.getUint16(eocdOffset + 6, true);
  const entriesOnDisk = view.getUint16(eocdOffset + 8, true);
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  if (
    diskNumber === 0xffff ||
    cdDisk === 0xffff ||
    entriesOnDisk === 0xffff ||
    totalEntries === 0xffff ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff
  ) {
    throw new OswfError(
      "oswf_security_violation",
      "ZIP64 sentinel values are not supported by .oswf v1.",
    );
  }

  if (diskNumber !== 0 || cdDisk !== 0 || entriesOnDisk !== totalEntries) {
    throw new OswfError(
      "oswf_security_violation",
      "Multi-disk / split ZIP archives are not supported.",
    );
  }

  if (totalEntries > maxEntries) {
    throw new OswfError(
      "oswf_security_violation",
      `Archive contains ${totalEntries} entries, exceeding the cap of ${maxEntries}.`,
      JSON.stringify({ totalEntries, maxEntries }),
    );
  }

  if (cdOffset > eocdOffset || cdOffset + cdSize > eocdOffset) {
    throw new OswfError(
      "oswf_invalid_archive",
      "Central Directory bounds extend past End of Central Directory.",
    );
  }

  const cdEntries: ParsedCdEntry[] = [];
  const seenNames = new Set<string>();
  const declaredDirs = new Set<string>();
  let cdCursor = cdOffset;

  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (cdCursor + 46 > cdOffset + cdSize) {
      throw new OswfError(
        "oswf_invalid_archive",
        "Truncated Central Directory entry.",
      );
    }
    if (view.getUint32(cdCursor, true) !== SIG_CDH) {
      throw new OswfError(
        "oswf_invalid_archive",
        "Invalid Central Directory header signature.",
      );
    }

    const versionMadeBy = view.getUint16(cdCursor + 4, true);
    const flags = view.getUint16(cdCursor + 8, true);
    const method = view.getUint16(cdCursor + 10, true);
    const crc = view.getUint32(cdCursor + 16, true);
    const compSize = view.getUint32(cdCursor + 20, true);
    const uncompSize = view.getUint32(cdCursor + 24, true);
    const nameLen = view.getUint16(cdCursor + 28, true);
    const extraLen = view.getUint16(cdCursor + 30, true);
    const commentLen = view.getUint16(cdCursor + 32, true);
    const diskStart = view.getUint16(cdCursor + 34, true);
    const extAttrs = view.getUint32(cdCursor + 38, true);
    const localHeaderOffset = view.getUint32(cdCursor + 42, true);

    const recordEnd = cdCursor + 46 + nameLen + extraLen + commentLen;
    if (recordEnd > cdOffset + cdSize) {
      throw new OswfError(
        "oswf_invalid_archive",
        "Central Directory entry extends past Central Directory table.",
      );
    }

    if (
      compSize === 0xffffffff ||
      uncompSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff ||
      extraHasZip64(bytes, cdCursor + 46 + nameLen, extraLen)
    ) {
      throw new OswfError(
        "oswf_security_violation",
        "ZIP64 central directory entries are not supported.",
      );
    }

    if (diskStart !== 0) {
      throw new OswfError(
        "oswf_security_violation",
        "Multi-disk central directory entries are not supported.",
      );
    }

    if ((flags & FLAG_ENCRYPTED) !== 0 || method === METHOD_WINZIP_AES) {
      throw new OswfError(
        "oswf_security_violation",
        "Encrypted ZIP entries are forbidden in .oswf archives.",
      );
    }

    const hostOs = versionMadeBy >>> 8;
    const unixMode = (extAttrs >>> 16) & 0o170000;
    if ((hostOs === 3 || hostOs === 19) && unixMode === UNIX_SYMLINK_TYPE) {
      throw new OswfError(
        "oswf_security_violation",
        "POSIX symlink entries are forbidden in .oswf archives.",
      );
    }

    let rawName: string;
    try {
      rawName = utf8Decoder.decode(
        bytes.subarray(cdCursor + 46, cdCursor + 46 + nameLen),
      );
    } catch {
      throw new OswfError(
        "oswf_invalid_archive",
        "Archive entry filename is not valid UTF-8.",
      );
    }

    const cleanName = validateArchivePath(rawName, {
      allowTrailingSlash: true,
      field: "zip entry",
    });

    if (seenNames.has(cleanName)) {
      throw new OswfError(
        "oswf_security_violation",
        `Duplicate archive entry "${cleanName}".`,
        JSON.stringify({ entryName: cleanName }),
      );
    }
    seenNames.add(cleanName);

    const isDir = cleanName.endsWith("/");
    if (isDir) {
      if (uncompSize !== 0 || compSize !== 0) {
        throw new OswfError(
          "oswf_invalid_archive",
          `Directory entry "${cleanName}" cannot carry payload bytes.`,
        );
      }
      const dirKey = cleanName.slice(0, -1);
      if (seenNames.has(dirKey)) {
        throw new OswfError(
          "oswf_security_violation",
          `Directory entry "${cleanName}" collides with file "${dirKey}".`,
        );
      }
      declaredDirs.add(dirKey);
    } else {
      if (declaredDirs.has(cleanName)) {
        throw new OswfError(
          "oswf_security_violation",
          `File entry "${cleanName}" collides with directory "${cleanName}/".`,
        );
      }
      const parts = cleanName.split("/");
      for (let i = 1; i < parts.length; i += 1) {
        const prefix = parts.slice(0, i).join("/");
        if (seenNames.has(prefix)) {
          throw new OswfError(
            "oswf_security_violation",
            `Archive path "${cleanName}" collides with file "${prefix}".`,
          );
        }
      }
    }

    if (method !== METHOD_STORE && method !== METHOD_DEFLATE) {
      throw new OswfError(
        "oswf_invalid_archive",
        `Unsupported compression method ${method} on "${cleanName}" (only STORE=0 and DEFLATE=8 are valid).`,
        JSON.stringify({ entryName: cleanName, method }),
      );
    }

    const entryLimit =
      cleanName === "manifest.json" ? maxManifestBytes : maxEntryBytes;
    if (uncompSize > entryLimit) {
      throw new OswfError(
        "oswf_security_violation",
        `Entry "${cleanName}" uncompressed size (${uncompSize} B) exceeds limit (${entryLimit} B).`,
        JSON.stringify({ entryName: cleanName, uncompSize, entryLimit }),
      );
    }

    cdEntries.push({
      name: cleanName,
      isDir,
      method,
      flags,
      crc,
      compSize,
      uncompSize,
      localHeaderOffset,
    });

    cdCursor = recordEnd;
  }

  // Enforce declared total size upfront (manifest first when present).
  let totalDeclared = 0;
  for (const entry of cdEntries) {
    totalDeclared += entry.uncompSize;
    if (totalDeclared > maxTotalUncompressedBytes) {
      throw new OswfError(
        "oswf_security_violation",
        `Archive declared uncompressed payload exceeds cap (${maxTotalUncompressedBytes} B).`,
        JSON.stringify({ maxTotalUncompressedBytes }),
      );
    }
  }

  // Prioritize manifest.json so schema/cap rejections short-circuit cleanly.
  const ordered = [
    ...cdEntries.filter((e) => !e.isDir && e.name === "manifest.json"),
    ...cdEntries.filter((e) => !e.isDir && e.name !== "manifest.json"),
  ];

  const extracted = new Map<string, Uint8Array>();
  let cumulativeBytes = 0;

  for (const entry of ordered) {
    const lfh = entry.localHeaderOffset;
    if (lfh + 30 > cdOffset) {
      throw new OswfError(
        "oswf_invalid_archive",
        `Local file header offset out of bounds for "${entry.name}".`,
      );
    }
    if (view.getUint32(lfh, true) !== SIG_LFH) {
      throw new OswfError(
        "oswf_invalid_archive",
        `Invalid Local File Header signature for "${entry.name}".`,
      );
    }

    const lfhFlags = view.getUint16(lfh + 6, true);
    const lfhMethod = view.getUint16(lfh + 8, true);
    const lfhCrc = view.getUint32(lfh + 14, true);
    const lfhCompSize = view.getUint32(lfh + 18, true);
    const lfhUncompSize = view.getUint32(lfh + 22, true);
    const lfhNameLen = view.getUint16(lfh + 26, true);
    const lfhExtraLen = view.getUint16(lfh + 28, true);

    if (lfhMethod !== entry.method || (lfhFlags & FLAG_ENCRYPTED) !== 0) {
      throw new OswfError(
        "oswf_invalid_archive",
        `Local header metadata mismatch on "${entry.name}".`,
      );
    }
    if ((lfhFlags & FLAG_DATA_DESCRIPTOR) === 0) {
      if (
        lfhCrc !== entry.crc ||
        lfhCompSize !== entry.compSize ||
        lfhUncompSize !== entry.uncompSize
      ) {
        throw new OswfError(
          "oswf_invalid_archive",
          `Local header size/CRC mismatch on "${entry.name}".`,
        );
      }
    }

    const dataStart = lfh + 30 + lfhNameLen + lfhExtraLen;
    const dataEnd = dataStart + entry.compSize;
    if (dataEnd > cdOffset) {
      throw new OswfError(
        "oswf_invalid_archive",
        `Compressed payload extends past Central Directory for "${entry.name}".`,
      );
    }

    const compressed = bytes.subarray(dataStart, dataEnd);
    const entryLimit =
      entry.name === "manifest.json" ? maxManifestBytes : maxEntryBytes;

    let payload: Uint8Array;
    if (entry.method === METHOD_STORE) {
      if (entry.compSize !== entry.uncompSize) {
        throw new OswfError(
          "oswf_invalid_archive",
          `STORE entry "${entry.name}" has mismatched compressed/uncompressed sizes.`,
        );
      }
      if (cumulativeBytes + entry.uncompSize > maxTotalUncompressedBytes) {
        throw new OswfError(
          "oswf_security_violation",
          `Archive decompressed payload exceeds total cap (${maxTotalUncompressedBytes} B).`,
        );
      }
      payload = new Uint8Array(compressed);
    } else {
      payload = await inflateRawBounded(
        compressed,
        entryLimit,
        entry.uncompSize,
        cumulativeBytes,
        maxTotalUncompressedBytes,
        entry.name,
      );
    }

    const actualCrc = crc32(payload);
    if (actualCrc !== entry.crc) {
      throw new OswfError(
        "oswf_invalid_archive",
        `CRC-32 mismatch on archive entry "${entry.name}".`,
        JSON.stringify({
          entryName: entry.name,
          expectedCrc: entry.crc,
          actualCrc,
        }),
      );
    }

    cumulativeBytes += payload.byteLength;
    extracted.set(entry.name, payload);
  }

  return extracted;
}
