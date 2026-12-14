/**
 * Header `Save .oswf ▾` split-action control (issue #378, extended in #290):
 * - Primary button: 1-click non-destructive client-side `.oswf` ZIP export
 *   encoded off the main thread in the dedicated Web Worker (with optional
 *   portable `workspace` state and bundled Reference Capture + aligned Δt).
 * - Chevron button (`▾`): opens the anchored options/filename popover.
 * No capture data ever leaves the browser.
 */

import { useCallback, useRef, useState } from "react";
import { makeChannelId } from "../../capture/channelCatalog";
import { useBookmarksStore } from "../../state/bookmarksStore";
import { collectCurrentWorkspaceState } from "../../state/captureSession";
import { useCaptureStore } from "../../state/captureStore";
import { useChannelDisplayStore } from "../../state/channelDisplayStore";
import { useChannelNamesStore } from "../../state/channelNamesStore";
import { useOswfExportStore } from "../../state/oswfExportStore";
import { useReferenceStore } from "../../state/referenceStore";
import type { CaptureUserEdits, ParsedCapture } from "../../types/capture";
import { encodeCaptureToOswf } from "../../workers/workerClient";
import { isChannelKey, isRefChannelKey } from "../canvas/channelDisplay";
import { useBadgePopoverStore } from "../toolbar/badgeConfig/anchoredPopover";
import { normalizeOswfFileName } from "./exportFileName";
import SaveOswfPopover, { OSWF_EXPORT_POPOVER_KEY } from "./SaveOswfPopover";

function collectSlotUserEdits(
  capture: ParsedCapture,
  slot: "primary" | "reference",
  customNames: Readonly<Record<string, string>>,
  displayConfigs: ReturnType<
    typeof useChannelDisplayStore.getState
  >["keyConfigs"],
): CaptureUserEdits | undefined {
  const channelNames: Record<string, string> = {};
  const channelInvert: Record<string, boolean> = {};

  for (const ch of capture.channels) {
    const id = ch.id ?? ch.name;
    const lookupKey =
      slot === "reference" ? makeChannelId("reference", ch.name) : id;
    const custom = (
      customNames[lookupKey] ??
      (slot === "reference"
        ? customNames[makeChannelId("reference", id)]
        : customNames[ch.name]) ??
      ""
    ).trim();
    if (custom) {
      channelNames[id] = custom;
    }

    const displayKey =
      slot === "reference" ? makeChannelId("reference", ch.name) : ch.name;
    if (
      isChannelKey(displayKey) &&
      (slot === "reference"
        ? isRefChannelKey(displayKey)
        : !isRefChannelKey(displayKey)) &&
      displayConfigs[displayKey]?.inverted === true
    ) {
      channelInvert[ch.name] = true;
    }
  }

  const hasNames = Object.keys(channelNames).length > 0;
  const hasInvert = Object.keys(channelInvert).length > 0;
  if (!hasNames && !hasInvert) return undefined;
  return {
    ...(hasNames ? { channelNames } : {}),
    ...(hasInvert ? { channelInvert } : {}),
  };
}

export default function SaveOswfButton() {
  const capture = useCaptureStore((state) => state.capture);
  const fileName = useCaptureStore((state) => state.fileName);
  const parseState = useCaptureStore((state) => state.parseState);
  const customNames = useChannelNamesStore((state) => state.names);
  const displayConfigs = useChannelDisplayStore((state) => state.keyConfigs);
  const customFileName = useOswfExportStore((state) => state.customFileName);
  const includeWorkspace = useOswfExportStore(
    (state) => state.includeWorkspace,
  );
  const includeReference = useOswfExportStore(
    (state) => state.includeReference,
  );
  const bookmarks = useBookmarksStore((state) => state.bookmarks);
  const refCapture = useReferenceStore((state) => state.capture);
  const refFileName = useReferenceStore((state) => state.fileName);
  const timeSlipSamples = useReferenceStore((state) => state.timeSlipSamples);
  const openKey = useBadgePopoverStore((state) => state.openKey);
  const setOpen = useBadgePopoverStore((state) => state.setOpen);
  const popoverOpen = openKey === OSWF_EXPORT_POPOVER_KEY;
  const optionsRef = useRef<HTMLButtonElement | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSave = useCallback(async () => {
    if (!capture || saving) return;
    setSaving(true);
    try {
      const userEdits =
        collectSlotUserEdits(capture, "primary", customNames, displayConfigs) ??
        {};

      const bundleReference = refCapture !== null && includeReference;
      const workspace = includeWorkspace
        ? collectCurrentWorkspaceState({
            includeReference: bundleReference,
            includeInvert: false,
            includeStackAndWeights: true,
          })
        : undefined;

      const reference =
        bundleReference && refCapture
          ? {
              capture: refCapture,
              fileName: refFileName ?? undefined,
              userEdits: collectSlotUserEdits(
                refCapture,
                "reference",
                customNames,
                displayConfigs,
              ),
              timeSlipSamples,
            }
          : undefined;

      const buffer = await encodeCaptureToOswf(capture, userEdits, {
        originalFileName: fileName ?? undefined,
        annotations: bookmarks,
        ...(workspace !== undefined ? { workspace } : {}),
        ...(reference !== undefined ? { reference } : {}),
      });
      const blob = new Blob([buffer], { type: "application/zip" });
      const url = URL.createObjectURL(blob);
      try {
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = normalizeOswfFileName(customFileName, fileName);
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
      } finally {
        URL.revokeObjectURL(url);
      }
    } catch (error) {
      console.error("[oswf-export] failed:", error);
    } finally {
      setSaving(false);
    }
  }, [
    capture,
    saving,
    customNames,
    displayConfigs,
    fileName,
    customFileName,
    bookmarks,
    includeWorkspace,
    includeReference,
    refCapture,
    refFileName,
    timeSlipSamples,
  ]);

  const disabled = !capture || parseState === "parsing" || saving;

  return (
    <>
      <span
        className={`oswf-save-chip${popoverOpen ? " oswf-save-chip--open" : ""}`}
        role="group"
        aria-label="Save .oswf and its options"
        data-testid="oswf-save-chip"
      >
        <button
          type="button"
          className="oswf-save-btn"
          disabled={disabled}
          aria-label="Save capture as .oswf"
          title="Save capture as non-destructive .oswf archive"
          data-testid="save-oswf-button"
          onClick={handleSave}
        >
          {saving ? "Saving…" : "Save .oswf"}
        </button>
        <span className="oswf-save-divider" aria-hidden="true" />
        <button
          type="button"
          ref={optionsRef}
          className="oswf-save-options-btn"
          disabled={disabled}
          aria-haspopup="dialog"
          aria-expanded={popoverOpen}
          aria-label="Save .oswf options"
          title="Save .oswf options"
          data-testid="save-oswf-options-button"
          onClick={() => {
            setOpen(popoverOpen ? null : OSWF_EXPORT_POPOVER_KEY);
          }}
        >
          ▾
        </button>
      </span>
      <SaveOswfPopover
        anchorEl={optionsRef.current}
        onClose={(refocusAnchor) => {
          setOpen(null);
          if (refocusAnchor) optionsRef.current?.focus();
        }}
      />
    </>
  );
}
