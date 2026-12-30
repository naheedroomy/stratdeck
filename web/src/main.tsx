import { StrictMode, useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type {
  CategoryVisibility,
  SessionRole,
  Strategy,
  StrategySummary,
} from "../../src/core/types.js";
import { parseCategoryName } from "./agents.js";
import { api, ApiError, type Library, type SyncStatus } from "./api.js";
import { CategoryLabel } from "./components/CategoryLabel.js";
import { Arrow, MenuIcon } from "./components/Icons.js";
import { LibraryView } from "./components/LibraryView.js";
import { Login } from "./components/Login.js";
import { Notice } from "./components/Notice.js";
import { Sidebar } from "./components/Sidebar.js";
import { Walkthrough } from "./components/Walkthrough.js";
import { ZoomDialog } from "./components/ZoomDialog.js";
import { clearMediaCache } from "./mediaCache.js";
import {
  buildLibraryPath,
  buildStrategyPath,
  parseRoute,
  resolveStepSelection,
  type AppRoute,
  type SideTab,
} from "./router.js";
import "./styles.css";

function currentRoute(): AppRoute {
  return parseRoute(window.location.pathname, window.location.hash);
}

function App() {
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [role, setRole] = useState<SessionRole>("viewer");
  const [previewAsUser, setPreviewAsUser] = useState(false);
  const [expired, setExpired] = useState(false);
  const [library, setLibrary] = useState<Library | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [loadError, setLoadError] = useState("");

  const [location, setLocation] = useState<AppRoute>(currentRoute);
  const [category, setCategory] = useState(() => currentRoute().categoryId);
  const [side, setSide] = useState<SideTab>(() => currentRoute().side);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<StrategySummary[]>([]);
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [lineupStrategies, setLineupStrategies] = useState<Strategy[]>([]);
  const [lineupsBusy, setLineupsBusy] = useState(false);
  const [strategy, setStrategy] = useState<Strategy | null>(null);
  const [strategyError, setStrategyError] = useState("");
  const [strategyBusy, setStrategyBusy] = useState(false);
  const [updated, setUpdated] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [zoom, setZoom] = useState<{ url: string; label: string } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [toasts, setToasts] = useState<
    Array<{ id: string; message: string; tone: "info" | "success" | "error" }>
  >([]);
  const strategyRef = useRef(strategy);
  strategyRef.current = strategy;
  const libraryRef = useRef(library);
  libraryRef.current = library;

  const pushPath = useCallback((path: string, replace = false) => {
    const current = window.location.pathname + window.location.hash;
    if (current !== path) {
      if (replace) {
        window.history.replaceState(null, "", path);
      } else {
        window.history.pushState(null, "", path);
      }
    }
    const next = parseRoute(window.location.pathname, window.location.hash);
    setLocation(next);
    if (next.categoryId) setCategory(next.categoryId);
    if (!next.strategyId) setSide(next.side);
    setZoom(null);
    setMenuOpen(false);
  }, []);

  const navigateLibrary = useCallback(
    (catId: string, nextSide: SideTab, replace = false) => {
      const cat = libraryRef.current?.categories.find((c) => c.id === catId);
      setCategory(catId);
      setSide(nextSide);
      pushPath(buildLibraryPath(cat, nextSide), replace);
    },
    [pushPath],
  );

  const navigateStrategy = useCallback(
    (strategyId?: string, step?: string, replace = false) => {
      if (!strategyId) {
        const cat = libraryRef.current?.categories.find(
          (c) => c.id === category,
        );
        pushPath(buildLibraryPath(cat, side), replace);
        return;
      }
      const stratObj =
        strategyRef.current?.id === strategyId
          ? strategyRef.current
          : libraryRef.current?.strategies.find((s) => s.id === strategyId);
      const stratCatId = stratObj?.categoryId ?? category;
      const cat = libraryRef.current?.categories.find(
        (c) => c.id === stratCatId,
      );
      pushPath(
        buildStrategyPath(
          cat,
          stratObj ?? { id: strategyId, title: "" },
          step,
          side,
        ),
        replace,
      );
    },
    [category, side, pushPath],
  );

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [menuOpen]);

  useEffect(() => {
    void api<{ authenticated: boolean; role?: SessionRole }>("/session")
      .then((res) => {
        setRole(res.role === "admin" ? "admin" : "viewer");
        setAuthenticated(true);
      })
      .catch(() => setAuthenticated(false));
    const syncFromUrl = () => {
      const next = currentRoute();
      setLocation(next);
      if (next.categoryId) setCategory(next.categoryId);
      if (!next.strategyId) setSide(next.side);
      setZoom(null);
      setMenuOpen(false);
    };
    const expire = () => {
      clearMediaCache();
      setAuthenticated(false);
      setRole("viewer");
      setExpired(true);
      setLibrary(null);
      setSyncStatus(null);
      setStrategy(null);
      setResults([]);
      setZoom(null);
      setMenuOpen(false);
    };
    window.addEventListener("popstate", syncFromUrl);
    window.addEventListener("hashchange", syncFromUrl);
    window.addEventListener("session-expired", expire);
    return () => {
      window.removeEventListener("popstate", syncFromUrl);
      window.removeEventListener("hashchange", syncFromUrl);
      window.removeEventListener("session-expired", expire);
    };
  }, []);

  const load = useCallback(async (poll = false) => {
    try {
      const [next, sync] = await Promise.all([
        api<Library>("/library"),
        api<SyncStatus>("/status"),
      ]);
      setLibrary(next);
      setSyncStatus(sync);
      setCategory((previous) => {
        const resolved = next.categories.some((item) => item.id === previous)
          ? previous
          : (next.categories[0]?.id ?? "");
        const urlRoute = currentRoute();
        if (!urlRoute.strategyId && resolved) {
          const catObj = next.categories.find((item) => item.id === resolved);
          const canonical = buildLibraryPath(catObj, urlRoute.side);
          if (window.location.pathname + window.location.hash !== canonical) {
            window.history.replaceState(null, "", canonical);
            setLocation(parseRoute(canonical, ""));
          }
        }
        return resolved;
      });
      setLoadError("");

      const current = strategyRef.current;
      if (current) {
        const summary = next.strategies.find((item) => item.id === current.id);
        setUnavailable(!summary);
        if (!summary) setZoom(null);
        setUpdated(Boolean(summary && summary.revision !== current.revision));
        if (summary && summary.syncStatus !== current.syncStatus) {
          setStrategy((previous) =>
            previous && previous.id === current.id
              ? { ...previous, syncStatus: summary.syncStatus }
              : previous,
          );
        }
      }
    } catch (err) {
      if (!poll) {
        setLoadError(
          err instanceof Error ? err.message : "Unable to load the playbook.",
        );
      }
    }
  }, []);

  useEffect(() => {
    if (!authenticated) return;
    void load();
    const timer = window.setInterval(() => {
      void load(true);
    }, 15000);
    return () => clearInterval(timer);
  }, [authenticated, load]);

  useEffect(() => {
    if (!authenticated || !location.strategyId) {
      setStrategy(null);
      return;
    }
    let active = true;
    setStrategy(null);
    setStrategyError("");
    setStrategyBusy(true);
    setUnavailable(false);
    setUpdated(false);
    void api<Strategy>(`/strategies/${encodeURIComponent(location.strategyId)}`)
      .then((value) => {
        if (active) {
          setStrategy(value);
          setCategory(value.categoryId);
          setUnavailable(!value.available);
          const catObj = libraryRef.current?.categories.find(
            (c) => c.id === value.categoryId,
          );
          if (catObj) {
            const { notesSelected, index } = resolveStepSelection(
              value,
              currentRoute().step,
            );
            const canonicalStep = notesSelected ? "notes" : String(index + 1);
            const canonical = buildStrategyPath(
              catObj,
              value,
              canonicalStep,
              side,
            );
            if (window.location.pathname + window.location.hash !== canonical) {
              window.history.replaceState(null, "", canonical);
              setLocation(parseRoute(canonical, ""));
            }
          }
        }
      })
      .catch((err) => {
        if (active) {
          setStrategyError(
            err instanceof ApiError && err.status === 404
              ? "This strategy is unavailable. It may have been removed or moved."
              : "Unable to load this strategy. Try opening it again.",
          );
        }
      })
      .finally(() => {
        if (active) setStrategyBusy(false);
      });
    return () => {
      active = false;
    };
  }, [authenticated, location.strategyId]);

  useEffect(() => {
    if (!authenticated || side === "lineups" || !query.trim()) {
      setResults([]);
      setSearchBusy(false);
      setSearchError("");
      return;
    }
    const controller = new AbortController();
    setSearchBusy(true);
    setSearchError("");
    const timer = window.setTimeout(() => {
      void api<{ results: StrategySummary[] }>(
        `/search?q=${encodeURIComponent(query.trim())}`,
        { signal: controller.signal },
      )
        .then((value) => setResults(value.results))
        .catch((err) => {
          if (!controller.signal.aborted) {
            setSearchError(
              err instanceof Error ? err.message : "Search unavailable.",
            );
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearchBusy(false);
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, side, authenticated]);

  const lineupTargets = (library?.strategies ?? []).filter(
    (item) => item.categoryId === category && item.tags.includes("lineups"),
  );
  const lineupTargetKey = lineupTargets
    .map((item) => `${item.id}:${item.revision}`)
    .join(",");

  useEffect(() => {
    if (!authenticated || side !== "lineups" || location.strategyId) {
      setLineupStrategies([]);
      setLineupsBusy(false);
      return;
    }
    const ids = lineupTargetKey
      ? lineupTargetKey.split(",").map((entry) => entry.split(":")[0]!)
      : [];
    if (ids.length === 0) {
      setLineupStrategies([]);
      setLineupsBusy(false);
      return;
    }
    let active = true;
    setLineupsBusy(true);
    void Promise.all(
      ids.map((id) => api<Strategy>(`/strategies/${encodeURIComponent(id)}`)),
    )
      .then((loaded) => {
        if (active) setLineupStrategies(loaded);
      })
      .catch(() => {
        if (active) setLineupStrategies([]);
      })
      .finally(() => {
        if (active) setLineupsBusy(false);
      });
    return () => {
      active = false;
    };
  }, [authenticated, side, location.strategyId, lineupTargetKey]);

  const { notesSelected, index } = resolveStepSelection(
    strategy,
    location.step,
  );

  const changeStep = useCallback(
    (offset: number) => {
      if (!strategy || unavailable) return;
      const nextIndex = (notesSelected ? -1 : index) + offset;
      if (nextIndex === -1) {
        navigateStrategy(strategy.id, "notes");
      } else if (nextIndex >= 0 && nextIndex < strategy.steps.length) {
        navigateStrategy(strategy.id, String(nextIndex + 1));
      }
    },
    [strategy, index, notesSelected, unavailable, navigateStrategy],
  );

  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (
        zoom ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        (event.target instanceof HTMLElement &&
          event.target.closest(
            'input, textarea, select, [contenteditable="true"]',
          ))
      )
        return;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        changeStep(event.key === "ArrowLeft" ? -1 : 1);
      }
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [changeStep, zoom]);

  useEffect(() => {
    if (authenticated === false) {
      document.title = "Team stratbook";
      return;
    }
    if (!authenticated) {
      document.title = "Stratdeck";
      return;
    }
    const cat = library?.categories.find(
      (item) => item.id === (strategy?.categoryId || category),
    );
    const mapLabel = cat ? parseCategoryName(cat.name).label : "";
    if (strategy && !unavailable) {
      const slide = strategy.steps.length
        ? notesSelected
          ? "Notes"
          : String(index + 1)
        : "";
      const titlePart = slide ? `${strategy.title} (${slide})` : strategy.title;
      document.title = mapLabel
        ? `${titlePart} · ${mapLabel} — Stratdeck`
        : `${titlePart} — Stratdeck`;
      return;
    }
    const sideLabel =
      side === "defense" ? "Defense" : side === "lineups" ? "Lineups" : "Attack";
    document.title = mapLabel
      ? `${mapLabel} · ${sideLabel} — Stratdeck`
      : "Stratdeck";
  }, [authenticated, library, category, side, strategy, unavailable, notesSelected, index]);

  if (authenticated === null) {
    return (
      <main className="loading" role="status">
        Opening Stratdeck…
      </main>
    );
  }
  if (!authenticated) {
    return (
      <Login
        expired={expired}
        onLogin={(nextRole) => {
          setRole(nextRole);
          setAuthenticated(true);
          setExpired(false);
        }}
      />
    );
  }

  const isRealAdmin = role === "admin";
  const isAdmin = isRealAdmin && !previewAsUser;
  const visibleLibrary: Library | null = library
    ? isAdmin
      ? library
      : {
          ...library,
          categories: library.categories.filter(
            (c) => c.visibility !== "private",
          ),
          strategies: library.strategies.filter((s) =>
            library.categories.some(
              (c) => c.id === s.categoryId && c.visibility !== "private",
            ),
          ),
        }
    : null;

  const handleToggleAdminView = () => {
    const nextPreview = !previewAsUser;
    setPreviewAsUser(nextPreview);
    if (nextPreview && library) {
      const currentCatObj = library.categories.find((c) => c.id === category);
      if (currentCatObj?.visibility === "private") {
        const firstVisible = library.categories.find(
          (c) => c.visibility !== "private",
        );
        if (firstVisible) {
          navigateLibrary(firstVisible.id, side, true);
        } else {
          setCategory("");
        }
      }
    }
  };

  const handleToggleVisibility = async (
    categoryId: string,
    next: CategoryVisibility,
  ): Promise<string | null> => {
    const res = await api<{
      id: string;
      visibility: CategoryVisibility;
      discordSynced: boolean;
      discordError?: string;
    }>(`/admin/categories/${encodeURIComponent(categoryId)}/visibility`, {
      method: "PATCH",
      body: JSON.stringify({ visibility: next }),
    });
    setLibrary((prev) =>
      prev
        ? {
            ...prev,
            categories: prev.categories.map((c) =>
              c.id === categoryId ? { ...c, visibility: res.visibility } : c,
            ),
          }
        : prev,
    );
    return res.discordError
      ? `Updated on Stratdeck, but Discord sync failed: ${res.discordError}`
      : null;
  };

  const handleSaveNotes = async (
    strategyId: string,
    patch: { overview?: string; stepId?: string; stepMarkdown?: string },
  ): Promise<string | null> => {
    const res = await api<{
      strategy: Strategy;
      discordSynced: boolean;
      discordError?: string;
    }>(`/admin/strategies/${encodeURIComponent(strategyId)}/notes`, {
      method: "PUT",
      body: JSON.stringify(patch),
    });
    setStrategy(res.strategy);
    setUpdated(false);
    return res.discordError
      ? `Notes saved on Stratdeck, but Discord sync failed: ${res.discordError}`
      : null;
  };

  const pushToast = (
    message: string,
    tone: "info" | "success" | "error" = "info",
    autoDismissMs?: number,
  ) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setToasts((prev) => [...prev, { id, message, tone }]);
    if (autoDismissMs) {
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, autoDismissMs);
    }
    return id;
  };

  const dismissToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  const handleDeleteCategory = (categoryId: string, categoryName: string) => {
    const remainingCategories = (library?.categories ?? []).filter(
      (c) => c.id !== categoryId,
    );
    setLibrary((prev) =>
      prev
        ? {
            ...prev,
            categories: remainingCategories,
            strategies: prev.strategies.filter(
              (s) => s.categoryId !== categoryId,
            ),
          }
        : prev,
    );
    const nextCat = remainingCategories[0];
    if (nextCat) {
      navigateLibrary(nextCat.id, side, true);
    } else {
      setCategory("");
    }

    const pendingId = pushToast(`Deleting "${categoryName}"…`, "info");
    void api<{
      deleted: boolean;
      id: string;
      discordDeleted: boolean;
      discordError?: string;
    }>(`/admin/categories/${encodeURIComponent(categoryId)}`, {
      method: "DELETE",
    })
      .then((res) => {
        dismissToast(pendingId);
        if (res.discordError) {
          pushToast(
            `Removed "${categoryName}" from Stratdeck, but Discord delete failed: ${res.discordError}`,
            "error",
            6000,
          );
        } else {
          pushToast(`Deleted "${categoryName}".`, "success", 3500);
        }
      })
      .catch((err) => {
        dismissToast(pendingId);
        pushToast(
          err instanceof Error
            ? `Failed to delete "${categoryName}": ${err.message}`
            : `Failed to delete "${categoryName}".`,
          "error",
          6000,
        );
        void load(true);
      });
  };

  const handleDeleteStrategy = (strategyId: string, strategyTitle: string) => {
    setLibrary((prev) =>
      prev
        ? {
            ...prev,
            strategies: prev.strategies.filter((s) => s.id !== strategyId),
          }
        : prev,
    );
    navigateLibrary(currentCategory, currentSide, true);

    const pendingId = pushToast(`Deleting "${strategyTitle}"…`, "info");
    void api<{
      deleted: boolean;
      id: string;
      discordDeleted: boolean;
      discordError?: string;
    }>(`/admin/strategies/${encodeURIComponent(strategyId)}`, {
      method: "DELETE",
    })
      .then((res) => {
        dismissToast(pendingId);
        if (res.discordError) {
          pushToast(
            `Removed "${strategyTitle}" from Stratdeck, but Discord delete failed: ${res.discordError}`,
            "error",
            6000,
          );
        } else {
          pushToast(`Deleted "${strategyTitle}".`, "success", 3500);
        }
      })
      .catch((err) => {
        dismissToast(pendingId);
        pushToast(
          err instanceof Error
            ? `Failed to delete "${strategyTitle}": ${err.message}`
            : `Failed to delete "${strategyTitle}".`,
          "error",
          6000,
        );
        void load(true);
      });
  };

  const emptyLibrary =
    visibleLibrary?.categories.length === 0 &&
    visibleLibrary.strategies.length === 0;
  const currentCategory = strategy?.categoryId || category;
  const currentSide: SideTab = strategy?.tags.includes("defense")
    ? "defense"
    : strategy?.tags.includes("lineups")
      ? "lineups"
      : strategy?.tags.includes("attack")
        ? "attack"
        : side;
  const categoryStrategies = (
    visibleLibrary?.strategies.filter((item) => {
      if (item.categoryId !== currentCategory) return false;
      if (currentSide && !item.tags.includes(currentSide)) return false;
      return true;
    }) ?? []
  ).sort((a, b) => a.position - b.position);

  const visible = (
    query.trim() ? results : (visibleLibrary?.strategies ?? [])
  ).filter((item) => item.categoryId === category && item.tags.includes(side));

  const activeCategoryObj = visibleLibrary?.categories.find(
    (item) => item.id === category,
  );
  const activeCategoryName = activeCategoryObj?.name;
  const backHref = buildLibraryPath(activeCategoryObj, currentSide);

  return (
    <>
      <a
        className="skip"
        href="#main"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById("main")?.focus();
        }}
      >
        Skip to content
      </a>
      <div
        className={`app-shell ${location.strategyId ? "in-strategy" : "in-library"}`}
      >
        {menuOpen && (
          <div
            className="drawer-backdrop"
            onClick={() => setMenuOpen(false)}
            aria-hidden="true"
          />
        )}
        <Sidebar
          categories={visibleLibrary?.categories ?? []}
          selectedCategory={category}
          emptyLibrary={Boolean(emptyLibrary)}
          menuOpen={menuOpen}
          isAdmin={isAdmin}
          canToggleAdminView={isRealAdmin}
          previewAsUser={previewAsUser}
          syncStatus={syncStatus}
          onSelectCategory={(id) => {
            navigateLibrary(id, side);
          }}
          onGoHome={() => {
            navigateLibrary(category, side);
          }}
          onCloseMenu={() => setMenuOpen(false)}
          onToggleAdminView={handleToggleAdminView}
          onSignOut={async () => {
            try {
              await api("/session", { method: "DELETE" });
              clearMediaCache();
              setAuthenticated(false);
              setRole("viewer");
              setPreviewAsUser(false);
              setLibrary(null);
              setSyncStatus(null);
              setStrategy(null);
              setResults([]);
              setQuery("");
              setZoom(null);
              setMenuOpen(false);
            } catch {
              setLoadError(
                "Unable to sign out. Check your connection and try again.",
              );
            }
          }}
        />
        <div className="workspace">
          <header className="mobile-header">
            <div className="mobile-header-left">
              <button
                type="button"
                className="menu-toggle-btn"
                onClick={() => setMenuOpen(true)}
                aria-label="Open navigation menu"
                aria-expanded={menuOpen}
                aria-controls="sidebar-nav"
              >
                <MenuIcon />
              </button>
              <a
                className="wordmark"
                href={backHref}
                onClick={(event) => {
                  if (
                    !event.metaKey &&
                    !event.ctrlKey &&
                    !event.shiftKey &&
                    !event.altKey &&
                    event.button === 0
                  ) {
                    event.preventDefault();
                    navigateLibrary(category, currentSide);
                  }
                  setMenuOpen(false);
                }}
              >
                Stratdeck
              </a>
            </div>
            <div className="mobile-header-right">
              {location.strategyId ? (
                <a
                  href={backHref}
                  className="mobile-header-link"
                  aria-label="Back to playbook"
                  onClick={(event) => {
                    if (
                      !event.metaKey &&
                      !event.ctrlKey &&
                      !event.shiftKey &&
                      !event.altKey &&
                      event.button === 0
                    ) {
                      event.preventDefault();
                      navigateLibrary(currentCategory, currentSide);
                    }
                  }}
                >
                  <Arrow back />
                  <span>Playbook</span>
                </a>
              ) : (
                <span className="mobile-header-pill">
                  {activeCategoryName ? (
                    <CategoryLabel name={activeCategoryName} variant="pill" />
                  ) : (
                    "Playbook"
                  )}
                </span>
              )}
            </div>
          </header>
          <main id="main" tabIndex={-1}>
            {loadError && (
              <div className="error" role="alert">
                {loadError} <button onClick={() => void load()}>Retry</button>
              </div>
            )}
            {!library && !loadError && <p role="status">Loading strategies…</p>}
            {emptyLibrary ? (
              <>
                <div className="library-heading">
                  <h1>Strategies</h1>
                </div>
                <Notice>Nothing here right now.</Notice>
              </>
            ) : location.strategyId ? (
              <Walkthrough
                library={visibleLibrary}
                strategy={strategy}
                strategyId={location.strategyId}
                stepParam={location.step}
                categoryStrategies={categoryStrategies}
                strategyBusy={strategyBusy}
                strategyError={strategyError}
                unavailable={unavailable}
                updated={updated}
                backSide={currentSide}
                isAdmin={isAdmin}
                onBack={() => navigateLibrary(currentCategory, currentSide)}
                onNavigate={(stratId, step) => navigateStrategy(stratId, step)}
                onChangeStep={changeStep}
                onSaveNotes={handleSaveNotes}
                onDeleteStrategy={handleDeleteStrategy}
                onRefresh={async () => {
                  if (!strategy) return;
                  try {
                    const next = await api<Strategy>(
                      `/strategies/${strategy.id}`,
                    );
                    setStrategy(next);
                    setUpdated(false);
                    setUnavailable(!next.available);
                    const nextStep = notesSelected
                      ? "notes"
                      : String(Math.min(index + 1, Math.max(1, next.steps.length)));
                    navigateStrategy(
                      next.id,
                      next.steps.length ? nextStep : "notes",
                      true,
                    );
                  } catch {
                    setUnavailable(true);
                  }
                }}
                onZoom={(url, label) => setZoom({ url, label })}
              />
            ) : (
              <LibraryView
                library={visibleLibrary}
                category={category}
                query={query}
                side={side}
                visible={visible}
                searchBusy={searchBusy}
                searchError={searchError}
                lineupStrategies={lineupStrategies}
                lineupsBusy={lineupsBusy}
                isAdmin={isAdmin}
                onQueryChange={setQuery}
                onSideChange={(nextSide) => navigateLibrary(category, nextSide)}
                onOpenStrategy={(stratId, step) =>
                  navigateStrategy(stratId, step)
                }
                onZoom={(url, label) => setZoom({ url, label })}
                onToggleVisibility={handleToggleVisibility}
                onDeleteCategory={handleDeleteCategory}
              />
            )}
          </main>
        </div>
      </div>
      <ZoomDialog image={zoom} onClose={() => setZoom(null)} />
      {toasts.length > 0 && (
        <div className="toast-stack" role="status" aria-live="polite">
          {toasts.map((toast) => (
            <div key={toast.id} className={`toast toast-${toast.tone}`}>
              {toast.message}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

createRoot(document.getElementById("app")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
