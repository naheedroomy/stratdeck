import { useEffect, useRef, useState } from "react";
import type React from "react";
import type { Strategy, StrategySummary } from "../../../src/core/types.js";
import type { Library } from "../api.js";
import { Markdown } from "../Markdown.js";
import { getCachedMediaUrl, preloadMediaUrl } from "../mediaCache.js";
import {
  buildLibraryPath,
  buildStrategyPath,
  resolveStepSelection,
  type SideTab,
} from "../router.js";
import { CategoryLabel } from "./CategoryLabel.js";
import { ConfirmDialog } from "./ConfirmDialog.js";
import { CopyLinkButton } from "./CopyLinkButton.js";
import {
  Arrow,
  ChevronDown,
  ExpandIcon,
  PencilIcon,
  TrashIcon,
} from "./Icons.js";
import { Notice } from "./Notice.js";

function InlineNoteEditor({
  initialValue,
  placeholder,
  onSave,
  onCancel,
}: {
  initialValue: string;
  placeholder: string;
  onSave: (markdown: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initialValue);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  return (
    <form
      className="note-editor"
      onSubmit={async (event) => {
        event.preventDefault();
        setSaving(true);
        setError("");
        try {
          await onSave(value);
        } catch (err) {
          setError(
            err instanceof Error ? err.message : "Unable to save notes.",
          );
          setSaving(false);
        }
      }}
    >
      <textarea
        className="note-textarea"
        rows={6}
        value={value}
        placeholder={placeholder}
        onChange={(event) => setValue(event.target.value)}
        autoFocus
      />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="note-editor-actions">
        <button type="button" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
        <button type="submit" className="primary" disabled={saving}>
          {saving ? "Saving…" : "Save notes"}
        </button>
      </div>
    </form>
  );
}

function itemLabel(index: number) {
  return String(index + 1);
}

function StepImage({
  file,
  label,
  onZoom,
}: {
  file: string;
  label: string;
  onZoom: (url: string, label: string) => void;
}) {
  const apiUrl = `/api/media/${file.slice("images/".length)}`;
  const [src, setSrc] = useState(() => getCachedMediaUrl(apiUrl) ?? apiUrl);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const cached = getCachedMediaUrl(apiUrl);
    if (cached) {
      setSrc(cached);
      setFailed(false);
      return;
    }
    setSrc(apiUrl);
    setFailed(false);
    let active = true;
    void preloadMediaUrl(apiUrl).then((objectUrl) => {
      if (active && objectUrl) setSrc(objectUrl);
    });
    return () => {
      active = false;
    };
  }, [apiUrl]);

  return failed ? (
    <Notice>
      Image unavailable.{" "}
      <button onClick={() => setFailed(false)}>Retry image</button>
    </Notice>
  ) : (
    <button
      className="image-button"
      aria-label={`Enlarge ${label}`}
      onClick={() => onZoom(src, label)}
    >
      <img src={src} alt={label} onError={() => setFailed(true)} />
      <span className="image-zoom-badge">
        <ExpandIcon />
        <span>Enlarge</span>
      </span>
    </button>
  );
}

export function Walkthrough({
  library,
  strategy,
  strategyId,
  stepParam,
  categoryStrategies,
  strategyBusy,
  strategyError,
  unavailable,
  updated,
  backSide,
  isAdmin,
  onBack,
  onNavigate,
  onChangeStep,
  onRefresh,
  onZoom,
  onSaveNotes,
  onDeleteStrategy,
}: {
  library: Library | null;
  strategy: Strategy | null;
  strategyId: string;
  stepParam: string;
  categoryStrategies: StrategySummary[];
  strategyBusy: boolean;
  strategyError: string;
  unavailable: boolean;
  updated: boolean;
  backSide: SideTab;
  isAdmin: boolean;
  onBack: () => void;
  onNavigate: (strategy?: string, step?: string) => void;
  onChangeStep: (offset: number) => void;
  onRefresh: () => void;
  onZoom: (url: string, label: string) => void;
  onSaveNotes?: (
    strategyId: string,
    patch: { overview?: string; stepId?: string; stepMarkdown?: string },
  ) => Promise<string | null>;
  onDeleteStrategy?: (strategyId: string) => Promise<string | null>;
}) {
  const activeStepRef = useRef<HTMLAnchorElement>(null);
  const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(
    null,
  );
  const [editingTarget, setEditingTarget] = useState<string | null>(null);
  const [noteNotice, setNoteNotice] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);

  useEffect(() => {
    setEditingTarget(null);
    setNoteNotice(null);
  }, [strategyId, stepParam]);

  useEffect(() => {
    if (activeStepRef.current) {
      activeStepRef.current.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
        inline: "center",
      });
    }
  }, [stepParam]);

  const { notesSelected, index } = resolveStepSelection(strategy, stepParam);
  const step = notesSelected ? undefined : strategy?.steps[index];

  useEffect(() => {
    if (!strategy) return;
    const orderedSteps = [
      ...strategy.steps.slice(index),
      ...strategy.steps.slice(0, index),
    ];
    for (const s of orderedSteps) {
      for (const img of s.images) {
        void preloadMediaUrl(`/api/media/${img.file.slice("images/".length)}`);
      }
    }
  }, [strategy, index]);

  const onWalkthroughTouchStart = (e: React.TouchEvent) => {
    if (
      (e.target as HTMLElement).closest(
        ".step-notes, .mobile-step-dock, select, input, textarea",
      )
    ) {
      return;
    }
    if (e.touches.length === 1 && e.touches[0]) {
      const touch = e.touches[0];
      touchStartRef.current = {
        x: touch.clientX,
        y: touch.clientY,
        time: Date.now(),
      };
    }
  };

  const onWalkthroughTouchEnd = (e: React.TouchEvent) => {
    if (!touchStartRef.current) return;
    const touch = e.changedTouches[0];
    if (!touch) return;
    const dx = touch.clientX - touchStartRef.current.x;
    const dy = touch.clientY - touchStartRef.current.y;
    const dt = Date.now() - touchStartRef.current.time;
    touchStartRef.current = null;

    if (dt < 500 && Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 2.0) {
      if (dx < 0) {
        onChangeStep(1);
      } else {
        onChangeStep(-1);
      }
    }
  };

  const activeCategory = strategy
    ? library?.categories.find((item) => item.id === strategy.categoryId)
    : undefined;
  const categoryName = activeCategory?.name;
  const backHref = buildLibraryPath(activeCategory, backSide);

  const spaClick =
    (handler: () => void) => (event: React.MouseEvent<HTMLAnchorElement>) => {
      if (
        !event.metaKey &&
        !event.ctrlKey &&
        !event.shiftKey &&
        !event.altKey &&
        event.button === 0
      ) {
        event.preventDefault();
        handler();
      }
    };

  return (
    <>
      <div className="strategy-top-nav">
        <div className="strategy-nav-left">
          <a
            href={backHref}
            className="back"
            aria-label="Back to playbook"
            onClick={spaClick(onBack)}
          >
            <Arrow back />
            <span>Playbook</span>
          </a>
          {categoryStrategies.length > 1 && (
            <div className="strategy-switcher">
              <label htmlFor="strategy-select" className="visually-hidden">
                Switch strategy in this category
              </label>
              <div className="switcher-wrapper">
                <select
                  id="strategy-select"
                  className="strategy-select"
                  value={strategy?.id ?? strategyId}
                  onChange={(e) => {
                    if (e.target.value && e.target.value !== strategy?.id) {
                      onNavigate(e.target.value);
                    }
                  }}
                  aria-label="Switch strategy in this category"
                >
                  {categoryStrategies.map((item) => {
                    const sideTag = item.tags.includes("attack")
                      ? "Attack"
                      : item.tags.includes("defense")
                        ? "Defense"
                        : "";
                    const prefix = sideTag ? `[${sideTag}] ` : "";
                    const cleanTitle = item.title.replace(
                      /^(attack|defense)\s*[-_.:·/]?\s*/i,
                      "",
                    );
                    const titleToDisplay =
                      cleanTitle.length > 0 ? cleanTitle : item.title;
                    return (
                      <option key={item.id} value={item.id}>
                        {prefix}
                        {titleToDisplay}
                      </option>
                    );
                  })}
                </select>
                <ChevronDown />
              </div>
            </div>
          )}
        </div>
        {strategy && !unavailable && (
          <div className="strategy-nav-actions">
            <CopyLinkButton />
            {isAdmin && onDeleteStrategy && (
              <button
                type="button"
                className="danger-btn"
                onClick={() => setConfirmDeleteOpen(true)}
                title="Delete strategy on Stratdeck and Discord"
              >
                <TrashIcon />
                <span>Delete</span>
              </button>
            )}
          </div>
        )}
      </div>
      {strategy && !unavailable && onDeleteStrategy && (
        <ConfirmDialog
          open={confirmDeleteOpen}
          title={`Delete "${strategy.title}"?`}
          description={`This will permanently delete #${strategy.sourceName} on Discord and remove this strategy from Stratdeck.`}
          confirmLabel="Delete strategy"
          busy={deleteBusy}
          onCancel={() => setConfirmDeleteOpen(false)}
          onConfirm={async () => {
            setDeleteBusy(true);
            try {
              const warning = await onDeleteStrategy(strategy.id);
              setConfirmDeleteOpen(false);
              if (warning) setNoteNotice(warning);
            } finally {
              setDeleteBusy(false);
            }
          }}
        />
      )}
      {strategyBusy && <p role="status">Loading walkthrough…</p>}
      {strategyError && (
        <Notice>
          {strategyError}{" "}
          <a href={backHref} onClick={spaClick(onBack)}>
            Return to library
          </a>
        </Notice>
      )}
      {unavailable && (
        <Notice>
          This strategy is no longer available.{" "}
          <a href={backHref} onClick={spaClick(onBack)}>
            Return to library
          </a>
        </Notice>
      )}
      {strategy && !unavailable && (
        <article>
          <div className="strategy-heading">
            <div className="breadcrumb">
              {categoryName ? (
                <CategoryLabel name={categoryName} variant="breadcrumb" />
              ) : null}
            </div>
            <h1>{strategy.title}</h1>
          </div>
          {strategy.syncStatus === "stale" && !updated && (
            <Notice>Syncing recent updates…</Notice>
          )}
          {updated && (
            <Notice>
              <button onClick={onRefresh}>Update available — refresh</button>
            </Notice>
          )}
          {strategy.warnings.length > 0 && (
            <details className="warnings" open>
              <summary>
                Source & media notices ({strategy.warnings.length})
              </summary>
              <ul>
                {strategy.warnings.map((warning, i) => (
                  <li key={i}>{warning}</li>
                ))}
              </ul>
            </details>
          )}
          {!strategy.steps.length && (
            <section className="overview">
              <div className="notes-header">
                <h2>Notes</h2>
                {isAdmin && onSaveNotes && editingTarget !== "overview" && (
                  <button
                    type="button"
                    className="edit-notes-btn"
                    onClick={() => setEditingTarget("overview")}
                  >
                    <PencilIcon />
                    <span>Edit notes</span>
                  </button>
                )}
              </div>
              {noteNotice && <Notice>{noteNotice}</Notice>}
              {editingTarget === "overview" && onSaveNotes ? (
                <InlineNoteEditor
                  initialValue={strategy.overview
                    .map((n) => n.markdown)
                    .join("\n\n")}
                  placeholder="Write opening notes in Markdown…"
                  onCancel={() => setEditingTarget(null)}
                  onSave={async (markdown) => {
                    const warn = await onSaveNotes(strategy.id, {
                      overview: markdown,
                    });
                    setEditingTarget(null);
                    setNoteNotice(warn);
                  }}
                />
              ) : strategy.overview.length ? (
                strategy.overview.map((note) => (
                  <div className="note" key={note.messageId}>
                    <Markdown text={note.markdown} />
                  </div>
                ))
              ) : (
                <p className="muted">
                  No opening notes for this strategy.
                </p>
              )}
            </section>
          )}
          {strategy.steps.length ? (
            <section className="walkthrough">
              <div className="walkthrough-head">
                <div className="walkthrough-title-wrap">
                  <h2>Walkthrough</h2>
                  <span className="walkthrough-hint">
                    {notesSelected
                      ? "Notes"
                      : `${index + 1} of ${strategy.steps.length}`}
                  </span>
                </div>
                <span className="walkthrough-counter">
                  {notesSelected
                    ? "Notes"
                    : `${index + 1} / ${strategy.steps.length}`}
                </span>
              </div>
              <nav className="steps" aria-label="Walkthrough sections">
                <a
                  ref={notesSelected ? activeStepRef : undefined}
                  href={buildStrategyPath(
                    activeCategory,
                    strategy,
                    "notes",
                    backSide,
                  )}
                  aria-current={notesSelected ? "step" : undefined}
                  onClick={spaClick(() => onNavigate(strategy.id, "notes"))}
                >
                  <span>Notes</span>
                </a>
                {strategy.steps.map((item, i) => {
                  const num = itemLabel(i);
                  return (
                    <a
                      key={item.id}
                      ref={item.id === step?.id ? activeStepRef : undefined}
                      aria-current={item.id === step?.id ? "step" : undefined}
                      href={buildStrategyPath(
                        activeCategory,
                        strategy,
                        num,
                        backSide,
                      )}
                      className="step-num-tab"
                      onClick={spaClick(() => onNavigate(strategy.id, num))}
                    >
                      <span>{num}</span>
                    </a>
                  );
                })}
              </nav>
              <div
                className="walkthrough-interactive"
                onTouchStart={onWalkthroughTouchStart}
                onTouchEnd={onWalkthroughTouchEnd}
              >
                {notesSelected && (
                  <section className="overview">
                    <div className="notes-header">
                      <h2>Notes</h2>
                      {isAdmin &&
                        onSaveNotes &&
                        editingTarget !== "overview" && (
                          <button
                            type="button"
                            className="edit-notes-btn"
                            onClick={() => setEditingTarget("overview")}
                          >
                            <PencilIcon />
                            <span>Edit notes</span>
                          </button>
                        )}
                    </div>
                    {noteNotice && <Notice>{noteNotice}</Notice>}
                    {editingTarget === "overview" && onSaveNotes ? (
                      <InlineNoteEditor
                        initialValue={strategy.overview
                          .map((n) => n.markdown)
                          .join("\n\n")}
                        placeholder="Write opening notes in Markdown…"
                        onCancel={() => setEditingTarget(null)}
                        onSave={async (markdown) => {
                          const warn = await onSaveNotes(strategy.id, {
                            overview: markdown,
                          });
                          setEditingTarget(null);
                          setNoteNotice(warn);
                        }}
                      />
                    ) : strategy.overview.length ? (
                      strategy.overview.map((note) => (
                        <div className="note" key={note.messageId}>
                          <Markdown text={note.markdown} />
                        </div>
                      ))
                    ) : (
                      <p className="muted">
                        No opening notes for this strategy. Select 1 to start.
                      </p>
                    )}
                  </section>
                )}
                {step && (
                  <div
                    className={`step-content ${
                      step.images.length === 0
                        ? "step-content-text-only"
                        : step.notes.length === 0 && !isAdmin
                          ? "step-content-images-only"
                          : ""
                    }`}
                    key={step.id}
                  >
                    {step.images.length > 0 && (
                      <div className="images">
                        {step.images.map((image, i) => (
                          <StepImage
                            key={image.attachmentId}
                            file={image.file}
                            label={`#${itemLabel(index)}, image ${i + 1}`}
                            onZoom={onZoom}
                          />
                        ))}
                      </div>
                    )}
                    {(step.notes.length > 0 || isAdmin) && (
                      <div className="step-notes">
                        <div className="notes-header">
                          <h3>Notes</h3>
                          {isAdmin &&
                            onSaveNotes &&
                            editingTarget !== step.id && (
                              <button
                                type="button"
                                className="edit-notes-btn"
                                onClick={() => setEditingTarget(step.id)}
                              >
                                <PencilIcon />
                                <span>
                                  {step.notes.length > 0
                                    ? "Edit notes"
                                    : "Add notes"}
                                </span>
                              </button>
                            )}
                        </div>
                        {noteNotice && <Notice>{noteNotice}</Notice>}
                        {editingTarget === step.id && onSaveNotes ? (
                          <InlineNoteEditor
                            initialValue={step.notes
                              .map((n) => n.markdown)
                              .join("\n\n")}
                            placeholder="Write step notes in Markdown…"
                            onCancel={() => setEditingTarget(null)}
                            onSave={async (markdown) => {
                              const warn = await onSaveNotes(strategy.id, {
                                stepId: step.id,
                                stepMarkdown: markdown,
                              });
                              setEditingTarget(null);
                              setNoteNotice(warn);
                            }}
                          />
                        ) : step.notes.length > 0 ? (
                          step.notes.map((note) => (
                            <div className="note" key={note.messageId}>
                              <Markdown text={note.markdown} />
                            </div>
                          ))
                        ) : (
                          <p className="muted">No notes for this step yet.</p>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
              <div className="step-controls">
                <button
                  disabled={notesSelected}
                  onClick={() => onChangeStep(-1)}
                >
                  {!notesSelected && index === 0 ? "Notes" : "Previous"}
                </button>
                <span className="muted">
                  Use left / right arrow keys or swipe
                </span>
                <button
                  className="primary"
                  disabled={!notesSelected && index >= strategy.steps.length - 1}
                  onClick={() => onChangeStep(1)}
                >
                  {notesSelected ? "1" : "Next"}
                </button>
              </div>
              <div
                className="mobile-step-dock"
                role="navigation"
                aria-label="Walkthrough navigation"
              >
                <button
                  type="button"
                  className="dock-btn"
                  disabled={notesSelected}
                  onClick={() => onChangeStep(-1)}
                  aria-label={
                    !notesSelected && index === 0 ? "Go to notes" : "Previous"
                  }
                >
                  <Arrow back />
                  <span>{!notesSelected && index === 0 ? "Notes" : "Prev"}</span>
                </button>
                <div className="dock-indicator">
                  <span className="dock-step-name">
                    {notesSelected ? "Notes" : itemLabel(index)}
                  </span>
                  {strategy.steps.length > 0 && (
                    <span className="dock-step-count">
                      {notesSelected
                        ? `${strategy.steps.length} ${strategy.steps.length === 1 ? "part" : "parts"}`
                        : `${index + 1} / ${strategy.steps.length}`}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  className="dock-btn primary"
                  disabled={!notesSelected && index >= strategy.steps.length - 1}
                  onClick={() => onChangeStep(1)}
                  aria-label={notesSelected ? "Start 1" : "Next"}
                >
                  <span>{notesSelected ? "1" : "Next"}</span>
                  <Arrow />
                </button>
              </div>
            </section>
          ) : null}
        </article>
      )}
    </>
  );
}
