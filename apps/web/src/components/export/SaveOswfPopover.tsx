/**
 * Save `.oswf` options popover (issue #378): lightweight anchored dialog for
 * customizing the downloaded `.oswf` filename, structured to host future
 * `#290` workspace/reference bundling toggles without redesigning the control.
 */

import { AnchoredPopover } from "../toolbar/badgeConfig/anchoredPopover";
import { useCaptureStore } from "../../state/captureStore";
import { PNG_FILE_NAME_MAX_LENGTH } from "../../state/pngExportStore";
import { useOswfExportStore } from "../../state/oswfExportStore";
import { oswfFileName } from "./exportFileName";

export const OSWF_EXPORT_POPOVER_KEY = "oswf-export";

export default function SaveOswfPopover(props: {
  anchorEl: HTMLElement | null;
  onClose: (refocusAnchor: boolean) => void;
}) {
  const customFileName = useOswfExportStore((s) => s.customFileName);
  const setCustomFileName = useOswfExportStore((s) => s.setCustomFileName);
  const captureFileName = useCaptureStore((s) => s.fileName);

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
          <p className="badge-popover-hint" data-testid="oswf-export-hint">
            Saves physical values, overload polarity, provenance, and reversible
            channel names &amp; Invert ± locally (.oswf).
          </p>
        </div>
      </div>
    </AnchoredPopover>
  );
}
