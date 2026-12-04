/**
 * Unit tests for zero-dependency ZIP32 container codec (`src/oswf/zip.ts`).
 */

import { describe, expect, it } from "vitest";
import { createZip, crc32, readZip } from "./zip";
import { OswfError } from "./schema";

const enc = new TextEncoder();
const dec = new TextDecoder();

describe("ZIP32 codec (oswf)", () => {
  it("round-trips STORE and DEFLATE entries with IEEE CRC-32 verification", async () => {
    const manifestBytes = enc.encode(
      '{"format":"oswf","schemaVersion":"1.0.0"}',
    );
    const payload = new Uint8Array(4096);
    for (let i = 0; i < payload.length; i += 1) {
      payload[i] = (i * 7) & 0xff;
    }

    const archive = await createZip([
      { name: "manifest.json", data: manifestBytes, compression: "store" },
      { name: "data/ch-0.f32", data: payload, compression: "deflate" },
    ]);

    const extracted = await readZip(archive);
    expect(dec.decode(extracted.get("manifest.json"))).toBe(
      dec.decode(manifestBytes),
    );
    expect(extracted.get("data/ch-0.f32")).toEqual(payload);
  });

  it("allows valid high-ratio flatline/DC signals (>1000:1) without false zip-bomb errors", async () => {
    const flatline = new Uint8Array(256 * 1024);
    flatline.fill(0x55);
    const archive = await createZip([
      { name: "manifest.json", data: enc.encode("{}"), compression: "store" },
      { name: "data/dc.f32", data: flatline, compression: "deflate" },
    ]);
    // Ensure high compression ratio actually exercised
    expect(archive.byteLength).toBeLessThan(flatline.byteLength / 100);

    const extracted = await readZip(archive);
    expect(extracted.get("data/dc.f32")).toEqual(flatline);
  });

  it("rejects CRC-32 corruption as oswf_invalid_archive", async () => {
    const archive = await createZip([
      {
        name: "manifest.json",
        data: enc.encode('{"ok":true}'),
        compression: "store",
      },
    ]);
    const tampered = new Uint8Array(archive.slice(0));
    // Flip a byte inside the local payload immediately after LFH(30) + "manifest.json"(13)
    tampered[43] = tampered[43]! ^ 0xff;

    await expect(readZip(tampered.buffer)).rejects.toMatchObject({
      name: "OswfError",
      code: "oswf_invalid_archive",
    } satisfies Partial<OswfError>);
  });

  it("rejects truncated archives and corrupt EOCD headers cleanly", async () => {
    const valid = await createZip([
      { name: "manifest.json", data: enc.encode("{}"), compression: "store" },
    ]);
    const truncated = valid.slice(0, valid.byteLength - 10);

    await expect(readZip(truncated)).rejects.toMatchObject({
      code: "oswf_invalid_archive",
    });
    await expect(readZip(new ArrayBuffer(10))).rejects.toMatchObject({
      code: "oswf_invalid_archive",
    });
  });

  it("aborts streaming zip bombs when decompressed stream exceeds entry/total caps", async () => {
    const payload = new Uint8Array(32 * 1024);
    payload.fill(0x41);
    const archive = await createZip([
      { name: "manifest.json", data: enc.encode("{}"), compression: "store" },
      { name: "data/bomb.f32", data: payload, compression: "deflate" },
    ]);

    await expect(
      readZip(archive, { maxEntryBytes: 1024 }),
    ).rejects.toMatchObject({
      code: "oswf_security_violation",
    });

    await expect(
      readZip(archive, { maxTotalUncompressedBytes: 2048 }),
    ).rejects.toMatchObject({
      code: "oswf_security_violation",
    });

    // Forge smaller declared sizes in CD + LFH so the bomb tricks declared-size checks
    // and gets caught mid-inflate.
    const bytes = new Uint8Array(archive.slice(0));
    const view = new DataView(bytes.buffer);
    // Find second LFH (signature 0x04034b50) after offset 0
    let secondLfh = -1;
    for (let i = 4; i < bytes.length - 30; i += 1) {
      if (view.getUint32(i, true) === 0x04034b50) {
        secondLfh = i;
        break;
      }
    }
    expect(secondLfh).toBeGreaterThan(0);
    view.setUint32(secondLfh + 22, 64, true);
    // Locate second CDH (0x02014b50)
    const eocdOff = bytes.length - 22;
    const cdOff = view.getUint32(eocdOff + 16, true);
    const firstCdNameLen = view.getUint16(cdOff + 28, true);
    const secondCd = cdOff + 46 + firstCdNameLen;
    view.setUint32(secondCd + 24, 64, true);

    await expect(readZip(bytes.buffer)).rejects.toMatchObject({
      code: "oswf_security_violation",
    });
  });

  it("rejects oversized archives and oversized manifest.json entries", async () => {
    const archive = await createZip([
      {
        name: "manifest.json",
        data: enc.encode("x".repeat(4096)),
        compression: "deflate",
      },
    ]);

    await expect(
      readZip(archive, { maxArchiveBytes: 64 }),
    ).rejects.toMatchObject({ code: "oswf_security_violation" });

    await expect(
      readZip(archive, { maxManifestBytes: 512 }),
    ).rejects.toMatchObject({ code: "oswf_security_violation" });
  });

  it("rejects path traversal, backslashes, leading slashes, encrypted entries, ZIP64, and POSIX symlinks", async () => {
    // Helper crafting minimal single-entry ZIP32 bypassing createZip path checks
    function craftRawSingleEntryZip(opts: {
      name: string;
      payload?: Uint8Array;
      flags?: number;
      extAttrs?: number;
      cdUncompSize?: number;
      cdCompSize?: number;
      extra?: Uint8Array;
    }): ArrayBuffer {
      const nameBytes = enc.encode(opts.name);
      const data = opts.payload ?? enc.encode("test");
      const crc = crc32(data);
      const flags = opts.flags ?? 0x0800;
      const extAttrs = opts.extAttrs ?? 0o100644 << 16;
      const extra = opts.extra ?? new Uint8Array(0);
      const lfhLen = 30 + nameBytes.length + extra.length;
      const cdOffset = lfhLen + data.length;
      const cdLen = 46 + nameBytes.length + extra.length;
      const out = new Uint8Array(cdOffset + cdLen + 22);
      const v = new DataView(out.buffer);
      // LFH
      v.setUint32(0, 0x04034b50, true);
      v.setUint16(4, 20, true);
      v.setUint16(6, flags, true);
      v.setUint16(8, 0, true);
      v.setUint32(14, crc, true);
      v.setUint32(18, opts.cdCompSize ?? data.length, true);
      v.setUint32(22, opts.cdUncompSize ?? data.length, true);
      v.setUint16(26, nameBytes.length, true);
      v.setUint16(28, extra.length, true);
      out.set(nameBytes, 30);
      out.set(extra, 30 + nameBytes.length);
      out.set(data, lfhLen);
      // CDH
      v.setUint32(cdOffset, 0x02014b50, true);
      v.setUint16(cdOffset + 4, (3 << 8) | 20, true);
      v.setUint16(cdOffset + 6, 20, true);
      v.setUint16(cdOffset + 8, flags, true);
      v.setUint16(cdOffset + 10, 0, true);
      v.setUint32(cdOffset + 16, crc, true);
      v.setUint32(cdOffset + 20, opts.cdCompSize ?? data.length, true);
      v.setUint32(cdOffset + 24, opts.cdUncompSize ?? data.length, true);
      v.setUint16(cdOffset + 28, nameBytes.length, true);
      v.setUint16(cdOffset + 30, extra.length, true);
      v.setUint32(cdOffset + 38, extAttrs, true);
      v.setUint32(cdOffset + 42, 0, true);
      out.set(nameBytes, cdOffset + 46);
      out.set(extra, cdOffset + 46 + nameBytes.length);
      // EOCD
      const eocd = cdOffset + cdLen;
      v.setUint32(eocd, 0x06054b50, true);
      v.setUint16(eocd + 8, 1, true);
      v.setUint16(eocd + 10, 1, true);
      v.setUint32(eocd + 12, cdLen, true);
      v.setUint32(eocd + 16, cdOffset, true);
      return out.buffer;
    }

    for (const badPath of [
      "../secret.txt",
      "data/../../etc/passwd",
      "/etc/passwd",
      "data\\ch-0.f32",
      "data//ch-0.f32",
      "./manifest.json",
    ]) {
      await expect(
        readZip(craftRawSingleEntryZip({ name: badPath })),
      ).rejects.toMatchObject({ code: "oswf_security_violation" });
    }

    // Encrypted entry (bit 0)
    await expect(
      readZip(craftRawSingleEntryZip({ name: "manifest.json", flags: 0x0001 })),
    ).rejects.toMatchObject({ code: "oswf_security_violation" });

    // POSIX symlink
    await expect(
      readZip(
        craftRawSingleEntryZip({
          name: "data/link",
          extAttrs: 0o120777 << 16,
        }),
      ),
    ).rejects.toMatchObject({ code: "oswf_security_violation" });

    // ZIP64 marker
    await expect(
      readZip(
        craftRawSingleEntryZip({
          name: "manifest.json",
          cdUncompSize: 0xffffffff,
        }),
      ),
    ).rejects.toMatchObject({ code: "oswf_security_violation" });
  });
});
