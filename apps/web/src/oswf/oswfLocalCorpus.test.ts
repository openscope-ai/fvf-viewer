/**
 * Local-corpus `.fvf` -> `.oswf` -> decode round-trip regression gate
 * (AGENTS.md local capture rule): resolves empirical captures via
 * `FVF_CAPTURE_DIR` or `<primary-checkout>/test-data/real-captures/` and
 * skips gracefully when absent so CI / clean clones never fail.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import init, { parse_capture } from "@fvf/fvf-wasm";
import { assembleCapture } from "../workers/capturePayload";
import { decodeOswf } from "./decode";
import { encodeOswf } from "./encode";

const wasmBytes = new Uint8Array(
  readFileSync(
    fileURLToPath(
      new URL(
        "../../../../crates/fvf-wasm/pkg/fvf_wasm_bg.wasm",
        import.meta.url,
      ),
    ),
  ),
);

function resolvePrimaryCheckoutRoot(): string | null {
  try {
    const out = execFileSync("git", ["worktree", "list", "--porcelain"], {
      encoding: "utf8",
    });
    const first = out
      .split(/\r?\n/)
      .find((line) => line.startsWith("worktree "));
    return first ? first.slice("worktree ".length).trim() : null;
  } catch {
    return null;
  }
}

function resolveCaptureDir(): string | null {
  const fromEnv = process.env.FVF_CAPTURE_DIR?.trim();
  if (fromEnv && existsSync(fromEnv)) {
    return fromEnv;
  }
  const primaryRoot = resolvePrimaryCheckoutRoot();
  if (primaryRoot) {
    const candidate = path.join(primaryRoot, "test-data", "real-captures");
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

describe("local-corpus .fvf -> .oswf regression", () => {
  it("round-trips empirical .fvf captures or skips gracefully when absent", async () => {
    const captureDir = resolveCaptureDir();
    const fvfFiles = captureDir
      ? readdirSync(captureDir).filter((name) => /\.fvf$/i.test(name))
      : [];

    if (!captureDir || fvfFiles.length === 0) {
      console.info("skipped: local captures not present");
      return;
    }

    const { memory } = await init(wasmBytes);
    for (const file of fvfFiles) {
      const bytes = new Uint8Array(readFileSync(path.join(captureDir, file)));
      const { capture } = assembleCapture(memory, parse_capture(bytes));
      const oswfBuf = await encodeOswf(capture, undefined, {
        originalFileName: file,
      });
      const decoded = await decodeOswf(oswfBuf);
      expect(decoded.channels.length).toBe(capture.channels.length);
      expect(decoded.timestamps.length).toBe(capture.timestamps.length);
    }
  });
});
