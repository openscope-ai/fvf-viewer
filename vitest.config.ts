import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { playwright } from "@vitest/browser-playwright";

const worktreeRoot = fileURLToPath(new URL(".", import.meta.url));
// The browser project's Vite server roots at the monorepo, so without
// this it would not serve `apps/web/public` (logo/sample assets the app
// fetches by absolute path, e.g. the issue #193 sample capture).
const webPublicDir = fileURLToPath(
  new URL("./apps/web/public", import.meta.url),
);
const serverFs = {
  fs: {
    // Delivery worktrees live under <repo>/.git/gh-delivery/: outside Vite's default allow list
    // AND matching its default fs.deny '** /.git/**' pattern, so both are overridden here.
    allow: [worktreeRoot],
    deny: [],
  },
};

export default defineConfig({
  server: serverFs,
  resolve: {
    dedupe: ["react", "react-dom"],
  },
  optimizeDeps: {
    include: ["react", "react-dom", "react-dom/client", "zustand"],
  },
  test: {
    // Perf benchmarks (apps/web/src/perf) emit soft-regression warnings as
    // GitHub `::warning::` annotation lines. The browser provider captures
    // page console output without printing it for passing tests; re-emit
    // captured warning lines from the node context so verbose runs and CI
    // logs can surface them (the benchmark documentation records the
    // exact surfacing behavior per project).
    onConsoleLog(log: string): boolean | undefined {
      if (log.startsWith("::warning::")) {
        console.log(log);
        return false;
      }
      return undefined;
    },
    projects: [
      {
        server: serverFs,
        test: {
          name: "node",
          environment: "node",
          include: [
            "apps/*/src/**/*.test.ts",
            "apps/*/src/**/*.test.tsx",
            "scripts/**/*.test.ts",
          ],
          exclude: [
            "**/node_modules/**",
            "**/dist/**",
            "**/pkg/**",
            "apps/web/src/**/*.browser.test.ts",
            "apps/web/src/**/*.browser.test.tsx",
            "apps/web/src/hooks/useResizeObserver.test.ts",
          ],
        },
      },
      {
        server: serverFs,
        publicDir: webPublicDir,
        test: {
          name: "browser",
          include: [
            "apps/web/src/**/*.browser.test.ts",
            "apps/web/src/**/*.browser.test.tsx",
            "apps/web/src/hooks/useResizeObserver.test.ts",
          ],
          // Browser tests mount the full app with real canvas pixel
          // assertions; parallel files in one page starve each other
          // (late paints, unresponsive moments) and flake. Sequential
          // files give each suite the page to itself.
          fileParallelism: false,
          testTimeout: 90_000,
          hookTimeout: 90_000,
          browser: {
            enabled: true,
            provider: playwright(),
            headless: true,
            instances: [{ browser: "chromium" }],
          },
        },
      },
    ],
  },
});
