/**
 * Landing-only browser-local Recent captures strip (issue #290):
 * - Completely hidden when empty so the first-time drop page (ADR 0012) stays
 *   uncluttered.
 * - Shows locally cached captures (IndexedDB + localStorage continuity) with
 *   1-click reopen, compact metadata, per-item remove (×), and Clear all.
 */

import { useState } from "react";
import { CaptureSession } from "../../state/captureSession";
import {
  clearAllRecentCaptures,
  removeRecentCapture,
  useRecentCapturesStore,
} from "../../state/localSessionStore";

function formatRelativeTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const deltaSec = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (deltaSec < 60) return "just now";
  const mins = Math.round(deltaSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(ms).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

function formatSampleCount(count: number): string {
  if (count >= 1000 && count % 1000 === 0) {
    return `${count / 1000}k`;
  }
  return count.toLocaleString();
}

export default function RecentCapturesStrip() {
  const entries = useRecentCapturesStore((state) => state.entries);
  const [openingKey, setOpeningKey] = useState<string | null>(null);

  if (entries.length === 0) {
    return null;
  }

  return (
    <section
      className="recent-captures-strip"
      aria-label="Recent captures"
      data-testid="recent-captures-strip"
    >
      <div className="recent-captures-header">
        <div className="recent-captures-heading">
          <span className="recent-captures-title">Recent captures</span>
          <span className="recent-captures-badge">Stored locally</span>
        </div>
        <button
          type="button"
          className="recent-captures-clear"
          data-testid="recent-captures-clear-all"
          onClick={() => {
            void clearAllRecentCaptures();
          }}
        >
          Clear all
        </button>
      </div>
      <ul className="recent-captures-list" data-testid="recent-captures-list">
        {entries.map((entry) => {
          const isOpening = openingKey === entry.fileKey;
          const timeAgo = formatRelativeTime(entry.lastOpenedAt);
          return (
            <li
              key={entry.fileKey}
              className="recent-capture-item"
              data-testid="recent-capture-item"
            >
              <button
                type="button"
                className="recent-capture-open"
                data-testid="recent-capture-open"
                disabled={openingKey !== null}
                onClick={async () => {
                  setOpeningKey(entry.fileKey);
                  try {
                    await CaptureSession.reopenRecentCapture(entry.fileKey);
                  } finally {
                    setOpeningKey((prev) =>
                      prev === entry.fileKey ? null : prev,
                    );
                  }
                }}
              >
                <span className="recent-capture-name" title={entry.fileName}>
                  {isOpening ? `Opening ${entry.fileName}…` : entry.fileName}
                </span>
                <span className="recent-capture-meta">
                  <span>{entry.channelCount} ch</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatSampleCount(entry.sampleCount)} pts</span>
                  {entry.bookmarkCount > 0 ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="recent-capture-pill">
                        {entry.bookmarkCount}{" "}
                        {entry.bookmarkCount === 1 ? "bookmark" : "bookmarks"}
                      </span>
                    </>
                  ) : null}
                  {entry.hasComparison ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="recent-capture-pill">Compare</span>
                    </>
                  ) : null}
                  {timeAgo ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{timeAgo}</span>
                    </>
                  ) : null}
                </span>
              </button>
              <button
                type="button"
                className="recent-capture-remove"
                aria-label={`Remove ${entry.fileName} from recent captures`}
                title={`Remove ${entry.fileName}`}
                data-testid="recent-capture-remove"
                onClick={() => {
                  void removeRecentCapture(entry.fileKey);
                }}
              >
                ×
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
