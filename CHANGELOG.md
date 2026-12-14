# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

_This changelog records the public release history; releases appear here as they are published. Public history begins with 0.8.1._

## [0.15.3] - 2026-12-14

[v0.15.2...v0.15.3](https://github.com/openscope-ai/fvf-viewer/compare/v0.15.2...v0.15.3)

### Added

- End-to-end client-side session save and restore in `.oswf` v1.2.0 (`spec/oswf-v1.md`) and browser-local recent-captures continuity (Ref #290):
  - Extended `Save .oswf ▾` (`SaveOswfPopover.tsx`) with a single `Include view & cursor state` toggle (`Include` ON by default, switchable to `Data only`) and, when a Reference Capture is active, a `Dataset` toggle (`With comparison` / `Primary only`) bundling File 2 and exact aligned Time Slip (`Δt`).
  - Added `manifest.workspace` (`schemaVersion: "1.2.0"`) carrying viewport zoom bounds, channel visibility, Selected Channel, Solo, display transforms (`Y-scale %`, `offset`), Quick-Stack/Overlay + lane weights, `C1`/`C2`/`Y1`/`Y2` cursors (including `Δt` lock, bindings, units, styles), and Measurements panel config (`open`, `gatingMode`, `showStats`) alongside `#289` annotations and `#378` reversible `userEdits`.
  - Restored `.oswf` workspace & bundled comparison captures atomically through `CaptureSession` without mutating device-local preferences (viewport theme, global palette, floating readout card position/collapsed state, zoom history, or CSV/PNG export preferences), while dropping a comparison-bundled `.oswf` into the Reference Capture slot ingests only its Primary capture.
  - Added browser-local recent-captures continuity (`fvf.recent-captures` + IndexedDB blob cache capped at 8 captures / 50 MiB total / 15 MiB per file with silent LRU eviction, `fvf.local-sessions` 20-entry `localStorage` fallback, and a collapsible landing-only `RecentCapturesStrip` hidden when empty).

## [0.15.2] - 2026-12-11

[v0.15.1...v0.15.2](https://github.com/openscope-ai/fvf-viewer/compare/v0.15.1...v0.15.2)

### Changed

- Made **Stack** view (`stackMode: true`) the default layout when opening previously unseen captures, while persisting explicit per-file **Overlay** overrides in `localStorage` and keeping the `Overlay | Stack` toolbar order intact (Ref #383).

### Fixed

- Eliminated `.fvf` parse hot-path regression and flaky CI timing/timeout failures (Ref #386):
  - Short-circuited `inferOverloadFlags` in `fvfNormalizer.ts` when `metadata.channels[idx]?.saturatedSamples === 0`, replaced per-sample `SATURATED_LOW_RAILS.includes(...)` with direct scalar rail comparisons, and replaced `overloadFlags.reduce(...)` with a plain indexed loop.
  - Separated main-thread responsiveness (`< 16 ms`) from total off-thread 250k-point worker round-trip wall-clock verification (ADR 0001 `< 50 ms`) in `parse-worker.browser.test.ts`.
  - Replaced `367,272` individual per-sample `expect()` assertions in `oswfCodec.test.ts` with a single typed-array bit-exact comparison per channel, cutting round-trip conformance test runtime well below `500 ms`.

## [0.15.1] - 2026-12-11

[v0.15.0...v0.15.1](https://github.com/openscope-ai/fvf-viewer/compare/v0.15.0...v0.15.1)

### Added

- Sample-pinned bookmarks and free-text annotations per capture identity (Ref #289):
  - Create, edit, and delete channel-tagged (`All` or Primary channel) bookmarks via canvas right-click, the `B` shortcut, or the docked `Bookmarks` panel (`+ Add [at C1|C2]`).
  - Render top-inside-plot flag pills and vertical dotted guide lines via the unified `buildChartSpec` draw hook (with Stack-mode lane scoping, overlap staggering / `#N` fallback, and hover tooltips) in live canvas and PNG snapshots, plus a persisted `Bookmarks` (`On`/`Off`) option in `PngExportPopover`.
  - Persist bookmarks locally per capture identity (`fvf.bookmarks`), survive `Reset View`, and round-trip `manifest.annotations` (`schemaVersion: "1.1.0"`) in `.oswf` archives 100% client-side.

## [0.15.0] - 2026-12-04

[v0.14.3...v0.15.0](https://github.com/openscope-ai/fvf-viewer/compare/v0.14.3...v0.15.0)

### Added

- Introduced a vendor-neutral normalized capture model and the open **`.oswf` (Open-Scope Waveform Format) v1** ZIP32 interchange format (`spec/oswf-v1.md`) with 100% client-side Web Worker encoding/decoding, signature-based `.fvf`/`.oswf` ingestion for both primary and comparison captures, and strict untrusted-archive validation (Ref #378).
- Added a split-action **`Save .oswf ▾`** header control and options popover saving unmodified base-SI Physical Values, Overload Sample polarity (`high`/`low`), Derived Channels, provenance, and reversible custom channel names & `Invert ±` edits cleanly without baking display scaling (Ref #378).

### Fixed

- Fixed intermittent GitHub CI browser-test failures caused by uPlot mounting an unused default `<table class="u-legend">` without `legend: { show: false }`, added inline layout sizing parity on `Oscilloscope` containers for standalone mounts, stabilized React `act()` timing, export polling, viewport cleanup, and ground-marker offset assertions in browser tests, and fixed `vitest.config.ts` `server.fs` nesting so linked worktree browser tests run reliably (Ref #379).

## [0.14.3] - 2026-11-24

[v0.14.2...v0.14.3](https://github.com/openscope-ai/fvf-viewer/compare/v0.14.2...v0.14.3)

### Changed

- Make Stack-view lane boundaries distinct across both y-axis columns and the plot area using a full-opacity theme separator color (while breaking cleanly around boundary tick labels), and vertically clamp the Stack-mode box-zoom rectangle with a starting-lane highlight tint during drags (Ref #373).

### Fixed

- Prevent adjacent lanes' Y-axis tick labels from overlapping at shared lane boundaries in Stack mode by suppressing the upper lane's bottom colliding label while keeping the lower lane's top label, tick marks, grid lines, and PNG export parity (Ref #371).
- Suppress y-axis tick labels intersecting a channel's ground flag (including edge-clamped flags and reference channels) in Overlay, Stack, and PNG export so the flag letter remains legible and hidden labels restore live as the flag moves away (Ref #372).

## [0.14.2] - 2026-11-22

[v0.14.1...v0.14.2](https://github.com/openscope-ai/fvf-viewer/compare/v0.14.1...v0.14.2)

### Fixed

- Scope horizontal cursors (`Y1`/`Y2`) to the selected channel's lane in stacked view (Ref #364):
  - Project stacked uPlot scales back to each lane's visible value range via `visibleYRangeForScale` so `Y1`/`Y2` activate at 75%/25% of the selected lane, move into the new lane preserving relative position when switching channels, and clamp drag and `Ctrl+Up/Down` stepping to the lane's vertical edges.
  - Hide `Y1`/`Y2` lines that fall outside the selected lane's visible range and trigger the existing top/bottom recovery badges to snap them back to 67%/33% of the lane, while preserving stored cursor values across overlay ↔ stacked toggles.

## [0.14.1] - 2026-11-21

[v0.14.0...v0.14.1](https://github.com/openscope-ai/fvf-viewer/compare/v0.14.0...v0.14.1)

### Changed

- Consolidate capture lifecycle into `CaptureSession` coordinator (Ref #357):
  - Introduced `CaptureSession` (`apps/web/src/state/captureSession.ts`) owning atomic multi-store capture lifecycle transitions (`beginPrimaryIngestion`, `ingestPrimary`, `ingestReference`, `clearReference`, `resetView`, `returnToLanding`, `resetSession`) and unified Primary/Reference solo coordination (`toggleSolo`, `clearSolo`).
  - Eliminated the circular import between `referenceStore.ts` and `channelDisplayStore.ts`, removed lifecycle `useEffect` chains and inline multi-store orchestration from `App.tsx`, `Oscilloscope.tsx`, `ViewportController`, `WaveformToolbar.tsx`, and `MetadataBanner.tsx`, deleted dead `apps/web/src/stores/viewportStore.ts`, and migrated existing tests to `resetSession()`.
- Replace hand-rolled `localStorage` persistence across stores with a shared storage adapter (Ref #358):
  - Added `apps/web/src/state/storage.ts` providing `StorageAdapter` (browser `localStorage` + in-memory test adapter), uniform JSON and per-file map helpers with empty-record cleanup, and the neutral `captureFileKey` helper moved out of `channelNamesStore.ts`.
  - Migrated all 10 persisted stores in `apps/web/src/state/` to delegate storage I/O to the shared adapter with zero duplicated `try/catch` `localStorage` boilerplate.
- Make `readoutSnapshot` pure by passing display transforms across its seam (Ref #359):
  - Collapsed `buildReadoutRows` in `apps/web/src/components/cursors/readoutSnapshot.ts` from 9 positional arguments into a single structured `ReadoutInput` object carrying `displayConfigs`, removing its hidden `useChannelDisplayStore.getState()` read and all runtime store imports.
  - Updated PNG snapshot assembly (`snapshotExporter.ts`) to pass `displayConfigs` explicitly and added pure inverted/non-inverted unit tests in `readoutSnapshot.test.ts`.

## [0.14.0] - 2026-11-21

[v0.13.2...v0.14.0](https://github.com/openscope-ai/fvf-viewer/compare/v0.13.2...v0.14.0)

### Changed

- Unify Primary and Reference channel identity behind `ChannelCatalog` (Ref #354):
  - Introduced `ChannelCatalog` (`apps/web/src/capture/channelCatalog.ts`) as the single source of truth for primary and reference channel identity, `scaleKey`, `displayKey`, series indices, trace colors, visibility, and lane ordering.
  - Replaced duplicated primary/reference branching and index arithmetic across canvas, export, toolbar, and popover modules with catalog lookups.
- Unify live and PNG export uPlot chart specification and extract snapshot exporter (Ref #355):
  - Unified live canvas and offscreen PNG export uPlot options, channel axes, adapter synchronization, and draw hooks behind a shared pure `buildChartSpec` / `ChartRenderState` seam with zero global store reads inside `axesConfig.ts`, `stackLaneDecorations.ts`, `groundFlags.ts`, and `pngSnapshot.ts`.
  - Consolidated `cssPxRatio` into a single guarded shared helper and moved PNG snapshot assembly out of `Oscilloscope.tsx` into `apps/web/src/components/export/snapshotExporter.ts`.
- Extract pure TypeScript `ViewportController` from `Oscilloscope` (Ref #356):
  - Encapsulated the `uPlot` instance lifecycle, all private `uPlot` property mutations (`_pos`, `_size`, `_lpos`, `_found`, `_paths`, `_yAxisSizeCache`, and the `show: true` → hide initialization sequence), Quick-Stack transitions, remount view preservation, and display-lane buffers into a React-free `ViewportController` (`apps/web/src/components/canvas/viewportController.ts`).
  - Absorbed `displayLaneCache.ts`, `seriesPathCache.ts`, and `channelLayout.ts`, removed obsolete `channelPalette.ts`, and reduced `Oscilloscope.tsx` to a thin React shell.

## [0.13.2] - 2026-10-30

[v0.13.1...v0.13.2](https://github.com/openscope-ai/fvf-viewer/compare/v0.13.1...v0.13.2)

### Fixed

- Align and style Y-axis tick values in stacked PNG export (Ref #349):
  - Fixed headless canvas export to correctly clip and align per-channel Y-axis ticks and labels strictly within each channel's partitioned lane bounds in Stacked mode when comparison waveforms are active.
  - Applied matching channel trace colors to Y-axis tick values and labels, avoiding full-height single-channel spills.
- Avoid wiping X scale on compare add and remove (Ref #350):
  - Guarded stack mode effect against premature `setScale` and redraw executions before axis increments are computed on freshly mounted uPlot instances.
  - Ensured `- Compare` removal and `+ Compare` re-addition immediately render waveforms with proper fitted scaling without blanking the canvas or requiring manual `Reset view`.

## [0.13.1] - 2026-10-30

[v0.13.0...v0.13.1](https://github.com/openscope-ai/fvf-viewer/compare/v0.13.0...v0.13.1)

### Added

- Support removing compare waveform and preserving primary view (Ref #337):
  - Added `- Compare` action in red text next to the secondary file name in the banner when a comparison waveform is active, enabling instant removal without confirmation prompts.
  - Reset compare-specific state (File 2 visibility and time slip) while preserving primary waveform zoom, pan, cursor, and channel visibility settings.

### Fixed

- Prevent Y-axis overlay and space crash on compare toggle (Ref #338):
  - Ensured axes in `uPlot` are constructed with `show: true` so default formatting and spacing functions are initialized on all channels, preventing `TypeError: axis.space is not a function` when channels are dynamically enabled or reset.
  - Restored `labelSize = AXIS_LABEL_SIZE_PX` and cleared cached axis sizes when transitioning between Stack and Overlay modes.
  - Invalidated cached axis sizes on mode transitions and channel visibility toggles to force clean recalculation of staggered Y-axis columns.
- Defer popover channel name commit until Enter or blur (Ref #336):
  - Updated channel name configuration popover to maintain local draft state while typing, eliminating lag from per-keystroke store writes.
- Support double-click rename and per-file persistence for compare channels (Ref #335):
  - Enabled double-clicking comparison (Ref-*) channel badges to open inline rename editor without toggling channel visibility.
  - Persisted custom compare channel names across sessions keyed to compare file identity.
- Group and center wrapped action buttons when channel names are long (Ref #334):
  - Grouped toolbar action controls into a centered flex wrapper with consistent spacing when long channel names wrap across multiple lines.
- Include comparison waveform and legend in PNG export and canvas copy (Ref #333):
  - Included secondary comparison traces and matching legend entries across Overlay and Stack modes in both dark and light theme exports and canvas clipboard copy.

## [0.13.0] - 2026-10-27

[v0.12.3...v0.13.0](https://github.com/openscope-ai/fvf-viewer/compare/v0.12.3...v0.13.0)

### Added

- Measurement statistics and gating modes (Ref #280):
  - Added running statistics accumulation (Count, Min, Max, Mean, and Sample Standard Deviation) using Welford's algorithm across viewport zoom/pan, cursor movements, and gating changes.
  - Added dedicated Statistics table view toggled by the `Stats` header button and a `Clear` action that resets all running statistics.
  - Implemented dual gating modes: `Visible Window` (gating to the active zoom/pan time window) and `Full Record` (evaluating the entire capture buffer from sample 0 to N-1).
- Automatic timing measurements (Ref #279):
  - Added automatic timing statistics (Period, Frequency, +Pulse Width, -Pulse Width, Duty Cycle, 10-90% Rise Time, 90-10% Fall Time) for the selected channel in a dedicated timing panel section.
  - Implemented cursor gating between C1 and C2 when both measurement cursors are active, falling back to the active visible viewport window when cursors are inactive.
  - Added mid-level crossing detection with 2% hysteresis and linear interpolation, providing accurate cycle timing and graceful null (`--`) fallback on flat, non-periodic, or insufficient sample sequences.
- Horizontal (Y) measurement cursors (Ref #281):
  - Added dual horizontal Y1 and Y2 voltage/amplitude cursors spanning the full width of the waveform plot.
  - Implemented toolbar toggle controls (`cursor-toggle-y1`, `cursor-toggle-y2`) and interactive direct dragging with cursor line hovering and pointer cursor styling.
  - Added horizontal measurement readout card section displaying absolute amplitude values ($Y_1$, $Y_2$) and differential amplitude ($\Delta Y$) formatted in the active channel's units.
  - Added channel-switching re-binding preserving relative position across scale transitions and snapping back out-of-view cursors via top/bottom recovery badges.

### Changed

- Reduced demo sample capture from 100k to 20k samples per channel (Ref #327):
  - Updated synthetic showcase capture configuration in `synth.rs` to generate 20,000 samples per channel across 4 channels (Input A–D) over a 1 s span (50 µs sample interval, ~320 KB payload).
  - Regenerated `apps/web/public/samples/fvf-sample.fvf.bin` and updated asset verification test gates in `sample_asset.rs`.
  - Updated CTA button label, static FAQ copy, documentation, and browser/E2E test suites to reflect the 20k sample count.

## [0.12.3] - 2026-10-26

[v0.12.2...v0.12.3](https://github.com/openscope-ai/fvf-viewer/compare/v0.12.2...v0.12.3)

### Added

- Public repository discoverability and metadata configuration (Ref #304):
  - Configured public repository (`openscope-ai/fvf-viewer`) homepage to `https://fvf-viewer.com`.
  - Audited topics to strictly use allowed discovery vocabulary (`fvf`, `scopemeter`, `waveform-viewer`, `oscilloscope`, `webassembly`, `rust`, `wasm`, `react`, `playwright`), removing the legacy `fluke` topic.
  - Configured and verified 1200x630 dark-mode social preview image (`apps/web/public/share-image.png`) in repository settings.
  - Documented post-publish persistence and verified settings audit in issue tracker follow-up comments (#304).
- Discovery plumbing: robots.txt, sitemap.xml, llms.txt, and WebApplication structured data (Ref #303):
  - Added `/robots.txt` welcoming general search engines and explicitly allowing major AI crawlers (GPTBot, ClaudeBot, PerplexityBot, Google-Extended, Applebot-Extended) with a reference to the sitemap.
  - Added `/sitemap.xml` enumerating the homepage and all static guide pages (`/open-fvf-file/`, `/supported-scopemeter-models/`, `/fvf-file-format/`, `/faq/`) with canonical URLs.
  - Embedded valid schema.org `WebApplication` / `SoftwareApplication` JSON-LD across the homepage and all static pages describing the application, MIT license, free availability, browser requirements (>= 1024px), and GitHub repository link.
  - Added `/llms.txt` delivering a concise, factual summary of FVF Viewer capabilities, 100% in-browser zero-upload privacy architecture, and documentation links using allowed targeting vocabulary.
- Static FAQ page with embedded FAQPage structured data at `/faq/` (Ref #302):
  - Added standalone static FAQ page answering questions on 100% in-browser zero-upload privacy, desktop and tablet viewport requirements (>= 1024px), lossless CSV and high-resolution PNG exports, typed error and warning validation, and the bundled 100k sample capture.
  - Embedded valid `FAQPage` JSON-LD schema matching the visible question and answer text for search and AI indexability.
  - Linked page to the viewer at `/`, integrated into shared static-page header navigation and homepage `<noscript>` links.
- Static technical reference page for the .fvf file format at `/fvf-file-format/` (Ref #301, #325):
  - Added standalone static page providing an unofficial technical overview of the binary .fvf capture format, header verification, format version checks, and variant validation.
  - Documented sector table architecture, channel records, physical channel scaling with saturation detection, timebase validation, and typed error/warning taxonomy.
  - Linked page to the viewer at `/` and the GitHub repository, integrated into shared static-page navigation and homepage `<noscript>` links.
- Static page for supported ScopeMeter models at `/supported-scopemeter-models/` (Ref #300):
  - Added standalone static page detailing supported ScopeMeter instrument families (190 Series, 120B Series, MDA-500 Series, and legacy models) and 1- to 4-channel configurations.
  - Documented verified parser technical envelope parameters (500 to 250,000 samples, 1.0 ns/div to 120.0 s/div timebases, comma/period decimals, Q16.16 fixed-point decoding) with links to the viewer at `/`.
  - Linked page from shared static navigation header and updated `<noscript>` guide list on the homepage.
- Homepage discoverability metadata, share image, and noscript pointer (Ref #299):
  - Updated served `/` `index.html` with keyword-bearing title, meta description, and canonical link targeting .fvf / FVF / ScopeMeter vocabulary without Fluke targeting terms.
  - Added Open Graph and Twitter Card tags referencing a 1200x630 share image served directly at `/share-image.png`.
  - Added dark-mode `<noscript>` fallback notice linking to `/open-fvf-file/` without affecting the React root or client-side runtime behavior.
- Static-page foundation alongside the SPA and first guide page at `/open-fvf-file/` (Ref #298):
  - Added standalone static page generator and layout with dark-mode theme, brand lockup, guide navigation, and nominative fair-use disclaimer.
  - Implemented `/open-fvf-file/` explaining .fvf files, ScopeMeter captures, step-by-step viewer usage, and 100% client-side privacy with "Open the viewer" call to action.
  - Enhanced production Fastify server to serve static HTML pages ahead of the SPA fallback and redirect missing trailing slashes with 308.

## [0.12.2] - 2026-10-20

[v0.12.1...v0.12.2](https://github.com/openscope-ai/fvf-viewer/compare/v0.12.1...v0.12.2)

### Changed

- Refactored feature jump navigation from WaveformToolbar line 2 into channel-bound cursor popovers (issue #314):
  - Removed top-level `FindNavControls` and `.waveform-find-*` toolbar styles to preserve line 2 toolbar real estate.
  - Added `CursorFeatureJumpSection` inside `CursorSettings.tsx` (`BadgeConfigPopover`), visible only when the cursor is bound to a specific physical channel present in the capture.
  - Configured M3 feature selection chips (`rising`, `falling`, `peak`, `valley`, `saturation`) per cursor (C1, C2) with session persistence in `cursorDisplayStore`.
  - Added single-pass linear-time $O(N)$ extremum scanning with per-channel bounds and lookahead caching (`featureSearch.ts`).
  - Added atomic `jumpCursorToSample` in `cursorStore` ensuring jumping never slides partner cursors even when Locked $\Delta t$ is enabled, and auto-activates inactive cursors directly at target samples.
  - Centered zoomed-in viewports smoothly on jumped samples with viewport undo snapshot recording while preserving Stack-mode lane bounds.

## [0.12.1] - 2026-10-19

[v0.12.0...v0.12.1](https://github.com/openscope-ai/fvf-viewer/compare/v0.12.0...v0.12.1)

### Added

- Viewport zoom/pan navigation history (issue #287):
  - Stack-based client-side history (`useZoomHistoryStore`) recording viewport bounds on box-zoom commit, drag-pan, wheel-zoom settling, and Reset View.
  - Added Back (◀ Back) and Forward (Forward ▶) buttons in a compact `.waveform-history-group` beside Reset View in the toolbar.
  - Keyboard shortcuts `Alt+Left` (Back) and `Alt+Right` (Forward) for rapid viewport history navigation without leaving the canvas.
  - Forward history truncates on any new navigation action, matching browser navigation semantics.
  - History is bounded to 50 states to prevent memory leaks and automatically resets whenever a new capture file is ingested.
  - Operates purely client-side with zero data egress (ADR 0006).

### Fixed

- CSV export popover layout parity with PNG export popover (issue #310):
  - Structured `CsvExportPopover` to match `PngExportPopover` card layout using shared hero band (`.badge-popover-hero`, title "CSV export", subtitle "Delimiter & dataset configuration", `✕` close button), 14px horizontal padding body (`.badge-popover-body`), and settings section (`.badge-settings-section`).
  - Extracted duplicated `OptionChips` component into a shared module used across both PNG and CSV export popovers.
  - Removed unused CSS classes (`badge-popover-content`, `csv-export-content`) and inline minWidth style override.
  - Added dedicated test IDs (`csv-export-summary`, `csv-popover-close`, `csv-export-section`) and verified close button dismisses popover and returns focus to the gear trigger.

## [0.12.0] - 2026-10-18

[v0.11.1...v0.12.0](https://github.com/openscope-ai/fvf-viewer/compare/v0.11.1...v0.12.0)

### Added

- Split-button export menus & composite time-aligned CSV export (issue #99):
  - Upgraded Toolbar CSV export to an M3 split-action chip (`.csv-export-chip`, `.waveform-csv-button`, `.badge-split-divider`, `.csv-export-gear`) matching the exact geometry and design language of the Export PNG controls.
  - Added delimiter selection (`comma` vs `semicolon`) with persistent preferences in local storage (`fvf.csv-export`).
  - Added composite time-aligned CSV export in compare mode aligning File 1 and File 2 data lanes on File 1's time grid with horizontal time slip $\Delta t$ and provenance metadata headers (`file`, `reference_file`, `captured`, `timebase`, `trigger_alignment_dt_s`, `time_slip_samples`, `sample_rate_ratio`, `samples`, `channels`).
- Automatic amplitude measurements (issue #278):
  - Added a collapsible "Measurements" toolbar toggle button (`.waveform-measurements-button`) and state persistence in local storage (`fvf.measurements-open`).
  - Added a docked amplitude measurements table (`.amplitude-measurements-panel`, `.amplitude-measurements-table`) displaying Vpp, Vmax, Vmin, Mean, and AC+DC true RMS for all visible channels in each channel's native units.
  - Values compute purely client-side over the visible horizontal time window and update reactively on box-zoom, pan, Fit/Reset View, channel visibility toggles, and display transforms (Y-scale gain, invert, and offset).
  - Saturated instrument samples (`NaN`) are strictly filtered out and never distort statistics.
- Wheel zoom and drag pan navigation (issue #286):
  - Pointer-anchored mouse wheel zoom on the waveform canvas expanding or contracting the time viewport centered at the cursor position, clamping at capture time bounds.
  - Drag pan using middle-click drag or Shift + left-click drag to smoothly translate the horizontal time viewport without altering span, clamping at capture bounds.
  - Added double-click on canvas shortcut to instantly reset the view to full capture fit.
  - Surfaced canvas navigation shortcuts and guidance across the UI via canvas container accessibility properties (`role="region"`, `aria-label`, `title`) and enriched Reset View button tooltip and aria-label.
- Find edge, peak and saturation navigation (issue #288):
  - Added an M3 compact navigation chip (`.waveform-find-nav`, `.waveform-find-chip`, `.waveform-find-btn`, `.waveform-find-select`) to the waveform toolbar for jump-to search across rising edges, falling edges, peaks, valleys, and saturated (`NaN`) samples.
  - Automatically centers the horizontal viewport on the found feature and synchronizes active cursor C1 to the found sample index.
  - Dispatches non-mutating feedback notifications (`aria-live="polite"`, `.waveform-find-status`) when no further feature is found without perturbing viewport or cursor positions.
  - Executes purely client-side over in-memory waveform data with zero network data egress (ADR 0006).

## [0.11.1] - 2026-10-15

[v0.11.0...v0.11.1](https://github.com/openscope-ai/fvf-viewer/compare/v0.11.0...v0.11.1)

### Fixed

- Fastify proxy compression truncation on `/stats/script.js` (issue #295):
  - Fixed premature stream termination in Fastify async route handlers by returning `reply.send(...)` so `@fastify/compress` pipelines flush completely when responses exceed compression threshold.
  - Cached upstream Umami tracker script in-memory with a 1-hour TTL to eliminate redundant upstream fetches.

## [0.11.0] - 2026-10-14

[v0.10.6...v0.11.0](https://github.com/openscope-ai/fvf-viewer/compare/v0.10.6...v0.11.0)

### Added

- Privacy-first analytics via Umami Cloud and Fastify first-party proxy (issue #277):
  - Added Fastify reverse proxy in `@fvf/server` forwarding `GET /stats/script.js` and `POST /stats/api/send` to Umami Cloud when `UMAMI_WEBSITE_ID` is set, retaining strict `script-src 'self' 'wasm-unsafe-eval'` and `connect-src 'self'` in Helmet CSP.
  - When `UMAMI_WEBSITE_ID` is absent (default in local dev, CI, and test), proxy routes return 404 and the client tracker safely no-ops with zero network requests and zero console errors.
  - Implemented typed client analytics wrapper (`apps/web/src/analytics/tracker.ts`) supporting `file_loaded` (`upload`, `sample_demo`, `compare`), `export_csv`, `export_png` (`download`, `clipboard_copy`), `layout_toggled` (`stack`, `overlay`), and `parse_error` (`error_type`), strictly excluding all capture metadata (filenames, timestamps, instrument serials, channel names, or sample values).

## [0.10.6] - 2026-10-09

[v0.10.5...v0.10.6](https://github.com/openscope-ai/fvf-viewer/compare/v0.10.5...v0.10.6)

### Fixed

- Per-file Stack/Overlay mode persistence and atomic Stack initialization (issue #271):
  - Scoped Stack/Overlay mode persistence per file in `fvf.stack-mode` (`readStoredStackModes` / `writeStoredStackModes`) keyed by capture identity (`fileName::timestamp14`), eliminating global mode pollution so new captures open in default Overlay mode while previously saved files restore Stack mode and custom lane weights accurately.
  - Implemented atomic Stack view initialization in `Oscilloscope` so captures opening directly into Stack mode render partitioned lane scales, lane bands, axis titles, and filtered ticks within their lane boundaries from frame 1 without flashing in unstacked Overlay mode.
- Stack view Retina/HiDPI axis title font rendering and physical lane SI unit derivation (issue #270):
  - Fixed blurry, small rotated Y-axis lane titles on HiDPI/Retina screens by scaling title font size by `devicePixelRatio` (`axisFont(pxRatio)`) on device-pixel canvas contexts, ensuring titles render crisply at 11 CSS px in both live view and exported PNG snapshots.
  - Corrected SI unit derivation for Y-axes in Stack mode: derive unit scales based on visible physical amplitude in the lane (`Math.max(|valTop|, |valBottom|, physicalSpan)` with `physicalSpan = virtualSpan * laneFraction`) instead of expanded virtual scale bounds, preventing signals under 1,000 V from prematurely switching to `[kV]` while correctly scaling genuinely high/low signals to `[kV]` or `[mV]` with standard 5% hysteresis.
  - Wrapped `applyFitBounds` scale initialization in `instance.batch` to guarantee atomic and synchronous viewport scale initialization.
- Stack view lane-scoped 2D box zoom (issue #269):
  - In Stack mode, dragging a 2D zoom box over any lane synchronizes the selected horizontal time window ($X$) across all lanes while scoping vertical amplitude zoom ($Y$) strictly to the hovered lane band (`laneBandsCss`), leaving all other channels' vertical scales untouched.
  - Constrained the zoomed channel's rendered trace strictly within its assigned lane band via `laneClippedPathBuilder` (`clip`), preventing signal peaks from leaking into neighboring lanes.
  - Recorded lane zoom into `preStackRef` so lane resizing and Overlay toggle preserve zoomed bounds, and verified 'Reset View' cleanly restores both horizontal zoom and lane-specific vertical zoom back to default fit bounds.
- Stack view horizontal alignment of Y-axes into single column (issue #268):
  - Unified left Y-axis column positions in Stack mode (`syncUnifiedStackAxes`) so all active channels' Y-axes align in a clean, single vertical column at the left edge of the plot.

## [0.10.5] - 2026-10-08

[v0.10.4...v0.10.5](https://github.com/openscope-ai/fvf-viewer/compare/v0.10.4...v0.10.5)

### Documentation

- Update README workspace screenshot (issue #255): captured a fresh 1440x900 view of the 4-channel sample workspace showcasing recent UI additions including per-channel Y axes with ground flags, Material 3 tonal capsule badges, Stack/Overlay mode toggle, Reset View action, dual measurement cursors with live telemetry readout card, and PNG/CSV export controls.

### Fixed

- Reset View mode preservation, channel restoration, and lane equalization (issue #263):
  - Made Reset View layout mode aware in `applyFitBounds`: in Stack mode, default 100% capture bounds are stored into `preStackRef` and partitioned into discrete equal lane windows (1/N) via `stackLaneBoundsWeighted`, keeping waveforms and y-axes in Stack mode with zero overlay leak. In Overlay mode, full-height bounds are applied as before.
  - Toggling Stack → Overlay → Stack after Reset View transitions cleanly without scale corruption.
  - Reset View restores visibility for all channels in the loaded capture, clearing active Solo mode.
  - If a File 2 comparison is active, Reset View re-activates all reference channels and resets time slip Δt to 0.
  - In Stack mode, custom dragged lane proportions are equalized back to equal 1/N proportions in `laneLayoutStore`.
  - Display transforms (Y-scale %, vertical offset, invert) reset to defaults, viewport horizontal zoom resets to full extent, while measurement cursors (C1 / C2) remain untouched.
- AnchoredPopover projected viewport collision (issue #262): calculate viewport collision from projected anchor geometry and measured element dimensions (`anchorRect.left + rect.width` and `anchorRect.bottom + ANCHOR_GAP_PX + rect.height`) instead of unpositioned static coordinates, preventing right-anchored popovers (such as the PNG export configuration popover) from rendering off-screen on first open. Stale placement state is reset when the popover closes so re-opening recalculates cleanly.

## [0.10.4] - 2026-10-08

[v0.10.3...v0.10.4](https://github.com/openscope-ai/fvf-viewer/compare/v0.10.3...v0.10.4)

### Fixed

- PNG export options popover layout and toolbar split-action chip styling (issue #252 polish):
  - Enclosed all popover configuration sections inside standard `.badge-popover-body`, restoring 14px horizontal padding and fixing edge-crowding across settings rows.
  - Added standard `.badge-popover-hero` card header with title, subtitle, and an explicit close button that returns focus to the anchor gear.
  - Re-aligned the toolbar PNG export control to match the Material 3 split-action filter chips used by channel and cursor badges (unified 32px height, 8px corner radius, `#1a1a1a` container with inset outline, 1px divider, transparent 48px hit targets, independent `::before` state layers, and `.png-export-chip--open` brightening the gear).
  - Aligned the clipboard copy button with matching 32px height and 8px border radius.
  - Replaced ad-hoc segmented buttons with standard `.badge-setting-chip` filter chips (`aria-pressed`).
  - Scoped domain label class (`.png-export-domain`, 86px width) to prevent awkward word wrapping of "Readout card".

## [0.10.3] - 2026-10-08

[v0.10.2...v0.10.3](https://github.com/openscope-ai/fvf-viewer/compare/v0.10.2...v0.10.3)

### Added

- 'Reset View' toolbar action replaces 'Fit Waveform (100%)' (issue #248): one click now returns the whole canvas to the capture's default view instead of only re-framing the X range — Y-scale %, vertical offset and invert reset to defaults for **every** channel (visible and hidden, primary and reference alike, with open popovers tracking immediately), an active File 2 comparison's Δt time slip is zeroed and the T₂ glyph repositions, and the viewport is re-framed to the physical capture fit (full X range with per-channel zero-aligned symmetric Y bounds). Solo state, the Stack/Overlay toggle, measurement cursors, channel visibility, theme and custom channel names are deliberately untouched; the reset rides the #245 paint discipline (per-series path-cache invalidation plus an immediate-mode repaint), and `ResetView.browser.test.tsx` covers every clause.

- Ground-marker flags moved out of the plot area onto each channel's y-axis column (issue #249): the per-channel ground flags (#98) now render at the left axis column — outside the graticule, on the channel's own displayed 0V baseline — instead of inside the plot, so a flag no longer occludes the trace it labels. Flags stay canvas-drawn from the draw hook, so both PNG snapshot paths (screen and print-inverted) keep compositing them with parity, and every existing gesture is unchanged: Ctrl+vertical-drag over a trace and drag-scrubbing the flag write the shared offset store at rAF cadence with the popover field tracking live, double-click resets to 0, and focused arrow keys nudge (Shift = ×10). The flag's hit strip stays disjoint from the axis-column click-to-select behavior — a click selects the channel, a drag claims the offset — and a channel whose displayed 0V sits outside the visible band clamps to the nearest column edge with a directional cue while remaining draggable (true values are still what the readouts report). In Stack mode a flag stays inside its own lane band; in Overlay mode it spans the full column. Degenerate states are handled: no visible channels means no flags, and tearing a comparison down removes the reference flags with their lanes.

- Stack-view y-axis columns are lane-scoped, with lane separators (issue #250): in Stack mode each channel's y-axis column now spans **only its own lane band** — ticks, rotated title and ground flag stay inside the band instead of stretching over the whole plot height, achieved by null-masking the axis/tick/grid filters rather than rendering placeholder labels — and subtle full-width separators in each theme's grid color are drawn between adjacent lanes. Overlay mode is unchanged (full-height columns, no separators), as is lane partitioning itself (equal fractions, top-first file order then visible reference channels, idempotent re-partition, saved/restored pre-stack windows); axis-column click-to-select, badge cycling, trace-click selection and per-channel pan/zoom all behave as before. The PNG screen and print paths reuse the same filtering and decoration code, so exports match the live canvas.

- Draggable Stack-view lane resizing with per-file persistence (issue #251): separators carry narrow drag handles that redistribute height between the two adjacent lanes only, live and clamped so no lane falls below 10% of the plot height, while the remaining lanes and the 100% total are untouched; double-clicking a separator equalizes all lanes. Each resized channel's scale window is re-derived from its lane's height fraction so per-lane pan/zoom keeps working, the gesture claims only its thin strip (box-zoom, cursor drags and Ctrl+drag offsets are unaffected), and proportions persist per `.fvf` file through the existing capture-identity keying — a different file starts equal, visibility changes renormalize (survivors keep their relative weights, joiners take the default), reference lanes participate, and a File 1 replacement or File 2 teardown drops the affected weights. Stack → Overlay → Stack restores the proportions, and Reset View does not clear them.

- PNG export options popover on a split-action Export chip (issue #252): the Export button becomes a #228-style split-action chip — the main zone still exports immediately with the current settings, the trailing gear opens a new options popover, and the old 'Invert for print' checkbox is gone (the Dark/Light theme choice now covers it). The popover offers **Theme** (Dark = the screen snapshot as before, Light = the print pass), **Background** (Transparent = alpha PNG with theme ink, or Opaque as before), **Readout card** (Full / Collapsed header-only / Excluded), **Cursors** (exclude the cursor lines, handles and labels from the export only), **Grid** (exclude the graticule from the export only) and a typeable **Filename** that becomes the download name (with `.png` preserved; an empty field falls back to the derived capture name). Settings persist per session with validated hydration, and a fresh session is byte-compatible with today's export: default + Dark keeps the exact historical screen path and Light keeps the historical print pass verbatim, with only non-default combinations routing to the parameterized offscreen render. The clipboard copy control is unchanged in placement and behavior and ignores the filename. The popover meets the accessibility bar for a non-modal surface (role=dialog, `aria-expanded` on the gear, initial focus, Escape to close) and interoperates with the channel and cursor gear popovers through the shared anchored-portal primitive (collision handling, mutual exclusivity).

### Changed

- Browser test files now run sequentially with 90 s per-test timeouts (`vitest.config.ts`, `fileParallelism: false`): canvas-pixel assertions across the suite were intermittently starving each other under parallel contention, and serialization keeps them deterministic. No production code changed. A cross-suite state leak surfaced by this work was also fixed: `channelDisplayStore` hydrates at module init, so suites that cleared `localStorage` in `beforeEach` still ran against a stale store — the affected suites now reset it.

## [0.10.2] - 2026-10-08

[v0.10.1...v0.10.2](https://github.com/openscope-ai/fvf-viewer/compare/v0.10.1...v0.10.2)

### Fixed

- Channel display transforms & ground-marker drags no longer leave the waveform canvas unchanged (issue #245): every surface that rewrites a display lane in place — popover typed commits (Y-scale % / vertical offset via Enter, Tab, or blur), −/+ steppers, drag-scrubbing, ground-marker and Ctrl+drag offset moves, double-click / Enter resets, and reference channel transforms & T₂ time-slip drags — now explicitly invalidates uPlot's per-series path cache (`series._paths = null`, via a new `seriesPathCache.invalidateSeriesPaths` seam) for exactly the mutated series before the immediate-mode `batch()` repaint. uPlot 1.6.x rebuilds a series' `Path2D` geometry only when that cache is null, when `setData` swaps the dataset, or when scale bounds actually change; the display pipeline swaps lane buffers in place with pinned scale bounds, so the repaint kept stroking the stale pre-transform geometry — the canvas trace stayed frozen while lane data and store state were already correct, until an unrelated resize or full redraw incidentally rebuilt everything (which is also why the #238-era pixel tests never caught it). The invalidation is scoped per mutated series (untouched channels keep their cached paths, so a one-channel edit still costs one geometry rebuild), the T₂ drag path renews reference geometry at drag cadence, and new browser tests prove path-object renewal on every commit surface plus canvas pixels byte-identical to a forced full redraw's ground truth.

## [0.10.1] - 2026-10-08

[v0.10.0...v0.10.1](https://github.com/openscope-ai/fvf-viewer/compare/v0.10.0...v0.10.1)

### Added

- Channel popover display fields now apply to the canvas the moment a value commits, and stay snappy (issue #238; owner-decided typed-commit semantics): typing in the Y-scale % / vertical offset entry fields **never commits per keystroke** — the drafted value applies when the user presses **Enter** or **Tab**, or when the field loses focus (click outside); the **−/+ steppers** keep applying per click and the **drag-scrub** keeps applying live during the drag. The reported defect — a manually typed scale/offset not changing the waveform (not even on Enter) until an unrelated action like an opacity change — is fixed at the paint layer: the display-transform rewrite now executes inside one uPlot immediate-mode `batch()` (synchronous repaint, the exact paint path an opacity edit uses) instead of riding uPlot's deferred `commit()` microtask, with a pre-first-paint fallback. Performance: the O(N) `buildDisplayData` rail-clip pass now runs once per (capture, channel) behind a WeakMap cache (`physicalDisplayLane`), lanes whose (scale, offset, invert) triple is unchanged are skipped entirely, transformed output reuses per-series scratch buffers (no per-event lane allocation), and `fvf.channel-display` persistence is trailing-debounced (120 ms, `flushPersist` on pagehide) so localStorage writes no longer run at pointer-event cadence. The T₂ time-slip drag path (#97) adopts the same batched synchronous paint discipline. All #224 semantics are preserved — clamps (10–500%), validated hydration, true-physical-voltage readouts, invert composition, scale pinning — with browser tests proving per-commit canvas application (lane data + pixel hashes), no per-keystroke application, and the new Enter/Tab/blur commit surface.

- Per-channel vertical offset, draggable ground markers & quick-stack (issue #98, Stage 6.3): every visible channel — primary and reference alike — renders a colored ground flag (`A▶`, `B▶`, `Ref-A▶`… a filled right-pointing triangle with its tag letter in the left margin) pinned exactly to the channel's displayed 0V baseline: the #224 composition maps physical 0 to precisely the offset value, so the flag rides the trace as it is offset. Canvas-drawn from the draw hook (PNG export parity) with per-channel invisible hit strips. **Ctrl + vertical drag** over a trace — or a plain drag on its ground marker — slides that channel's vertical offset at rAF cadence through the shared `channelDisplayStore` (the #238 pipeline rewrites just that lane and repaints synchronously), a **double-click** on a marker resets the offset to 0, and the popover's offset field tracks the drag live (bidirectional sync, one store, no drift). Gesture partitioning preserves the #14 semantics exactly: presses near an active cursor line or away from every trace stay cursor-owned; an intercepted ctrl+press that turns out horizontal-dominant is re-dispatched to the cursor plugin mid-gesture (including its Escape-cancel behavior), and an unclaimed ctrl+click on a trace still relocates the active cursor to the clicked sample. Tooltips, the HUD readout card, and cursor Δ readouts keep reporting true unshifted physical voltage (scale/offset are display-only, #224). A 1-click **Overlay / Stack** segmented toggle joins the waveform toolbar: Stack rewrites every visible channel's own-axis scale window — span widened by the lane count, the channel's trace centered in its equal horizontal lane (top-first, file order, then visible reference channels) — in one immediate-mode batch (always derived from the saved pre-stack windows, so visibility changes re-partition idempotently), and Overlay restores the saved windows; the mode persists per session (`fvf.channel-display`, validated hydration) and pan/zoom keeps working on top of either layout.

- '+ Compare' moved to the banner beside 'Open file…' (issue #239): the File 2 compare control now lives in the loaded-capture banner's header row, rendered immediately after the 'Open file…' button and styled **exactly like it** (the same shared `banner-open-btn` chrome — identical background/border/padding/typography and hover treatment, no per-control styling of its own); the WaveformToolbar placement (and its now-unused `waveform-compare-button` rules) is removed, while the File 2 picker wiring (`openComparePickerRef` → the hidden `.fvf` input through `FileIngestion`) is unchanged — loading File 2 still never touches File 1's capture, tickets, or parse state.

- Horizontal time slip & cursor-snap alignment for File 2 (issue #97, Stage 6.2): a distinct secondary trigger glyph (**T₂▼**, falling-edge step + downward arrow in the Ref-A secondary palette color) pins to the top graticule border marking File 2's trigger point — canvas-drawn from the same draw-hook geometry as the T₁ marker (#85), so PNG snapshots composite it with parity, with an invisible keyboard-focusable hit-strip owning the interaction. Dragging T₂ shifts File 2 horizontally (Δt) at 60 FPS: rAF-throttled store writes, and a fused single-pass lane rewrite (`slippedRefDisplayLane` composes the slip with the #224 display transform into reused scratch buffers) that rewrites the reference series in place — the uPlot instance is never re-created, and slip semantics are index-space (`slipped[i] = base[i − s]`, linear interpolation for fractional slips, NaN outside the record and through gaps, exactly mirroring `resample_to_grid`). The HUD Readout Card's differential section gains an **Align at Cursors** action (compare mode only): with C₁ on a File 1 feature and C₂ on the File 2 feature, one click sets Δt = t_C1 − t_C2 in exact integer sample arithmetic — the feature under C₂ lands pixel-exactly on C₁ with zero estimation. With the strip focused ("File 2 selected or focused"), unmodified Left/Right arrows nudge the slip by 1 grid sample index (Shift = 10); Ctrl/Cmd+arrows stay owned by the measurement cursors, editable targets are skipped, and Escape cancels an active drag (restoring the pre-drag slip) or releases focus. The applied slip persists across viewport pans and box-zooms (it is data-space, not viewport-space), resets on a fresh File 2 load and on comparison teardown, and the #150 hover tooltip's dwell resets on programmatic time-slip redraws exactly as on zoom (the shown tooltip hides until the next mousemove). Slip state lives in `referenceStore.timeSlipSamples` — session state, never persisted.

## [0.10.0] - 2026-10-07

[0.9.4...v0.10.0](https://github.com/openscope-ai/fvf-viewer/compare/v0.9.4...v0.10.0)

### Added

- Channel popover display controls: Y-scale %, vertical offset, invert ±, and Solo (issue #224): every channel popover gains a **Display** section with per-key persisted settings in `fvf.channel-display` — a **Y-scale %** scrub field (steppers, drag-to-scrub, click-to-type, clamped 10–500%) with a quick 100% reset chip and a derived read-only **≈ unit/Div** readout computed from the current viewport geometry ÷ scale (reading the live uPlot scales through the container's `__uplot` handle, re-polled every 250 ms while the popover is open so zooms keep it tracking; volt channels read `≈ … V/Div`), a **vertical offset** scrub field in the channel's own axis unit with a reset-to-0 chip — the popover face of the shared `channelDisplayStore` offset that #98's Ctrl+drag and ground-marker double-click reset will write, one store, no drift — and an **invert ±** toggle implementing the polarity-correction semantics: display transforms compose as `sign · physical · (scale/100) + offset`, so scale and offset are strictly display-only (tooltips, the HUD readout card, cursor deltas, and the PNG-embedded card always report true physical samples), while invert flips the displayed trace and every derived readout of that channel consistently (hover tooltip, readout-card absolute and Δ rows, the embedded PNG card, and the popover hero's extents). The transformed lanes rewrite the live uPlot data in place with pinned scale bounds — scrubbing never re-creates the plot — and **Fit Waveform (100%)** passes the physical fit bounds through the channel transform, so a scaled/offset/inverted trace frames exactly like an untouched one; the print-inverted PNG export re-plots the live (already transformed) lanes, keeping both export paths pixel-consistent. A **Solo** quick-knob chip sits beside the opacity presets in the channel popover's quick-knobs area: one click saves the current visibility set and shows only that channel, a second click restores it, and capture ingestion/replacement (or returning to the landing page) clears solo and restores the saved set; the solo record persists per key alongside the display scalars. Cursor popovers render none of the above, and the #204 testid surface is untouched.

- Multi-file ingestion & dual-waveform comparison engine (issue #96, Stage 6.1): dragging a file over an open capture splits the shell drop overlay into two 50/50 targets — **Drop to Replace Active Capture** (left) and **Drop to Compare as Reference (File 2)** (right) — with the half under the pointer highlighted live (the container element and the pointer's half are tracked through the dragover stream ahead of the drop, so the release routes without reading geometry off the synthetic drop event; a drop with no preceding dragover behaves like the historical replace). A compact **+ Compare** toolbar button loads File 2 through a second hidden `.fvf` picker without altering File 1 state — the new `referenceStore` owns its own ticket sequence, parse state, and error channel (rendered by the same ErrorModal surface), so loading File 2 never touches File 1's capture, tickets, or parse state; replacing File 1 (or returning to the landing page) drops the comparison and clears solo with it. File 2 parses through the existing worker, then each channel rail-clips (issue #106) and **Wasm-resamples onto File 1's trigger-relative time grid** through a new `resample_to_grid` engine export (single two-pointer merge pass, O(n+m), linear interpolation with exact-timestamp fast path, NaN outside the reference record and through Overload gaps, non-monotonic/mismatched inputs failing to an all-NaN lane) exposed over the worker protocol as `RESAMPLE_TO_GRID` and copied back through the same detachment-guard/transfer discipline as parse payloads. Reference channels render as trailing uPlot series (`Ref-A`…) with their own pinned scales (zero-centered symmetric fit of the resampled lane; no left axis column — the graticule belongs to the primary channels), **high-contrast secondary palette colors** (`Ref-A` #FF6EC7, `Ref-B` #00CED1, `Ref-C` #C8A2FF, `Ref-D` #C8FF4D dark; #C2185B/#00838F/#6D4C41/#9E9D24 light), independent visibility (`refActiveChannels` — toggling a Ref badge never touches the primary set or rescales its lane), and full per-key appearance participation: the `PaletteKey`/`ChannelKey` unions grow the Ref keys so reference badges reuse the #228 split-action chip chrome, the #204 popover (color, opacity, rename — series labels track custom names), and every #224 display control (Y-scale %, offset in the channel's axis unit, invert ±, and Solo — solo on a Ref badge isolates within the reference visibility set; popover stats and unit lookups resolve File 2 through a shared cross-slot finder). Selection stays a primary-channel concern (trace-click snap and grid ownership skip reference lanes); hover tooltips, the readout card, and the print-path PNG snapshot remain primary-only pending #97/#99.

## [0.9.4] - 2026-10-04

### Fixed

- PNG snapshot browser test no longer flakes under CI load (issue #221): the "registers the live exporter with the Oscilloscope and downloads via the toolbar button" test waited a fixed 60 ms sleep for the offscreen compositing + `canvas.toBlob` export chain before asserting the download anchor had fired — under CI load that chain regularly outlives the sleep (exactly how the v0.9.3 web CI run failed: `expected "click" to be called 1 times, but got 0 times`), so the test now polls up to the same bounded 1 s window its sibling compositing test already uses before asserting the anchor click, the `four-snapshot-*.png` download name, and the object-URL revocation. No production code changed.

### Changed

- Cursor popover preview shows a vertical cursor line over a mock waveform (issue #227): the dual-canvas preview in #204's spec-of-record stroked a mini _waveform_ in the configured color — correct for channel popovers (the trace is the colored object) but wrong for cursor popovers, whose visual identity is a vertical line. Cursor popovers now render each panel (dark `#000`/light `#FFF`) as a muted neutral mock waveform (deliberately low-contrast grays `#3f3f3f`/`#a9a9a9`, so it can never be mistaken for a channel-trace preview) with a vertical line spanning the panel height in the cursor's current color at the current opacity — the element under evaluation — plus a tiny solid rounded-bottom handle glyph at the top echoing the on-canvas cursor handle (solid while the line carries the per-key opacity, matching canvas semantics). Channel popovers keep the waveform-stroke preview unchanged, and the preview still updates live while picking colors, scrubbing opacity, or using preset chips.

### Added

- Cursor display settings: measurement units & line style (issue #226): both cursor popovers gain a **Measurement units** section writing one _global_ selection (the HUD readout card is a single shared surface) — **Time** (SI · s · ms · µs · ns), **Frequency** (1/Δt · Hz · kHz · MHz), and **Voltage** (SI · V · mV · dBV) — that reformats every HUD readout-card measurement (cursor timestamps, Δt, the 1/Δt reciprocal of the cursor separation, per-channel values and Δ rows), the PNG-embedded readout card, and the popover position line; pinned units scale without SI promotion, `1/Δt` keeps the reciprocal SI ladder, `dBV` renders 20·log10(|V|) for volt-family channels (zero/non-finite read "—"), non-volt channels (A, raw) never take the voltage override, and the default `SI` selection is byte-identical to the previous `siFormat`/`channelUnits` behavior. A per-cursor **Line style** section (solid/dashed/dotted, independent per C1/C2) renders in `cursorPlugin` — dashed/dotted switch the 2px line to a same-position left border in the effective rgba stroke while handles stay solid — and in PNG exports, where the compositor strokes the line with dash patterns (dashed [6,4], dotted [1,3] round-cap) instead of the solid fill. All settings persist per session in `fvf.cursor-display` local storage with validated hydration.

### Added

- Cursor measurement semantics: channel source binding & locked Δt tracking (issue #225; cursors keep snapping strictly to discrete sample indices — the permanent non-goal of a continuous-time snap toggle is unchanged): each cursor popover gains a **Channel source** segmented section binding C1/C2 individually to `CH A`…`CH D` or leaving them unbound (**All channels**, default) — a bound cursor's HUD readout-card measurements filter to that channel, the differential rows keep the channels both cursors measure (their intersection), and a hidden (or absent) bound channel falls back to all visible channels with an explicit "X hidden — showing all visible channels" hint so the card is never empty; reference channels (#96) extend the binding list when dual-file comparison ships. A pair-level **Locked Δt** toggle — one shared setting surfaced identically in both popovers — makes any cursor move (drag, Ctrl+click, Ctrl+arrows, Ctrl+wheel) slide _both_ cursors by the same integer sample delta, preserving the separation exactly even at the sample-range boundaries (the dragged cursor is constrained to the window where its partner stays in range); the readout card marks the Δt row with a `locked` badge (and the PNG-embedded card writes `Δt (locked):`), and a new atomic `setCursorPositions` store action sets both positions at once without pair-slip, so #97's future Align-at-Cursors can place the pair and the lock then preserves the newly aligned separation. Bindings and the lock persist per session in `fvf.cursor-display`.

### Changed

- Channel/cursor toolbar badges rebuilt as M3 filter-chip split-action chips (issue #228): each badge splits its two jobs into distinct non-overlapping hit zones — the label zone (padding `0 10px 0 12px`) keeps the visibility cycle and double-click rename, the trailing gear zone (padding `0 8px 0 6px`) opens the per-key config popover — separated by a 1px vertical divider at 12% outline alpha. Standard M3 chip geometry replaces the #204 "Tonal Capsule": `rounded-lg` 8px corners (no full pill), a ~32px visible container, and true 48×48px transparent-bounds touch targets per zone (the buttons extend 8px beyond the chip invisibly) with independent 8% hover / 12% press white state layers constrained to the visible band. The active/inactive paradigm is unified across every channel and cursor badge: active sits on `surfaceContainerHigh` (#2A2A2A) with the label tinted in the trace color and a 1px accent stroke in the same color (1.5px + glow when selected, white label), inactive sits on `surfaceContainerLow` (#1A1A1A) with a subtle neutral outline and the label/gear dimmed to 38%; the gear meets WCAG AA in the active state via `onSurfaceVariant` #C4C7C5, brightening to full white on hover or while its popover is open. All existing badge `data-testid` hooks, the visibility cycle, the rename flow, and the popover behaviors are unchanged.

## [0.9.3] - 2026-10-03

### Added

- Split badge control surface for channel and cursor configuration (issue #204): every channel (A–D) and cursor (C1/C2) toolbar badge is now a compound "Tonal Capsule" group — a primary body target (~80%) keeping the existing show → select → hide cycle and double-click inline rename, plus a secondary 26px gear opening a per-key configuration popover — with identity carried by a `color-mix` tonal fill from the effective trace color (13% active, 22% selected + 1px color ring) instead of border color, borderless padded capsules without divider lines, and separated 2px focus rings per target. The popover (one reusable portal-based anchored primitive owning trigger geometry, viewport collision, and a single `openKey` for mutual exclusivity) follows the reviewed "Rich Header" design: a hero with a 32px color square showing the effective color at the chosen opacity over a checkerboard plus a luminance-aware pencil toggle, an M3 ghost/flat name field bound to `channelNamesStore.setName` (24 chars, live commit) or a static cursor title, a read-only monospace stats line (samples · Vmin…Vmax from the capture; Sample N · timestamp for cursors), quick knobs (opacity preset chips 25/50/75/100 with `aria-pressed`, a dual-canvas preview over both theme backgrounds, and an advisory low-contrast guard), and a collapsible color detail with the 30 curated swatches in a 15-column grid, native picker, content-width hex entry (live-commit valid values, rollback on blur/Enter), a no-slider precise opacity scrub field (±5 steppers, drag-to-scrub at ≈1%/4px with 3px click/drag disambiguation, click-to-type, clamped 5–100, arrow-key stepping), and a per-key ↺ reset restoring the theme-default color and 100% opacity in one action. Cursor popovers add the movement hint footer; accessibility covers `role="group"`/`role="dialog"` (non-modal), `aria-pressed`/`aria-haspopup`/`aria-expanded`, initial focus on the first interactive element, and Esc blurring a focused field first before dismissing back to the gear. Per-key trace opacity is the one new capability: persisted alongside color in one per-key `{ color, opacity }` record (legacy flat payloads still hydrate) and applied as `rgba()` stroke color in the uPlot series config and cursor strokes (hex stays canonical at full opacity), with the PNG snapshot overlay following the same effective stroke. `PaletteSettings.tsx` and the standalone "Colors" toolbar button are retired; the global "Reset to Default Palette" is dropped (per-key ↺ covers the need); existing badge `data-testid` selectors survive on the body button.

## [0.9.2] - 2026-09-30

### Changed

- The sample-capture CTA's yellow hand glyph is ~25% larger (issue #217): sized to 1.25em of the CTA label's font-size (previously 1em, ≈13px → ≈16px) so it stays proportional to the muted "Test fvf • viewer…" label, relying on the CTA's existing flex centering for vertical alignment with no alignment-specific code; the label font, muted color, and persistent underline are unchanged so the CTA still stays tertiary to the drop zone. Browser tests assert both the relative glyph size and the centering.

### Fixed

- Loaded-capture banner brand lockup is pixel-identical to the landing-page lockup and sits at the same viewport position (issue #216): the button reset from the #208 work was keyed to a `.banner-lockup-button` selector that never matched the `brand-lockup-button` class the shared `BrandLockup` component actually emits, so the banner lockup kept the browser's default button chrome (an unwanted greyish background-and-border frame and default padding) and its keyboard focus ring never applied; the selectors now match the emitted class, and the two page headers' paddings are aligned (banner `10px 20px` → `16px 24px`, plus the banner GitHub link padding `5px` → `6px` so both header rows are equally tall) so the lockup occupies the same viewport offset on both pages and navigating via the logo produces no visible jump — the capture banner becomes slightly taller and the metrics row nudges 4px right (accepted). A browser test asserts both lockups share identical bounding-box dimensions, identical viewport offset, and identical computed background/border/padding, and the click-to-landing behavior from #208 is unchanged.

## [0.9.1] - 2026-09-30

### Changed

- Homepage sample-capture CTA reads as an actionable link (issue #210): a solid filled hand silhouette (the Iconoir `one-finger-select-hand-gesture` glyph with fill and stroke in the fvf yellow `#fcc603`, rotated 90° clockwise so the finger points at the text, at font height) now precedes the label, the label reads "Test fvf • viewer with a 100k sample synthetic capture" (accurate for the shipped 100,000-sample synthetic capture), and the text is persistently underlined with the hover underline's existing 3px offset; the muted tertiary font, color, and size are unchanged so the CTA still never competes with the drop zone, and hover/keyboard treatments plus the loaded capture are untouched.

- Deploy runbook's Cloud Build submit command is copy-paste runnable (issue #209): it now explains that `gcloud builds submit` with local source does not populate the `COMMIT_SHA` substitution (only build triggers do), so the documented `…/fvf-viewer:${COMMIT_SHA}` image tag previously resolved with an empty suffix and Docker rejected the build with `invalid reference format` at step 0 (exactly how the first v0.9.0 production deploy attempt failed), and instructs operators to submit from a clean checkout of the intended release tag so the image tag and the uploaded source always correspond.

- Loaded-capture banner header row completed with the full brand lockup (issue #208): the `fvf • viewer` logo + wordmark now stays visible once a capture is loaded, rendered pixel-identical to the landing page (same 32px logo, Geist SemiBold wordmark, gold interpunct) by one shared `BrandLockup` component used by both pages so they cannot drift apart; the lockup is the app's first back-to-landing affordance — clicking (or keyboard-activating, with a visible focus ring) it discards the loaded capture and its view state (viewport, cursors) immediately without a confirmation step and returns to a clean file-drop page; a thin vertical divider with a consistent 14px gap separates the lockup from the capture filename, which is slightly dimmer (`#cccccc`) and slightly smaller (0.86rem) than before while keeping its monospace font and ellipsis overflow; the "Open file…" control, GitHub link, waveform-information row, and landing page are otherwise unchanged.

- Loaded-capture banner restructured into two fixed rows (issue #207): a header row with the brand logo, capture filename, "Open file…" control, and the GitHub repository link — now pinned to the banner's top-right corner and vertically aligned with the logo, where it stays regardless of how far the metric fields below wrap or how narrow the viewport gets — above the unchanged waveform-information row (Date/Time, Timebase, Channels, Samples, Vertical, Derived, Trigger); the rows are separated by spacing only (no horizontal rule), and the GitHub badge icon is unified at 28px across the landing page (previously 24px) and the banner (previously 22px). All existing banner behavior is preserved (filename ellipsis, metric field content and tooltips, "Open file…" file picker, GitHub link target), with browser tests covering the two-row structure, the pinned link position across viewport widths, and the icon size.

## [0.9.0] - 2026-09-29

### Added

- Homepage "Try a sample capture" action (issue #193): a muted link-style tertiary control below the privacy notice loads a shipped synthetic capture through the exact upload pipeline (ticket, worker parse, error modal), so the app can be explored without a real `.fvf` file. The sample is a deterministic four-channel showcase (`Input A`–`D`: 230 V RMS mains with harmonics, soft-start motor current, duty-sweeping PWM gate, run/fault/restart state signal) over a 1 s span at 100,000 samples per channel (~1.6 MB, "100 ms/Div"), mixing V/A logic-level y-axis scales with dense cycle detail for zooming and crisp edges for cursors. It is generated byte-exactly by `cargo run -p fvf-wasm --example synth -- --sample` from the extended synthesizer (structured waveform shapes alongside the legacy noise payload; the committed fixture corpus stays byte-identical), committed as `apps/web/public/samples/fvf-sample.fvf.bin` (the `.bin` suffix keeps the empirical-capture `*.fvf` gitignore guard intact), and gated by a Rust drift test plus browser/E2E coverage of the load flow; the vitest browser project now serves `apps/web/public` so absolute-path assets resolve in tests.

### Fixed

- Public snapshot publisher pushes over HTTPS with a new `PUBLIC_REPO_TOKEN` secret (Contents + Workflows write on the public repository) instead of the SSH deploy key: GitHub rejects workflow-file updates from deploy keys, and the v0.8.5 publish — the first release whose snapshot changed `.github/workflows/ci.yml` — was rejected with "refusing to allow … to create or update workflow"; the token is passed as an environment-scoped git `http.extraheader` so it never appears in remote URLs, command arguments, or on-disk config (the publish job's checkout runs with `persist-credentials: false` — checkout v7 persists its credential through an includeIf-wired config file that cannot be unset by key, and GitHub rejects requests carrying two Authorization headers), and the publish is re-dispatchable for an existing tag via `workflow_dispatch` (Ref #198).

## [0.8.5] - 2026-09-29

### Changed

- Public changelog snapshots now begin at 0.8.1, the first public release: sections for earlier versions document the pre-release development process (and their compare links reference tags that do not exist publicly), so the truncation step keeps only versions at or above an explicit first-public-release baseline, rewrites the first public version's link to its tag, and states the baseline in the public-history note. The public repository's `main` was advanced once with a fast-forward commit applying the trimmed changelog.

### Fixed

- Public CI lint failure on the trimmed changelog: the truncation step emitted its public-history note with asterisk emphasis, which Prettier rewrites to underscore form (the manually published reconciliation commit carried the unrewritten form, so the public repository's `pnpm lint` failed on `CHANGELOG.md`); the note is now emitted directly in the stable underscore form, and the step verifies the truncated file with `prettier --check` so a formatting regression fails the publish loudly instead of surfacing as a red public CI run. A regression test truncates a fixture changelog inside the repository and asserts both the section/link scoping and Prettier-clean output (Ref #198).
- CI and publish workflows no longer run actions on the deprecated Node.js 20 runtime: `actions/checkout` v4→v7, `actions/setup-node` v4→v7, `actions/cache` v4→v6, `pnpm/action-setup` v4→v6, and `actions/upload-artifact` v4→v7 (failure-path E2E artifacts), all verified to target Node 24; the unmaintained `jetli/wasm-pack-action@v0.4.0` (still Node 20) is replaced by `taiki-e/install-action@v2` installing the same pinned `wasm-pack` 0.13.1 from checksummed GitHub releases (Ref #198).
- CI and publish jobs pin `runs-on: ubuntu-24.04` instead of `ubuntu-latest` ahead of the 2026-10-19 runner-image migration to Ubuntu 26, keeping the pipeline on a known image (Ref #198).

## [0.8.4] - 2026-09-29

### Changed

- Desktop Required roadblock heading replaced with the README-style brand header: the logo sits centered on top with the `fvf • viewer` name directly below it in a large font (the "Desktop Required" title is removed); the descriptive message, the 1024px hint, and the Share action are unchanged, and the dialog's accessible name now comes from the app-name heading.

### Fixed

- Public changelog snapshots now carry the released history: the truncation step previously kept only the changelog preamble and public-history note while silently dropping every released section and compare link (contradicting its own documentation), so the public repository's CHANGELOG listed no versions at all; it now keeps all `## [X.Y.Z]` sections and their footer links and drops only accumulating `Working Version`/`Unreleased` content.

## [0.8.3] - 2026-09-29

### Changed

- Desktop Required roadblock minimum width corrected from 1900px back to 1024px: the 1900px bar was calibrated against physical screen width, but browsers report CSS pixels (reduced by OS display scaling, LibreWolf letterboxing, scrollbars, and sidebars), so ordinary 1920px desktops hit the roadblock; the hint now reads "Open this page on a screen wider than 1024px, or try rotating your device." (no phone reaches 1024 CSS px in any orientation, while standard tablets clear it in landscape).

### Fixed

- Release publisher (`publish-public.yml`) now parents each public snapshot commit on the previous public `main` (fast-forwardable history) instead of pushing an orphan replacement, which the public repository's non-fast-forward ruleset correctly rejected — every release after the first would have failed like v0.8.2's run did; the public `main` for v0.8.2 was reconciled with a tree-identical fast-forward commit and the ruleset is untouched.

## [0.8.2] - 2026-09-29

### Added

- Copy control next to the Export PNG button (subtle icon button with a tooltip) that writes the current high-resolution waveform snapshot PNG to the clipboard as an image instead of downloading it; it honors the "Invert for print" toggle, respects the canvas-readback permission gate, shows a transient copied check, and stays hidden on browsers without image clipboard support.
- Production launch operations (pre-batch main work, issue #22): Cloud Run region cutover to `us-central1` (managed TLS domain mapping; documented owner decision), an e2e production smoke-test mode (`FVF_E2E_BASE_URL` runs the suite against the live deployment), the `deploy/launch-checklist.md` operator guide (executed and recorded for the fvf-viewer.com launch), and the owner's successful manual launch pass.
- Public-snapshot publisher hardening (pre-batch main work): the changelog truncation script accepts a target path and Prettier-formats the truncated public changelog, empty `[Unreleased]` sections are omitted from public snapshots, `docs/` is excluded from public snapshots, and README assets moved to `.github/`.

### Changed

- Legal footer disclaimer reworded per the brand name: `fvf • viewer is not affiliated with, endorsed by, or sponsored by Fluke Corporation. Fluke and ScopeMeter are registered trademarks of Fluke Corporation.` (drops the "independent open-source project" clause; overview §4.3 quote updated to match).
- GitHub repository link icon (drop header and metadata banner) restyled to the classic GitHub badge: white-filled circle with the black octocat silhouette (previously a currentColor stroke-only outline).
- Desktop Required roadblock rework for narrow screens (< 1900px, raised from 1024px): the fvf • viewer brand lockup (logo + wordmark) is centered above the "Desktop Required" title, the copy now explains the wide-screen design ("This app is designed for multi-channel waveform analysis on wide screens." / "Open this page on a screen at least 1900px wide or switch your device to portrait mode."), the share action is a "Share" button preceded by a platform-appropriate iconoir share icon (share-ios on iOS, share-android otherwise), and the bottom disclaimer is no longer part of the narrow layout (the compact footer variant is removed).

## [0.8.1] - 2026-09-27

### Changed

- The in-app GitHub links (drop header and metadata banner) point at the canonical public repository `openscope-ai/fvf-viewer` instead of the pre-transfer personal path, which redirected into the private source repository.

### Added

- Open-source readiness: MIT license (`FVF Viewer Contributors`); CHANGELOG refactored to Keep a Changelog 1.1.0 with no issue links; committed prose and metadata genericized to corpus-level references (no capture names, counts, or measurement contexts); the local-corpus and coverage suites degrade gracefully when the private empirical oracle manifest is absent; and a one-way release publisher workflow snapshots each release tag to the public repository as a single orphan commit (private artifacts excluded, internal URLs rewritten, coverage report regenerated synthetic-only).

[0.9.4]: https://github.com/openscope-ai/fvf-viewer/compare/v0.9.3...v0.9.4
[0.9.3]: https://github.com/openscope-ai/fvf-viewer/compare/v0.9.2...v0.9.3
[0.9.2]: https://github.com/openscope-ai/fvf-viewer/compare/v0.9.1...v0.9.2
[0.9.1]: https://github.com/openscope-ai/fvf-viewer/compare/v0.9.0...v0.9.1
[0.9.0]: https://github.com/openscope-ai/fvf-viewer/compare/v0.8.5...v0.9.0
[0.8.5]: https://github.com/openscope-ai/fvf-viewer/compare/v0.8.4...v0.8.5
[0.8.4]: https://github.com/openscope-ai/fvf-viewer/compare/v0.8.3...v0.8.4
[0.8.3]: https://github.com/openscope-ai/fvf-viewer/compare/v0.8.2...v0.8.3
[0.8.2]: https://github.com/openscope-ai/fvf-viewer/compare/v0.8.1...v0.8.2
[0.8.1]: https://github.com/openscope-ai/fvf-viewer/releases/tag/v0.8.1
