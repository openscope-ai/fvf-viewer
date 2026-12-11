/**
 * Docked bottom Bookmarks list panel (issue #289):
 * Mirrors `MeasurementsTable` directly below `<Oscilloscope />` and is mutually
 * exclusive with it via `CaptureSession`. Clicking any entry centers/jumps the
 * viewport and briefly highlights the marker on canvas.
 */

import type { MouseEvent } from "react";
import {
  BOOKMARKS_MAX_COUNT,
  bookmarkDisplayTitle,
  resolveActiveVisibleCursor,
  resolveBookmarkTime,
} from "../../capture/bookmarks";
import { useChannelCatalog } from "../../capture/channelCatalog";
import { useBookmarksStore } from "../../state/bookmarksStore";
import { setBookmarksPanelOpen } from "../../state/captureSession";
import { useCursorStore } from "../../state/cursorStore";
import { useViewportStore } from "../../state/viewportStore";
import type { ParsedCapture } from "../../types/capture";
import { findNearestSampleIndex } from "../cursors/cursorPlugin";
import { formatTime } from "../cursors/siFormat";

export interface BookmarksPanelProps {
  capture: ParsedCapture | null;
}

export default function BookmarksPanel({ capture }: BookmarksPanelProps) {
  const isOpen = useBookmarksStore((s) => s.isOpen);
  const bookmarks = useBookmarksStore((s) => s.bookmarks);
  const highlightedId = useBookmarksStore((s) => s.highlightedBookmarkId);
  const requestJump = useBookmarksStore((s) => s.requestJump);
  const openEditor = useBookmarksStore((s) => s.openEditor);
  const deleteBookmark = useBookmarksStore((s) => s.deleteBookmark);

  const c1Active = useCursorStore((s) => s.c1Active);
  const c2Active = useCursorStore((s) => s.c2Active);
  const selectedCursor = useCursorStore((s) => s.selectedCursor);
  const c1SampleIndex = useCursorStore((s) => s.c1SampleIndex);
  const c2SampleIndex = useCursorStore((s) => s.c2SampleIndex);
  const xMin = useViewportStore((s) => s.xMin);
  const xMax = useViewportStore((s) => s.xMax);

  const catalog = useChannelCatalog();

  if (!isOpen || !capture) {
    return null;
  }

  const activeCursor = resolveActiveVisibleCursor(
    capture,
    { c1Active, c2Active, selectedCursor, c1SampleIndex, c2SampleIndex },
    xMin,
    xMax,
  );
  const addButtonLabel = activeCursor ? `+ Add at ${activeCursor.id}` : "+ Add";
  const atLimit = bookmarks.length >= BOOKMARKS_MAX_COUNT;

  const handleAdd = (event: MouseEvent<HTMLButtonElement>) => {
    if (atLimit || capture.timestamps.length === 0) return;
    const rect = event.currentTarget.getBoundingClientRect();

    let sampleIndex: number;
    let time: number;
    if (activeCursor) {
      sampleIndex = activeCursor.sampleIndex;
      time = activeCursor.time;
    } else {
      const start = xMin ?? Number(capture.timestamps[0]!);
      const end =
        xMax ?? Number(capture.timestamps[capture.timestamps.length - 1]!);
      const center = (start + end) / 2;
      sampleIndex = findNearestSampleIndex(capture.timestamps, center);
      time = resolveBookmarkTime(capture.timestamps, sampleIndex);
    }

    openEditor({
      mode: "create",
      sampleIndex,
      time,
      anchorX: rect.left,
      anchorY: rect.top,
    });
  };

  return (
    <section
      className="bookmarks-panel"
      aria-label="Waveform bookmarks and annotations"
      data-testid="bookmarks-panel"
    >
      <div className="bookmarks-panel-header">
        <div className="amplitude-measurements-title-group">
          <span className="amplitude-measurements-title">Bookmarks</span>
          <span className="amplitude-measurements-subtitle">
            {bookmarks.length} / {BOOKMARKS_MAX_COUNT} (Primary Capture)
          </span>
        </div>
        <div className="amplitude-measurements-controls">
          <button
            type="button"
            className="measurements-tool-btn"
            data-testid="bookmarks-add-button"
            disabled={atLimit || capture.timestamps.length === 0}
            title={
              atLimit
                ? `Maximum of ${BOOKMARKS_MAX_COUNT} bookmarks reached`
                : activeCursor
                  ? `Add bookmark at ${activeCursor.id}`
                  : "Add bookmark at viewport center"
            }
            onClick={handleAdd}
          >
            {addButtonLabel}
          </button>
          <button
            type="button"
            className="amplitude-measurements-close"
            data-testid="bookmarks-close-button"
            aria-label="Close bookmarks panel"
            title="Close bookmarks panel"
            onClick={() => setBookmarksPanelOpen(false)}
          >
            &times;
          </button>
        </div>
      </div>

      <div className="bookmarks-list" data-testid="bookmarks-list">
        {bookmarks.length === 0 ? (
          <div className="bookmarks-empty" data-testid="bookmarks-empty">
            No bookmarks yet. Right-click the canvas, press B, or click{" "}
            {addButtonLabel}.
          </div>
        ) : (
          bookmarks.map((bm, index) => {
            const oneBased = index + 1;
            const title = bookmarkDisplayTitle(bm, oneBased);
            const hasCustomLabel = Boolean(bm.label?.trim());
            const ch = bm.channelId
              ? (catalog.primary.find(
                  (c) => c.id === bm.channelId || c.rawTag === bm.channelId,
                ) ?? null)
              : null;
            const isHighlighted = highlightedId === bm.id;

            return (
              <div
                key={bm.id}
                className={`bookmarks-row${isHighlighted ? " bookmarks-row--highlighted" : ""}`}
                data-testid="bookmark-row"
                data-bookmark-id={bm.id}
              >
                <button
                  type="button"
                  className="bookmarks-row-jump"
                  data-testid={`bookmark-jump-${bm.id}`}
                  onClick={() => requestJump(bm)}
                >
                  <span className="bookmarks-row-badge">#{oneBased}</span>
                  {hasCustomLabel && (
                    <span className="bookmarks-row-label">{title}</span>
                  )}
                  <span className="bookmarks-row-time">
                    {formatTime(bm.time)}
                  </span>
                  <span className="bookmarks-channel-pill">
                    {ch ? (
                      <>
                        <span
                          className="bookmark-channel-dot"
                          style={{ backgroundColor: ch.color }}
                          aria-hidden="true"
                        />
                        {ch.badgeLabel}
                      </>
                    ) : (
                      "All"
                    )}
                  </span>
                  {bm.note && (
                    <span className="bookmarks-row-note">{bm.note}</span>
                  )}
                </button>
                <div className="bookmarks-row-actions">
                  <button
                    type="button"
                    className="bookmarks-row-action-btn"
                    data-testid="bookmark-row-edit"
                    aria-label={`Edit bookmark ${title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      const rect = e.currentTarget.getBoundingClientRect();
                      openEditor({
                        mode: "edit",
                        bookmarkId: bm.id,
                        sampleIndex: bm.sampleIndex,
                        time: bm.time,
                        anchorX: rect.left,
                        anchorY: rect.top,
                      });
                    }}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="bookmarks-row-action-btn bookmarks-row-action-btn--danger"
                    data-testid="bookmark-row-delete"
                    aria-label={`Delete bookmark ${title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteBookmark(bm.id);
                    }}
                  >
                    Delete
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
