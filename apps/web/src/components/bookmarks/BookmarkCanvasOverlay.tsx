/**
 * Canvas-anchored overlay for sample-pinned bookmarks (issue #289):
 * - Right-click context menu (`Add bookmark here`, `Edit bookmark`, `Delete bookmark`)
 * - Flag hover tooltip (full label, timestamp, channel tag, note preview)
 * - Anchored create/edit dialog popover (Label, Channel pill selector, Note)
 * - Global `B` keyboard shortcut (outside text inputs/dialogs)
 */

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import { createPortal } from "react-dom";
import {
  BOOKMARKS_MAX_COUNT,
  BOOKMARK_LABEL_MAX_LENGTH,
  BOOKMARK_NOTE_MAX_LENGTH,
  bookmarkDisplayTitle,
  resolveActiveVisibleCursor,
} from "../../capture/bookmarks";
import { useChannelCatalog } from "../../capture/channelCatalog";
import { useBookmarksStore } from "../../state/bookmarksStore";
import { useCursorStore } from "../../state/cursorStore";
import { useViewportStore } from "../../state/viewportStore";
import type { CaptureBookmark, ParsedCapture } from "../../types/capture";
import { formatTime } from "../cursors/siFormat";
import { useBadgePopoverStore } from "../toolbar/badgeConfig/anchoredPopover";
import type {
  BookmarkContextMenuEvent,
  BookmarkHoverEvent,
  ViewportController,
} from "../canvas/viewportController";

const VIEWPORT_MARGIN_PX = 12;
const ANCHOR_OFFSET_PX = 6;

interface FloatingPos {
  left: number;
  top: number;
}

function clampPopoverPosition(
  anchorX: number,
  anchorY: number,
  rect: DOMRect,
  preferAbove: boolean,
): FloatingPos {
  const maxLeft = Math.max(
    VIEWPORT_MARGIN_PX,
    window.innerWidth - rect.width - VIEWPORT_MARGIN_PX,
  );
  const left = Math.max(VIEWPORT_MARGIN_PX, Math.min(anchorX, maxLeft));
  const fitsBelow =
    anchorY + ANCHOR_OFFSET_PX + rect.height <=
    window.innerHeight - VIEWPORT_MARGIN_PX;
  const fitsAbove =
    anchorY - ANCHOR_OFFSET_PX - rect.height >= VIEWPORT_MARGIN_PX;

  let top: number;
  if ((preferAbove && fitsAbove) || (!fitsBelow && fitsAbove)) {
    top = anchorY - ANCHOR_OFFSET_PX - rect.height;
  } else {
    top = Math.min(
      anchorY + ANCHOR_OFFSET_PX,
      Math.max(
        VIEWPORT_MARGIN_PX,
        window.innerHeight - rect.height - VIEWPORT_MARGIN_PX,
      ),
    );
  }
  return { left, top };
}

function isEditableFocusTarget(target: EventTarget | null): boolean {
  const el =
    target instanceof HTMLElement
      ? target
      : document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
  if (!el) return false;
  const tag = el.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  return el.isContentEditable;
}

export interface BookmarkCanvasOverlayProps {
  capture: ParsedCapture | null;
  controllerRef: MutableRefObject<ViewportController | null>;
  contextMenu: BookmarkContextMenuEvent | null;
  onCloseContextMenu: () => void;
  hoverInfo: BookmarkHoverEvent | null;
}

export default function BookmarkCanvasOverlay({
  capture,
  controllerRef,
  contextMenu,
  onCloseContextMenu,
  hoverInfo,
}: BookmarkCanvasOverlayProps) {
  const bookmarks = useBookmarksStore((s) => s.bookmarks);
  const editorRequest = useBookmarksStore((s) => s.editorRequest);
  const openEditor = useBookmarksStore((s) => s.openEditor);
  const closeEditor = useBookmarksStore((s) => s.closeEditor);
  const addBookmark = useBookmarksStore((s) => s.addBookmark);
  const updateBookmark = useBookmarksStore((s) => s.updateBookmark);
  const deleteBookmark = useBookmarksStore((s) => s.deleteBookmark);

  const catalog = useChannelCatalog();

  const [label, setLabel] = useState("");
  const [note, setNote] = useState("");
  const [channelId, setChannelId] = useState<string>("");

  const menuRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const labelInputRef = useRef<HTMLInputElement | null>(null);

  const [menuPos, setMenuPos] = useState<FloatingPos | null>(null);
  const [editorPos, setEditorPos] = useState<FloatingPos | null>(null);
  const [tooltipPos, setTooltipPos] = useState<FloatingPos | null>(null);

  const editingBookmark: CaptureBookmark | null =
    editorRequest?.mode === "edit" && editorRequest.bookmarkId
      ? (bookmarks.find((b) => b.id === editorRequest.bookmarkId) ?? null)
      : null;

  // Initialize form draft when editorRequest opens or switches target.
  useEffect(() => {
    if (!editorRequest) return;
    useBadgePopoverStore.getState().setOpen(null);
    if (editorRequest.mode === "edit") {
      const target = useBookmarksStore
        .getState()
        .bookmarks.find((b) => b.id === editorRequest.bookmarkId);
      setLabel(target?.label ?? "");
      setNote(target?.note ?? "");
      setChannelId(target?.channelId ?? "");
    } else {
      setLabel("");
      setNote("");
      setChannelId(editorRequest.defaultChannelId ?? "");
    }
  }, [editorRequest]);

  // Close bookmark editor when another badge/export popover opens.
  useEffect(() => {
    return useBadgePopoverStore.subscribe((state) => {
      if (
        state.openKey !== null &&
        useBookmarksStore.getState().editorRequest
      ) {
        useBookmarksStore.getState().closeEditor();
      }
    });
  }, []);

  // Position & dismiss context menu.
  useLayoutEffect(() => {
    if (!contextMenu || !menuRef.current) {
      setMenuPos(null);
      return;
    }
    const rect = menuRef.current.getBoundingClientRect();
    setMenuPos(
      clampPopoverPosition(
        contextMenu.clientX,
        contextMenu.clientY,
        rect,
        false,
      ),
    );
  }, [contextMenu]);

  useEffect(() => {
    if (!contextMenu) return;
    const onPointerDown = (event: PointerEvent) => {
      if (menuRef.current?.contains(event.target as Node)) return;
      onCloseContextMenu();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseContextMenu();
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [contextMenu, onCloseContextMenu]);

  // Position, focus & dismiss editor popover.
  useLayoutEffect(() => {
    if (!editorRequest || !editorRef.current) {
      setEditorPos(null);
      return;
    }
    const rect = editorRef.current.getBoundingClientRect();
    const preferAbove = editorRequest.anchorY > window.innerHeight * 0.6;
    setEditorPos(
      clampPopoverPosition(
        editorRequest.anchorX,
        editorRequest.anchorY,
        rect,
        preferAbove,
      ),
    );
  }, [editorRequest, bookmarks.length]);

  useLayoutEffect(() => {
    if (!editorRequest || !editorPos) return;
    labelInputRef.current?.focus();
  }, [editorRequest, editorPos]);

  useEffect(() => {
    if (!editorRequest) return;
    const onPointerDown = (event: PointerEvent) => {
      if (editorRef.current?.contains(event.target as Node)) return;
      closeEditor();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeEditor();
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [editorRequest, closeEditor]);

  // Position hover tooltip.
  useLayoutEffect(() => {
    if (!hoverInfo || contextMenu || editorRequest || !tooltipRef.current) {
      setTooltipPos(null);
      return;
    }
    const rect = tooltipRef.current.getBoundingClientRect();
    setTooltipPos(
      clampPopoverPosition(
        hoverInfo.screenLeft,
        hoverInfo.screenTop + hoverInfo.screenHeight,
        rect,
        false,
      ),
    );
  }, [hoverInfo, contextMenu, editorRequest]);

  // Global `B` shortcut when focus is outside inputs/dialogs.
  useEffect(() => {
    if (!capture || capture.timestamps.length === 0) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        (event.key !== "b" && event.key !== "B")
      ) {
        return;
      }
      if (isEditableFocusTarget(event.target)) return;
      if (
        useBookmarksStore.getState().editorRequest !== null ||
        useBadgePopoverStore.getState().openKey !== null ||
        document.querySelector("[role='dialog'][aria-modal='true']") !== null
      ) {
        return;
      }
      event.preventDefault();
      onCloseContextMenu();

      const cursorState = useCursorStore.getState();
      const viewportState = useViewportStore.getState();
      const cursorTarget = resolveActiveVisibleCursor(
        capture,
        cursorState,
        viewportState.xMin,
        viewportState.xMax,
      );
      if (cursorTarget) {
        const anchor = controllerRef.current?.getScreenAnchorForSample(
          cursorTarget.sampleIndex,
        ) ?? { x: window.innerWidth / 2, y: 120 };
        useBookmarksStore.getState().openEditor({
          mode: "create",
          sampleIndex: cursorTarget.sampleIndex,
          time: cursorTarget.time,
          anchorX: anchor.x,
          anchorY: anchor.y,
        });
        return;
      }

      const plotTarget = controllerRef.current?.resolvePlotSampleTarget({
        allowHover: true,
      });
      if (plotTarget) {
        useBookmarksStore.getState().openEditor({
          mode: "create",
          sampleIndex: plotTarget.sampleIndex,
          time: plotTarget.time,
          anchorX: plotTarget.anchorX,
          anchorY: plotTarget.anchorY,
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [capture, controllerRef, onCloseContextMenu]);

  const atLimit =
    editorRequest?.mode === "create" && bookmarks.length >= BOOKMARKS_MAX_COUNT;

  const handleSave = () => {
    if (!editorRequest) return;
    if (editorRequest.mode === "create") {
      if (atLimit) return;
      addBookmark({
        sampleIndex: editorRequest.sampleIndex,
        time: editorRequest.time,
        label,
        note,
        channelId: channelId || null,
      });
    } else if (editingBookmark) {
      updateBookmark(editingBookmark.id, {
        label,
        note,
        channelId: channelId || null,
      });
    }
    closeEditor();
  };

  const handleDeleteFromEditor = () => {
    if (editingBookmark) {
      deleteBookmark(editingBookmark.id);
    }
    closeEditor();
  };

  return (
    <>
      {contextMenu &&
        createPortal(
          <div
            ref={menuRef}
            className="bookmark-context-menu"
            role="menu"
            aria-label="Bookmark actions"
            data-testid="bookmark-context-menu"
            style={{
              top: menuPos?.top ?? -9999,
              left: menuPos?.left ?? -9999,
              visibility: menuPos ? "visible" : "hidden",
            }}
          >
            {contextMenu.kind === "empty" ? (
              <button
                type="button"
                role="menuitem"
                className="bookmark-context-item"
                data-testid="context-add-bookmark"
                onClick={() => {
                  onCloseContextMenu();
                  openEditor({
                    mode: "create",
                    sampleIndex: contextMenu.sampleIndex,
                    time: contextMenu.time,
                    ...(contextMenu.defaultChannelId !== undefined
                      ? { defaultChannelId: contextMenu.defaultChannelId }
                      : {}),
                    anchorX: contextMenu.clientX,
                    anchorY: contextMenu.clientY,
                  });
                }}
              >
                Add bookmark here
              </button>
            ) : (
              <>
                <button
                  type="button"
                  role="menuitem"
                  className="bookmark-context-item"
                  data-testid="context-edit-bookmark"
                  onClick={() => {
                    onCloseContextMenu();
                    openEditor({
                      mode: "edit",
                      bookmarkId: contextMenu.bookmark.id,
                      sampleIndex: contextMenu.bookmark.sampleIndex,
                      time: contextMenu.bookmark.time,
                      anchorX: contextMenu.clientX,
                      anchorY: contextMenu.clientY,
                    });
                  }}
                >
                  Edit bookmark
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="bookmark-context-item bookmark-context-item--danger"
                  data-testid="context-delete-bookmark"
                  onClick={() => {
                    deleteBookmark(contextMenu.bookmark.id);
                    onCloseContextMenu();
                  }}
                >
                  Delete bookmark
                </button>
              </>
            )}
          </div>,
          document.body,
        )}

      {hoverInfo &&
        !contextMenu &&
        !editorRequest &&
        createPortal(
          <div
            ref={tooltipRef}
            className="bookmark-hover-tooltip"
            role="tooltip"
            data-testid="bookmark-hover-tooltip"
            style={{
              top: tooltipPos?.top ?? -9999,
              left: tooltipPos?.left ?? -9999,
              visibility: tooltipPos ? "visible" : "hidden",
            }}
          >
            <div className="bookmark-hover-tooltip-header">
              <span className="bookmark-hover-tooltip-title">
                {bookmarkDisplayTitle(
                  hoverInfo.rect.bookmark,
                  hoverInfo.rect.oneBasedIndex,
                )}
              </span>
              <span className="bookmark-hover-tooltip-time">
                {formatTime(hoverInfo.rect.bookmark.time)}
              </span>
            </div>
            <div className="bookmark-hover-tooltip-channel">
              {hoverInfo.rect.channelColor && (
                <span
                  className="bookmark-channel-dot"
                  style={{ backgroundColor: hoverInfo.rect.channelColor }}
                  aria-hidden="true"
                />
              )}
              <span>{hoverInfo.rect.channelDisplayName ?? "All channels"}</span>
            </div>
            {hoverInfo.rect.bookmark.note && (
              <p className="bookmark-hover-tooltip-note">
                {hoverInfo.rect.bookmark.note}
              </p>
            )}
          </div>,
          document.body,
        )}

      {editorRequest &&
        createPortal(
          <div
            ref={editorRef}
            className="badge-popover bookmark-editor-popover"
            role="dialog"
            aria-modal="false"
            aria-label={
              editorRequest.mode === "create" ? "Add bookmark" : "Edit bookmark"
            }
            data-testid="bookmark-editor-popover"
            style={{
              top: editorPos?.top ?? -9999,
              left: editorPos?.left ?? -9999,
              visibility: editorPos ? "visible" : "hidden",
            }}
          >
            <div className="badge-popover-hero">
              <div className="badge-hero-text">
                <h4 className="badge-static-title">
                  {editorRequest.mode === "create"
                    ? "Add bookmark"
                    : "Edit bookmark"}
                </h4>
                <p
                  className="badge-stats"
                  data-testid="bookmark-editor-timestamp"
                >
                  @ {formatTime(editorRequest.time)} (sample{" "}
                  {editorRequest.sampleIndex})
                </p>
              </div>
              <button
                type="button"
                className="badge-popover-close"
                aria-label="Close bookmark editor"
                data-testid="bookmark-editor-close"
                onClick={closeEditor}
              >
                ✕
              </button>
            </div>
            <div className="badge-popover-body bookmark-editor-body">
              <label className="bookmark-field">
                <span className="bookmark-field-label">Label</span>
                <input
                  ref={labelInputRef}
                  type="text"
                  className="badge-name-input bookmark-label-input"
                  data-testid="bookmark-label-input"
                  maxLength={BOOKMARK_LABEL_MAX_LENGTH}
                  placeholder="Optional title (falls back to #N)"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleSave();
                    }
                  }}
                />
              </label>

              <div className="bookmark-field">
                <span className="bookmark-field-label">Channel</span>
                <div
                  className="badge-setting-chips bookmark-channel-pills"
                  role="group"
                  aria-label="Bookmark channel scope"
                >
                  <button
                    type="button"
                    className="badge-opacity-chip badge-setting-chip"
                    aria-pressed={channelId === ""}
                    data-testid="bookmark-channel-pill-all"
                    onClick={() => setChannelId("")}
                  >
                    All
                  </button>
                  {catalog.primary.map((ch) => (
                    <button
                      key={ch.id}
                      type="button"
                      className="badge-opacity-chip badge-setting-chip bookmark-channel-pill"
                      aria-pressed={channelId === ch.id}
                      data-testid={`bookmark-channel-pill-${ch.id}`}
                      onClick={() => setChannelId(ch.id)}
                    >
                      <span
                        className="bookmark-channel-dot"
                        style={{ backgroundColor: ch.color }}
                        aria-hidden="true"
                      />
                      {ch.id}
                    </button>
                  ))}
                </div>
              </div>

              <label className="bookmark-field">
                <span className="bookmark-field-label">
                  Note ({note.length}/{BOOKMARK_NOTE_MAX_LENGTH})
                </span>
                <textarea
                  className="bookmark-note-input"
                  data-testid="bookmark-note-input"
                  maxLength={BOOKMARK_NOTE_MAX_LENGTH}
                  rows={3}
                  placeholder="Multi-line annotation..."
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                      e.preventDefault();
                      handleSave();
                    }
                  }}
                />
              </label>

              {atLimit && (
                <p
                  className="bookmark-limit-warning"
                  data-testid="bookmark-limit-warning"
                >
                  Maximum of {BOOKMARKS_MAX_COUNT} bookmarks reached for this
                  capture.
                </p>
              )}

              <div className="bookmark-editor-actions">
                {editorRequest.mode === "edit" && editingBookmark && (
                  <button
                    type="button"
                    className="bookmark-btn bookmark-btn--danger"
                    data-testid="bookmark-editor-delete-button"
                    onClick={handleDeleteFromEditor}
                  >
                    Delete
                  </button>
                )}
                <div className="bookmark-editor-actions-right">
                  <button
                    type="button"
                    className="bookmark-btn bookmark-btn--secondary"
                    data-testid="bookmark-cancel-button"
                    onClick={closeEditor}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="bookmark-btn bookmark-btn--primary"
                    data-testid="bookmark-save-button"
                    disabled={atLimit}
                    onClick={handleSave}
                  >
                    Save
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
