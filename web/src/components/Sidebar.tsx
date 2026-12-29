import { useEffect, useState } from "react";
import type { Category } from "../../../src/core/types.js";
import type { SyncStatus } from "../api.js";
import { CategoryLabel } from "./CategoryLabel.js";
import { CloseIcon, LockIcon } from "./Icons.js";

function formatRelativeTime(iso: string, now: number): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
  if (diffSec < 60) return "Synced just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Synced ${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `Synced ${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `Synced ${diffDays}d ago`;
}

export function Sidebar({
  categories,
  selectedCategory,
  emptyLibrary,
  menuOpen,
  isAdmin,
  syncStatus,
  onSelectCategory,
  onGoHome,
  onCloseMenu,
  onSignOut,
}: {
  categories: Category[];
  selectedCategory: string;
  emptyLibrary: boolean;
  menuOpen: boolean;
  isAdmin: boolean;
  syncStatus: SyncStatus | null;
  onSelectCategory: (id: string) => void;
  onGoHome: () => void;
  onCloseMenu: () => void;
  onSignOut: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  const lastSyncIso =
    syncStatus?.lastSuccessfulSync ??
    syncStatus?.lastSuccessfulReconciliation ??
    null;
  const syncLabel = lastSyncIso
    ? formatRelativeTime(lastSyncIso, now)
    : syncStatus
      ? "Not synced yet"
      : "";
  const syncTitle = lastSyncIso
    ? `Last synced ${new Date(lastSyncIso).toLocaleString()}`
    : undefined;

  return (
    <aside
      className={`sidebar ${menuOpen ? "open" : ""}`}
      id="sidebar-nav"
      role={menuOpen ? "dialog" : undefined}
      aria-modal={menuOpen ? "true" : undefined}
      aria-label="Navigation sidebar"
    >
      <div className="sidebar-header">
        <a
          className="wordmark"
          href="/"
          onClick={(event) => {
            if (
              !event.metaKey &&
              !event.ctrlKey &&
              !event.shiftKey &&
              !event.altKey &&
              event.button === 0
            ) {
              event.preventDefault();
              onGoHome();
            }
            onCloseMenu();
          }}
        >
          Stratdeck
        </a>
        <button
          type="button"
          className="drawer-close-btn"
          onClick={onCloseMenu}
          aria-label="Close navigation menu"
        >
          <CloseIcon />
        </button>
      </div>
      {!emptyLibrary && (
        <nav aria-label="Categories">
          <h2>Categories</h2>
          {categories.map((item) => (
            <button
              key={item.id}
              className={selectedCategory === item.id ? "selected" : ""}
              aria-pressed={selectedCategory === item.id}
              title={item.name}
              onClick={() => onSelectCategory(item.id)}
            >
              <CategoryLabel name={item.name} variant="sidebar" />
              {isAdmin && item.visibility === "private" && (
                <span className="sidebar-private-badge" title="Private (admin & Discord owner only)">
                  <LockIcon />
                  <span>Private</span>
                </span>
              )}
            </button>
          ))}
        </nav>
      )}
      <div className="sidebar-bottom">
        {isAdmin && <p className="admin-role-pill">Admin mode</p>}
        {syncLabel && (
          <p className="sync-meta" title={syncTitle} aria-live="polite">
            <span
              className={`sync-dot ${lastSyncIso ? "synced" : "idle"}`}
              aria-hidden="true"
            />
            <span>{syncLabel}</span>
          </p>
        )}
        <button onClick={onSignOut}>Sign out</button>
      </div>
    </aside>
  );
}
