import type { StrategySummary } from "../../../src/core/types.js";
import type { Library } from "../api.js";
import { CategoryLabel } from "./CategoryLabel.js";
import { Arrow, SearchIcon } from "./Icons.js";

export function LibraryView({
  library,
  category,
  query,
  side,
  visible,
  searchBusy,
  searchError,
  onQueryChange,
  onSideChange,
}: {
  library: Library | null;
  category: string;
  query: string;
  side: string;
  visible: StrategySummary[];
  searchBusy: boolean;
  searchError: string;
  onQueryChange: (next: string) => void;
  onSideChange: (next: string) => void;
}) {
  const activeCategoryName = category
    ? library?.categories.find((item) => item.id === category)?.name
    : undefined;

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
      </div>
      <div className="filters">
        <div className="search">
          <label htmlFor="search">Search strategies and notes</label>
          <div className="search-input-wrap">
            <SearchIcon />
            <input
              id="search"
              type="search"
              maxLength={200}
              placeholder="Search names, categories, notes…"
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
        <fieldset>
          <legend>Side</legend>
          {[
            ["", "All sides"],
            ["attack", "Attack"],
            ["defense", "Defense"],
          ].map(([value, label]) => (
            <button
              key={value}
              aria-pressed={side === value}
              className={side === value ? "active" : ""}
              onClick={() => onSideChange(value ?? "")}
            >
              {label}
            </button>
          ))}
        </fieldset>
      </div>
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
            {visible.map((item) => (
              <a
                className="strategy-row"
                key={item.id}
                href={`#/strategy/${item.id}`}
              >
                <div className="row-main">
                  <h2>{item.title}</h2>
                </div>
                <div className="row-meta">
                  {item.syncStatus === "stale" && (
                    <span
                      className="tag tag-stale"
                      title="Recent Discord edits are syncing"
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
                      ? `${item.stepCount} ${item.stepCount === 1 ? "step" : "steps"}`
                      : "Notes only"}
                  </span>
                  <span className="row-open">
                    <span>Open walkthrough</span>
                    <Arrow />
                  </span>
                </div>
              </a>
            ))}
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
                : "No available channels have been published yet. Ask the owner to check the selected Discord categories and bot access."}
            </p>
            {library.strategies.length > 0 && (
              <button
                onClick={() => {
                  onQueryChange("");
                  onSideChange("");
                }}
              >
                Clear search and side
              </button>
            )}
          </section>
        ))}
    </>
  );
}
