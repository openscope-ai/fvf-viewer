/**
 * Save `.oswf` options popover (issue #378, extended in #290): anchored dialog
 * for toggling workspace/cursor inclusion (`Include` vs `Data only`), optional
 * bundled Reference Capture + aligned Δt (`With comparison` vs `Primary only`),
 * and customizing the downloaded `.oswf` filename.
 */

import { AnchoredPopover } from "../toolbar/badgeConfig/anchoredPopover";
import { useCaptureStore } from "../../state/captureStore";
import { PNG_FILE_NAME_MAX_LENGTH } from "../../state/pngExportStore";
import { useOswfExportStore } from "../../state/oswfExportStore";
import { useReferenceStore } from "../../state/referenceStore";
import { OptionChips } from "./OptionChips";
import { oswfFileName } from "./exportFileName";

export const OSWF_EXPORT_POPOVER_KEY = "oswf-export";

export default function SaveOswfPopover(props: {
  anchorEl: HTMLElement | null;
  onClose: (refocusAnchor: boolean) => void;
}) {
  const customFileName = useOswfExportStore((s) => s.customFileName);
  const includeWorkspace = useOswfExportStore((s) => s.includeWorkspace);
  const includeReference = useOswfExportStore((s) => s.includeReference);
  const setCustomFileName = useOswfExportStore((s) => s.setCustomFileName);
  const setIncludeWorkspace = useOswfExportStore((s) => s.setIncludeWorkspace);
  const setIncludeReference = useOswfExportStore((s) => s.setIncludeReference);
  const captureFileName = useCaptureStore((s) => s.fileName);
  const hasComparison = useReferenceStore((s) => s.capture !== null);

  const hintText = includeWorkspace
    ? hasComparison && includeReference
      ? "Saves physical waveforms, bundled Reference Capture + Δt, bookmarks, and view & cursor state locally (.oswf)."
      : "Saves physical waveforms, reversible edits, bookmarks, and view & cursor state locally (.oswf)."
    : hasComparison && includeReference
      ? "Data only: saves Primary + Reference waveforms, Δt, reversible channel edits, and bookmarks without viewport or cursor state."
      : "Data only: saves unmodified physical waveforms, provenance, reversible channel edits, and bookmarks at default fit.";

  return (
    <AnchoredPopover
      openKey={OSWF_EXPORT_POPOVER_KEY}
      anchorEl={props.anchorEl}
      ariaLabel="Save .oswf options"
      testId="oswf-export-popover"
      onClose={props.onClose}
    >
      <div className="badge-popover-hero">
        <div className="badge-hero-text">
          <h4 className="badge-static-title">Save .oswf</h4>
          <p className="badge-stats" data-testid="oswf-export-summary">
            Open-Scope Waveform Format v1
          </p>
        </div>
        <button
          type="button"
          className="badge-popover-close"
          aria-label="Close"
          data-testid="oswf-popover-close"
          onClick={() => props.onClose(true)}
        >
          ✕
        </button>
      </div>
      <div className="badge-popover-body">
        <div
          className="badge-settings-section"
          data-testid="oswf-export-section"
        >
          <OptionChips<boolean>
            label="View & cursors"
            ariaLabel="Include view & cursor state"
            domainClassName="oswf-export-domain"
            value={includeWorkspace}
            onSelect={setIncludeWorkspace}
            options={[
              {
                value: true,
                label: "Include",
                testId: "oswf-workspace-include",
              },
              {
                value: false,
                label: "Data only",
                testId: "oswf-workspace-data-only",
              },
            ]}
          />
          {hasComparison ? (
            <OptionChips<boolean>
              label="Dataset"
              ariaLabel="Reference comparison bundling"
              domainClassName="oswf-export-domain"
              value={includeReference}
              onSelect={setIncludeReference}
              options={[
                {
                  value: true,
                  label: "With comparison",
                  testId: "oswf-ref-with-comparison",
                },
                {
                  value: false,
                  label: "Primary only",
                  testId: "oswf-ref-primary-only",
                },
              ]}
            />
          ) : null}
          <div className="badge-setting-row">
            <span className="badge-setting-domain oswf-export-domain">
              Filename
            </span>
            <div className="badge-ghost-field">
              <input
                type="text"
                className="badge-name-input"
                maxLength={PNG_FILE_NAME_MAX_LENGTH}
                placeholder={oswfFileName(captureFileName)}
                value={customFileName}
                aria-label="Custom .oswf download filename (empty uses the derived capture name)"
                data-testid="oswf-filename-field"
                onChange={(event) => setCustomFileName(event.target.value)}
              />
            </div>
          </div>
          <p
            className="badge-popover-hint oswf-export-hint"
            data-testid="oswf-export-hint"
          >
            {hintText}
          </p>
        </div>
      </div>
    </AnchoredPopover>
  );
}
