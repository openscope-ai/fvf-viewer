/**
 * Real-Worker IPC tests (issue #9, chromium via Playwright): wire-level
 * transfer assertions on PARSE_SUCCESS payloads, successive-parse
 * survival in one worker session (no detached-ArrayBuffer fallout),
 * typed errors end-to-end, main-thread non-blocking responsiveness
 * (`VITE_TEST_MAIN_THREAD_BUDGET_MS`, default 16 ms), and the 250,000-point
 * worker round-trip budget (ADR 0001: 50 ms; `VITE_TEST_TIMING_BUDGET_MS`).
 */

import { describe, expect, it } from "vitest";
import fourChUrl from "../../../../crates/fvf-wasm/tests/fixtures/synthetic/accepted-en-4ch-10000-10ms-div.fvf.bin?url";
import deUrl from "../../../../crates/fvf-wasm/tests/fixtures/synthetic/accepted-de-eingang-1ch-3000-comma-decimal.fvf.bin?url";
import deepUrl from "../../../../crates/fvf-wasm/tests/fixtures/synthetic/extreme-envelope-1ch-250000-10ms-div.fvf.bin?url";
import badMagicUrl from "../../../../crates/fvf-wasm/tests/fixtures/synthetic/rejected-invalid-magic-1ch-1000.fvf.bin?url";
import { PARSE_FVF, PARSE_SUCCESS } from "./protocol";
import type { ParseFvfResponse } from "./protocol";
import {
  ParseWorkerError,
  createParseWorker,
  parseCaptureBuffer,
} from "./workerClient";
import type { ParsedCapture } from "../types/capture";

async function fixture(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  expect(response.ok, `fetching ${url}`).toBeTruthy();
  return response.arrayBuffer();
}

function postAndAwait(
  worker: Worker,
  buffer: ArrayBuffer,
): Promise<ParseFvfResponse> {
  return new Promise((resolve, reject) => {
    worker.addEventListener(
      "message",
      (event: MessageEvent<ParseFvfResponse>) => resolve(event.data),
      { once: true },
    );
    worker.addEventListener(
      "error",
      (event: ErrorEvent) =>
        reject(new Error(event.message || "worker failed to boot")),
      { once: true },
    );
    worker.postMessage({ type: PARSE_FVF, id: 1, buffer }, [buffer]);
  });
}

describe("parse worker IPC (chromium)", () => {
  it("delivers PARSE_SUCCESS as standalone Float32Arrays", async () => {
    const worker = createParseWorker();
    try {
      const message = await postAndAwait(worker, await fixture(fourChUrl));

      expect(message.type).toBe(PARSE_SUCCESS);
      if (message.type !== PARSE_SUCCESS) {
        return;
      }
      expect(message.transferCount).toBeGreaterThan(0);

      const capture = message.capture;
      expect(capture.timestamps).toBeInstanceOf(Float32Array);
      expect(capture.timestamps.length).toBe(10_000);
      expect(capture.channels.length).toBe(4);
      for (const channel of capture.channels) {
        expect(channel.data).toBeInstanceOf(Float32Array);
        expect(channel.data.length).toBe(10_000);
        // A detached buffer reports byteLength 0 — these must stay live.
        expect(channel.data.byteLength).toBe(40_000);
      }
    } finally {
      worker.terminate();
    }
  });

  it("survives three successive parses in one worker session", async () => {
    const buffers = await Promise.all([
      fixture(fourChUrl),
      fixture(deUrl),
      fixture(deepUrl),
    ]);
    const captures: ParsedCapture[] = [];
    for (const buffer of buffers) {
      captures.push(await parseCaptureBuffer(buffer));
      // The input hop transferred (and detached) every request buffer.
      expect(buffer.byteLength).toBe(0);
    }

    expect(captures.map((capture) => capture.channels.length)).toEqual([
      4, 1, 1,
    ]);
    expect(captures[1]?.metadata.timebaseRaw).toBe("0,1 s/Div");
    expect(captures[2]?.metadata.samples).toBe(250_000);
    // The worker's Wasm instance is still healthy after three transfers.
    expect(captures[2]?.channels[0]?.data.length).toBe(250_000);
    expect(captures[2]?.timestamps.length).toBe(250_000);
  });

  it("surfaces typed parser errors end-to-end (worker -> client)", async () => {
    let observed: unknown;
    try {
      await parseCaptureBuffer(await fixture(badMagicUrl));
    } catch (error) {
      observed = error;
    }
    expect(observed).toBeInstanceOf(ParseWorkerError);
    const typed = observed as ParseWorkerError;
    expect(typed.code).toBe("invalid_signature");
    expect(typed.message.length).toBeGreaterThan(0);
    expect(typed.details).toContain("58");
  });

  it("keeps main-thread dispatch, event loop, and in-flight rAF overrun inside 16 ms during 250k worker parses", async () => {
    const budget = Number(
      import.meta.env.VITE_TEST_MAIN_THREAD_BUDGET_MS ?? 16,
    );
    const template = await fixture(deepUrl);

    const nextAnimationFrame = (timeoutMs: number): Promise<number> =>
      new Promise<number>((resolve, reject) => {
        let handle = 0;
        const timer = setTimeout(() => {
          cancelAnimationFrame(handle);
          reject(new Error("requestAnimationFrame timed out"));
        }, timeoutMs);
        handle = requestAnimationFrame((now) => {
          clearTimeout(timer);
          resolve(now);
        });
      });

    // Warm-up (worker boot + JIT) is excluded from the measurement.
    await parseCaptureBuffer(template.slice(0));

    // Self-calibrate idle rAF cadence over 4 frames (3 deltas), matching
    // benchmarkSupport.ts, clamped at 20 ms so idle jitter never loosens budget.
    const idleDeltas: number[] = [];
    let prevIdle = await nextAnimationFrame(1000);
    for (let i = 0; i < 3; i += 1) {
      const nextIdle = await nextAnimationFrame(1000);
      idleDeltas.push(nextIdle - prevIdle);
      prevIdle = nextIdle;
    }
    idleDeltas.sort((a, b) => a - b);
    const idleMedian = idleDeltas[1] ?? 16.7;
    const baselineFrameMs = Math.min(idleMedian, 20);

    // Measure 5 independent rounds; within each round record the maximum
    // dispatch duration, maximum event-loop tick gap, and maximum in-flight rAF
    // overrun so no individual stall inside a round can be hidden behind
    // shorter samples, while median-of-5 resists isolated VM jitter.
    const rounds = 5;
    const targetFrames = 3;
    const maxDispatches = 120;
    const roundMaxDispatches: number[] = [];
    const roundMaxStalls: number[] = [];
    const roundMaxRafOverruns: number[] = [];

    for (let round = 0; round < rounds; round += 1) {
      let lastRaf = await nextAnimationFrame(1000);
      const allParses: Promise<ParsedCapture>[] = [];

      let active = true;
      let inFlight = 0;
      let dispatched = 0;
      let inFlightFrames = 0;
      let tickCount = 0;
      let maxDispatchMs = 0;
      let maxStallMs = 0;
      let maxRafOverrunMs = 0;
      let lastTick = performance.now();
      let tickTimerId: ReturnType<typeof setTimeout> | undefined;
      let watchdogTimerId: ReturnType<typeof setTimeout> | undefined;
      let rafId: number | undefined;

      let failMeasurement!: (error: unknown) => void;
      let finishMeasurement!: () => void;
      const framesDone = new Promise<void>((resolve, reject) => {
        finishMeasurement = resolve;
        failMeasurement = reject;
      });

      const tick = (): void => {
        const now = performance.now();
        tickCount += 1;
        maxStallMs = Math.max(maxStallMs, now - lastTick);
        lastTick = now;
        if (active) {
          tickTimerId = setTimeout(tick, 0);
        }
      };

      const dispatchOne = (): void => {
        const buffer = template.slice(0);
        const start = performance.now();
        const pendingParse = parseCaptureBuffer(buffer);
        maxDispatchMs = Math.max(maxDispatchMs, performance.now() - start);
        inFlight += 1;
        dispatched += 1;
        allParses.push(pendingParse);
        pendingParse.then(
          () => {
            inFlight -= 1;
            if (
              active &&
              inFlightFrames < targetFrames &&
              dispatched < maxDispatches
            ) {
              dispatchOne();
            }
          },
          (error: unknown) => {
            inFlight -= 1;
            if (active) {
              active = false;
              failMeasurement(error);
            }
          },
        );
      };

      const onFrame = (now: number): void => {
        const delta = now - lastRaf;
        lastRaf = now;
        if (inFlight > 0) {
          inFlightFrames += 1;
          maxRafOverrunMs = Math.max(
            maxRafOverrunMs,
            Math.max(0, delta - baselineFrameMs),
          );
        }
        if (inFlightFrames >= targetFrames) {
          active = false;
          if (watchdogTimerId !== undefined) {
            clearTimeout(watchdogTimerId);
            watchdogTimerId = undefined;
          }
          finishMeasurement();
          return;
        }
        if (active) {
          rafId = requestAnimationFrame(onFrame);
        }
      };

      try {
        watchdogTimerId = setTimeout(() => {
          if (active) {
            active = false;
            failMeasurement(
              new Error(
                `in-flight rAF responsiveness timed out after ${inFlightFrames}/${targetFrames} frames (round ${round + 1})`,
              ),
            );
          }
        }, 1000);
        tickTimerId = setTimeout(tick, 0);
        // Kick off 2 concurrent parses so the worker stays continuously busy
        // while the animation frames fire.
        dispatchOne();
        dispatchOne();
        rafId = requestAnimationFrame(onFrame);

        await framesDone;
        const results = await Promise.all(allParses);
        for (const parsed of results) {
          expect(parsed.channels[0]?.data.length).toBe(250_000);
        }
        expect(inFlightFrames).toBeGreaterThanOrEqual(targetFrames);
        expect(tickCount).toBeGreaterThan(0);

        roundMaxDispatches.push(maxDispatchMs);
        roundMaxStalls.push(maxStallMs);
        roundMaxRafOverruns.push(maxRafOverrunMs);
      } finally {
        active = false;
        if (tickTimerId !== undefined) clearTimeout(tickTimerId);
        if (watchdogTimerId !== undefined) clearTimeout(watchdogTimerId);
        if (rafId !== undefined) cancelAnimationFrame(rafId);
        await Promise.allSettled(allParses);
      }
    }

    const medianOf = (values: number[]): number => {
      const sorted = [...values].sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)] ?? Number.POSITIVE_INFINITY;
    };

    expect(
      medianOf(roundMaxDispatches),
      `round max dispatch medians [${roundMaxDispatches.join(", ")}] ms vs budget ${budget} ms`,
    ).toBeLessThan(budget);
    expect(
      medianOf(roundMaxStalls),
      `round max tick stall medians [${roundMaxStalls.join(", ")}] ms vs budget ${budget} ms`,
    ).toBeLessThan(budget);
    expect(
      medianOf(roundMaxRafOverruns),
      `round max in-flight rAF overrun medians [${roundMaxRafOverruns.join(", ")}] ms (baseline ${baselineFrameMs.toFixed(2)} ms) vs budget ${budget} ms`,
    ).toBeLessThan(budget);
  });

  it("keeps the 250k-point worker round-trip inside the 50 ms ADR 0001 budget", async () => {
    const budget = Number(import.meta.env.VITE_TEST_TIMING_BUDGET_MS ?? 50);
    const template = await fixture(deepUrl);

    // Warm-up (worker boot + JIT) is excluded from the measurement.
    await parseCaptureBuffer(template.slice(0));
    const samples: number[] = [];
    for (let round = 0; round < 5; round += 1) {
      const buffer = template.slice(0); // fresh transferable each round
      const start = performance.now();
      await parseCaptureBuffer(buffer);
      samples.push(performance.now() - start);
    }
    samples.sort((a, b) => a - b);
    const median = samples[2] ?? Number.POSITIVE_INFINITY;
    expect(
      median,
      `round-trip medians [${samples.join(", ")}] ms vs budget ${budget} ms`,
    ).toBeLessThan(budget);
  });
});
