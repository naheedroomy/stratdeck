import { useEffect, useMemo, useState } from "react";
import type { Category } from "../../../src/core/types.js";
import { parseCategoryName } from "../agents.js";
import type { SyncStatus } from "../api.js";
import { CategoryLabel } from "./CategoryLabel.js";
import { ChevronDown, CloseIcon, EyeIcon, LockIcon } from "./Icons.js";

type VisibilityFilter = "all" | "visible" | "private";

const VIS_FILTER_STORAGE_KEY = "stratdeck:visFilter";

function loadVisibilityFilter(): VisibilityFilter {
  try {
    const saved = window.localStorage.getItem(VIS_FILTER_STORAGE_KEY);
    if (saved === "all" || saved === "visible" || saved === "private") {
      return saved;
    }
  } catch {
    // Ignore storage access errors
  }
  return "all";
}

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
  canToggleAdminView,
  previewAsUser,
  syncStatus,
  onSelectCategory,
  onGoHome,
  onCloseMenu,
  onToggleAdminView,
  onSignOut,
}: {
  categories: Category[];
  selectedCategory: string;
  emptyLibrary: boolean;
  menuOpen: boolean;
  isAdmin: boolean;
  canToggleAdminView: boolean;
  previewAsUser: boolean;
  syncStatus: SyncStatus | null;
  onSelectCategory: (id: string) => void;
  onGoHome: () => void;
  onCloseMenu: () => void;
  onToggleAdminView: () => void;
  onSignOut: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  const [visFilter, setVisFilter] = useState<VisibilityFilter>(
    loadVisibilityFilter,
  );
  const [mapFilter, setMapFilter] = useState<string>("");

  const updateVisFilter = (next: VisibilityFilter) => {
    setVisFilter(next);
    try {
      window.localStorage.setItem(VIS_FILTER_STORAGE_KEY, next);
    } catch {
      // Ignore storage access errors
    }
  };

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  const distinctMaps = useMemo(() => {
    const mapNames = new Map<string, string>();
    for (const item of categories) {
      const label = parseCategoryName(item.name).label.trim();
      if (!label) continue;
      const key = label.toLocaleLowerCase();
      if (!mapNames.has(key)) mapNames.set(key, label);
    }
    return [...mapNames.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [categories]);

  const filteredCategories = useMemo(() => {
    return categories.filter((item) => {
      if (isAdmin && visFilter !== "all") {
        const isPriv = item.visibility === "private";
        if (visFilter === "private" && !isPriv) return false;
        if (visFilter === "visible" && isPriv) return false;
      }
      if (mapFilter) {
        const labelKey = parseCategoryName(item.name)
          .label.trim()
          .toLocaleLowerCase();
        if (labelKey !== mapFilter) return false;
      }
      return true;
    });
  }, [categories, isAdmin, visFilter, mapFilter]);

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
          {(isAdmin || distinctMaps.length > 1) && (
            <div className="sidebar-filters">
              {isAdmin && (
                <div
                  className="sidebar-vis-filter"
                  role="group"
                  aria-label="Filter categories by visibility"
                >
                  {(
                    [
                      ["all", "All"],
                      ["visible", "Visible"],
                      ["private", "Private"],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      className={visFilter === val ? "active" : ""}
                      aria-pressed={visFilter === val}
                      onClick={() => updateVisFilter(val)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
              {distinctMaps.length > 1 && (
                <div className="sidebar-map-wrap">
                  <label htmlFor="sidebar-map-filter" className="visually-hidden">
                    Filter by map
                  </label>
                  <select
                    id="sidebar-map-filter"
                    className="sidebar-map-select"
                    value={mapFilter}
                    onChange={(event) => setMapFilter(event.target.value)}
                  >
                    <option value="">All maps</option>
                    {distinctMaps.map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <ChevronDown />
                </div>
              )}
            </div>
          )}
          {filteredCategories.length === 0 ? (
            <p className="sidebar-empty">No matching categories.</p>
          ) : (
            filteredCategories.map((item) => (
              <button
                key={item.id}
                className={selectedCategory === item.id ? "selected" : ""}
                aria-pressed={selectedCategory === item.id}
                title={item.name}
                onClick={() => onSelectCategory(item.id)}
              >
                <CategoryLabel name={item.name} variant="sidebar" />
                {isAdmin && item.visibility === "private" && (
                  <span
                    className="sidebar-private-badge"
                    title="Private (admin & Discord owner only)"
                  >
                    <LockIcon />
                    <span>Private</span>
                  </span>
                )}
              </button>
            ))
          )}
        </nav>
      )}
      <div className="sidebar-bottom">
        {canToggleAdminView && (
          <div className="sidebar-admin-row">
            <span className="admin-role-pill">
              {previewAsUser ? "User preview" : "Admin mode"}
            </span>
            <button
              type="button"
              className={`view-mode-btn ${previewAsUser ? "is-preview" : ""}`}
              onClick={onToggleAdminView}
              title={
                previewAsUser
                  ? "Switch back to Admin view"
                  : "Preview Stratdeck as a regular team user"
              }
            >
              {previewAsUser ? <LockIcon /> : <EyeIcon />}
              <span>{previewAsUser ? "Admin view" : "User view"}</span>
            </button>
          </div>
        )}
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
