import { useState } from "react";
import type {
  CategoryVisibility,
  Strategy,
  StrategySummary,
} from "../../../src/core/types.js";
import type { Library } from "../api.js";
import { Markdown } from "../Markdown.js";
import { buildStrategyPath, type SideTab } from "../router.js";
import { extractYouTubeLinks } from "../youtube.js";
import { CategoryLabel } from "./CategoryLabel.js";
import { ConfirmDialog } from "./ConfirmDialog.js";
import { CopyLinkButton } from "./CopyLinkButton.js";
import {
  Arrow,
  ExpandIcon,
  EyeIcon,
  LockIcon,
  SearchIcon,
  TrashIcon,
} from "./Icons.js";
import { Notice } from "./Notice.js";

export type { SideTab };

interface LineupEntry {
  id: string;
  markdown: string;
  images: { attachmentId: string; file: string }[];
}

function collectLineupEntries(strategies: Strategy[]): LineupEntry[] {
  const entries: LineupEntry[] = [];
  for (const strat of strategies) {
    for (const note of strat.overview) {
      entries.push({
        id: `${strat.id}-${note.messageId}`,
        markdown: note.markdown,
        images: [],
      });
    }
    for (const step of strat.steps) {
      entries.push({
        id: `${strat.id}-${step.id}`,
        markdown: step.notes.map((n) => n.markdown).join("\n\n"),
        images: step.images,
      });
    }
  }
  return entries;
}

export function LibraryView({
  library,
  category,
  query,
  side,
  visible,
  searchBusy,
  searchError,
  lineupStrategies,
  lineupsBusy,
  isAdmin,
  onQueryChange,
  onSideChange,
  onOpenStrategy,
  onZoom,
  onToggleVisibility,
  onDeleteCategory,
}: {
  library: Library | null;
  category: string;
  query: string;
  side: SideTab;
  visible: StrategySummary[];
  searchBusy: boolean;
  searchError: string;
  lineupStrategies: Strategy[];
  lineupsBusy: boolean;
  isAdmin: boolean;
  onQueryChange: (next: string) => void;
  onSideChange: (next: SideTab) => void;
  onOpenStrategy: (strategyId: string, step?: string) => void;
  onZoom: (url: string, label: string) => void;
  onToggleVisibility?: (
    categoryId: string,
    next: CategoryVisibility,
  ) => Promise<string | null>;
  onDeleteCategory?: (categoryId: string) => Promise<string | null>;
}) {
  const [visBusyById, setVisBusyById] = useState<Record<string, boolean>>({});
  const [visMessageById, setVisMessageById] = useState<Record<string, string>>(
    {},
  );
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const activeCategory = category
    ? library?.categories.find((item) => item.id === category)
    : undefined;
  const activeCategoryName = activeCategory?.name;
  const isPrivate = activeCategory?.visibility === "private";
  const visBusy = activeCategory ? Boolean(visBusyById[activeCategory.id]) : false;
  const visMessage = activeCategory ? visMessageById[activeCategory.id] ?? null : null;

  const trimmedQuery = query.trim().toLocaleLowerCase();
  const lineupEntries =
    side === "lineups"
      ? collectLineupEntries(lineupStrategies).filter(
          (entry) =>
            !trimmedQuery ||
            entry.markdown.toLocaleLowerCase().includes(trimmedQuery),
        )
      : [];

  return (
    <>
      <div className="library-heading">
        <h1>
          {activeCategoryName ? (
            <CategoryLabel name={activeCategoryName} variant="heading" />
          ) : (
            "Strategies"
          )}
        </h1>
        <div className="library-heading-actions">
          {isAdmin && activeCategory && onToggleVisibility && (
            <button
              type="button"
              className={`visibility-toggle-btn ${isPrivate ? "is-private" : "is-visible"}`}
              disabled={visBusy}
              onClick={async () => {
                const targetId = activeCategory.id;
                const next: CategoryVisibility = isPrivate
                  ? "visible"
                  : "private";
                setVisBusyById((prev) => ({ ...prev, [targetId]: true }));
                setVisMessageById((prev) => {
                  const copy = { ...prev };
                  delete copy[targetId];
                  return copy;
                });
                try {
                  const warning = await onToggleVisibility(targetId, next);
                  if (warning) {
                    setVisMessageById((prev) => ({
                      ...prev,
                      [targetId]: warning,
                    }));
                  }
                } finally {
                  setVisBusyById((prev) => {
                    const copy = { ...prev };
                    delete copy[targetId];
                    return copy;
                  });
                }
              }}
              title={
                isPrivate
                  ? "Private on Stratdeck & Discord — click to make visible to all"
                  : "Visible to all on Stratdeck & Discord — click to make private"
              }
            >
              {isPrivate ? <LockIcon /> : <EyeIcon />}
              <span>
                {visBusy
                  ? "Updating…"
                  : isPrivate
                    ? "Private (make visible)"
                    : "Visible to all"}
              </span>
            </button>
          )}
          {activeCategoryName && <CopyLinkButton />}
          {isAdmin && activeCategory && onDeleteCategory && (
            <button
              type="button"
              className="danger-btn"
              onClick={() => setConfirmDeleteOpen(true)}
              title="Delete category on Stratdeck and Discord"
            >
              <TrashIcon />
              <span>Delete</span>
            </button>
          )}
        </div>
      </div>
      {visMessage && <Notice>{visMessage}</Notice>}
      {activeCategory && onDeleteCategory && (
        <ConfirmDialog
          open={confirmDeleteOpen}
          title={`Delete "${activeCategory.name}"?`}
          description="This will permanently delete this category and all of its strategy and lineup channels on both Discord and Stratdeck."
          confirmLabel="Delete category"
          busy={deleteBusy}
          onCancel={() => setConfirmDeleteOpen(false)}
          onConfirm={async () => {
            const targetId = activeCategory.id;
            setDeleteBusy(true);
            try {
              const warning = await onDeleteCategory(targetId);
              setConfirmDeleteOpen(false);
              if (warning) {
                setVisMessageById((prev) => ({ ...prev, [targetId]: warning }));
              }
            } finally {
              setDeleteBusy(false);
            }
          }}
        />
      )}
      <div className="filters">
        <div className="search">
          <label htmlFor="search">
            {side === "lineups"
              ? "Search lineups"
              : "Search strategies and notes"}
          </label>
          <div className="search-input-wrap">
            <SearchIcon />
            <input
              id="search"
              type="search"
              maxLength={200}
              placeholder={
                side === "lineups"
                  ? "Search lineups…"
                  : "Search names, categories, notes…"
              }
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
            />
            {query.length > 0 && (
              <button
                type="button"
                className="search-clear-btn"
                onClick={() => onQueryChange("")}
                aria-label="Clear search query"
              >
                ✕
              </button>
            )}
          </div>
        </div>
        <fieldset className="side-filter">
          <legend>Side</legend>
          <div className="segmented-track">
            {(
              [
                ["attack", "Attack"],
                ["defense", "Defense"],
                ["lineups", "Lineups"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                aria-pressed={side === value}
                className={side === value ? "active" : ""}
                onClick={() => onSideChange(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </fieldset>
      </div>

      {side === "lineups" ? (
        <>
          <div className="list-heading" aria-live="polite">
            {lineupsBusy
              ? "Loading lineups…"
              : `${lineupEntries.length} ${lineupEntries.length === 1 ? "lineup" : "lineups"}`}
          </div>
          {!lineupsBusy &&
            library &&
            (lineupEntries.length ? (
              <div className="lineups-list">
                {lineupEntries.map((entry, idx) => {
                  const videos = extractYouTubeLinks(entry.markdown);
                  return (
                    <article className="lineup-card" key={entry.id}>
                      {entry.markdown && <Markdown text={entry.markdown} />}
                      {videos.length > 0 && (
                        <div className="yt-thumbs">
                          {videos.map((video) => (
                            <a
                              key={video.id}
                              className="yt-thumb"
                              href={video.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label="Watch lineup video on YouTube"
                            >
                              <img
                                src={video.thumbnail}
                                alt="YouTube video thumbnail"
                                loading="lazy"
                                decoding="async"
                                onError={(event) => {
                                  event.currentTarget.closest("a")?.remove();
                                }}
                              />
                              <span className="yt-play" aria-hidden="true">
                                <svg
                                  width="20"
                                  height="20"
                                  viewBox="0 0 24 24"
                                  fill="currentColor"
                                >
                                  <path d="M8 5.14v13.72L19 12 8 5.14z" />
                                </svg>
                              </span>
                            </a>
                          ))}
                        </div>
                      )}
                      {entry.images.length > 0 && (
                        <div className="lineup-images">
                          {entry.images.map((image, i) => {
                            const url = `/api/media/${image.file.slice("images/".length)}`;
                            const label = `Lineup ${idx + 1}, image ${i + 1}`;
                            return (
                              <button
                                key={image.attachmentId}
                                className="image-button"
                                aria-label={`Enlarge ${label}`}
                                onClick={() => onZoom(url, label)}
                              >
                                <img src={url} alt={label} />
                                <span className="image-zoom-badge">
                                  <ExpandIcon />
                                  <span>Enlarge</span>
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            ) : (
              <section className="empty">
                <h2>
                  {trimmedQuery ? "No matching lineups" : "No lineups yet"}
                </h2>
                <p>
                  {trimmedQuery
                    ? "Try a different search term."
                    : "No lineup messages have been added for this map yet."}
                </p>
                {trimmedQuery && (
                  <button onClick={() => onQueryChange("")}>
                    Clear search
                  </button>
                )}
              </section>
            ))}
        </>
      ) : (
        <>
          {searchError && (
            <p className="error" role="alert">
              {searchError} Clear the search or try another query.
            </p>
          )}
          <div className="list-heading" aria-live="polite">
            {searchBusy
              ? "Searching notes…"
              : `${visible.length} ${visible.length === 1 ? "strategy" : "strategies"}`}
          </div>
          {!searchBusy &&
            !searchError &&
            library &&
            (visible.length ? (
              <div className="strategy-list">
                {visible.map((item) => {
                  const initialStep = item.stepCount ? "1" : "notes";
                  const href = buildStrategyPath(
                    activeCategory,
                    item,
                    initialStep,
                    side,
                  );
                  return (
                    <a
                      className="strategy-row"
                      key={item.id}
                      href={href}
                      onClick={(event) => {
                        if (
                          !event.metaKey &&
                          !event.ctrlKey &&
                          !event.shiftKey &&
                          !event.altKey &&
                          event.button === 0
                        ) {
                          event.preventDefault();
                          onOpenStrategy(item.id, initialStep);
                        }
                      }}
                    >
                      <div className="row-main">
                        <h2>{item.title}</h2>
                      </div>
                      <div className="row-meta">
                        {item.syncStatus === "stale" && (
                          <span
                            className="tag tag-stale"
                            title="Recent updates are syncing"
                          >
                            Updating…
                          </span>
                        )}
                        {item.tags.map((tag) => (
                          <span className={`tag tag-${tag}`} key={tag}>
                            {tag}
                          </span>
                        ))}
                        <span className="step-badge">
                          {item.stepCount
                            ? `${item.stepCount} ${item.stepCount === 1 ? "part" : "parts"}`
                            : "Notes only"}
                        </span>
                        <span className="row-open">
                          <span>Open walkthrough</span>
                          <Arrow />
                        </span>
                      </div>
                    </a>
                  );
                })}
              </div>
            ) : (
              <section className="empty">
                <h2>
                  {library.strategies.length
                    ? "No matching strategies"
                    : "The playbook is empty"}
                </h2>
                <p>
                  {library.strategies.length
                    ? "Try a different search, category, or side."
                    : "No strategies have been published yet."}
                </p>
                {query.trim() && (
                  <button onClick={() => onQueryChange("")}>
                    Clear search
                  </button>
                )}
              </section>
            ))}
        </>
      )}
    </>
  );
}
