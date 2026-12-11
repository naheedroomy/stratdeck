import { useEffect, useRef, useState } from "react";
import type React from "react";
import type { Strategy, StrategySummary } from "../../../src/core/types.js";
import type { Library } from "../api.js";
import { Markdown } from "../Markdown.js";
import { CategoryLabel } from "./CategoryLabel.js";
import {
  Arrow,
  ChevronDown,
  ExpandIcon,
  ExternalLinkIcon,
} from "./Icons.js";
import { Notice } from "./Notice.js";

function stepLabel(index: number) {
  return `Step ${index + 1}`;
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
  const [failed, setFailed] = useState(false);
  const url = `/api/media/${file.slice("images/".length)}`;
  return failed ? (
    <Notice>
      Image unavailable.{" "}
      <button onClick={() => setFailed(false)}>Retry image</button> or check the
      original message in Discord.
    </Notice>
  ) : (
    <button
      className="image-button"
      aria-label={`Enlarge ${label}`}
      onClick={() => onZoom(url, label)}
    >
      <img src={url} alt={label} onError={() => setFailed(true)} />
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
  onNavigate,
  onChangeStep,
  onRefresh,
  onZoom,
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
  onNavigate: (strategy?: string, step?: string) => void;
  onChangeStep: (offset: number) => void;
  onRefresh: () => void;
  onZoom: (url: string, label: string) => void;
}) {
  const activeStepRef = useRef<HTMLAnchorElement>(null);
  const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(
    null,
  );

  useEffect(() => {
    if (activeStepRef.current) {
      activeStepRef.current.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
        inline: "center",
      });
    }
  }, [stepParam]);

  const index = strategy
    ? Math.max(
        0,
        strategy.steps.findIndex((item) => item.id === stepParam),
      )
    : 0;
  const notesSelected = stepParam === "notes" || !strategy?.steps.length;
  const step = notesSelected ? undefined : strategy?.steps[index];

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

  function sourceLink(messageId?: string) {
    const url =
      library?.guildId && strategy
        ? `https://discord.com/channels/${library.guildId}/${strategy.id}${messageId ? `/${messageId}` : ""}`
        : undefined;
    return url ? (
      <a
        className="source"
        href={url}
        target="_blank"
        rel="noopener noreferrer"
      >
        <span className="source-label-full">
          Open {messageId ? "message" : "channel"} in Discord
        </span>
        <span className="source-label-short">
          {messageId ? "Message" : "Discord"}
        </span>
        <ExternalLinkIcon />
      </a>
    ) : null;
  }

  const categoryName = strategy
    ? library?.categories.find((item) => item.id === strategy.categoryId)?.name
    : undefined;

  return (
    <>
      <div className="strategy-top-nav">
        <div className="strategy-nav-left">
          <a href="#/" className="back" aria-label="Back to playbook">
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
        {sourceLink()}
      </div>
      {strategyBusy && <p role="status">Loading walkthrough…</p>}
      {strategyError && (
        <Notice>
          {strategyError} <a href="#/">Return to library</a>
        </Notice>
      )}
      {unavailable && (
        <Notice>
          This strategy is no longer available.{" "}
          <a href="#/">Return to library</a>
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
            <Notice>Syncing recent Discord edits for this channel…</Notice>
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
              <h2>Notes</h2>
              {strategy.overview.length ? (
                strategy.overview.map((note) => (
                  <div className="note" key={note.messageId}>
                    <Markdown text={note.markdown} />
                    {sourceLink(note.messageId)}
                  </div>
                ))
              ) : (
                <p className="muted">
                  No opening notes in this channel. Start with the walkthrough
                  below.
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
                      ? "Channel notes overview"
                      : `Step ${index + 1} of ${strategy.steps.length}`}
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
                  href={`#/strategy/${strategy.id}/step/notes`}
                  aria-current={notesSelected ? "step" : undefined}
                >
                  <span>Notes</span>
                </a>
                {strategy.steps.map((item, i) => (
                  <a
                    key={item.id}
                    ref={item.id === step?.id ? activeStepRef : undefined}
                    aria-current={item.id === step?.id ? "step" : undefined}
                    href={`#/strategy/${strategy.id}/step/${item.id}`}
                  >
                    <span className="step-number" aria-hidden="true">
                      {i + 1}
                    </span>
                    <span>{stepLabel(i)}</span>
                  </a>
                ))}
              </nav>
              <div
                className="walkthrough-interactive"
                onTouchStart={onWalkthroughTouchStart}
                onTouchEnd={onWalkthroughTouchEnd}
              >
                {notesSelected && (
                  <section className="overview">
                    <h2>Notes</h2>
                    {strategy.overview.length ? (
                      strategy.overview.map((note) => (
                        <div className="note" key={note.messageId}>
                          <Markdown text={note.markdown} />
                          {sourceLink(note.messageId)}
                        </div>
                      ))
                    ) : (
                      <p className="muted">
                        No opening notes in this channel. Select Step 1 to start
                        the walkthrough.
                      </p>
                    )}
                  </section>
                )}
                {step && (
                  <div className="step-content" key={step.id}>
                    <div className="images">
                      {step.images.map((image, i) => (
                        <StepImage
                          key={image.attachmentId}
                          file={image.file}
                          label={`${stepLabel(index)}, image ${i + 1}`}
                          onZoom={onZoom}
                        />
                      ))}
                    </div>
                    <div className="step-notes">
                      <h3>{stepLabel(index)} notes</h3>
                      {step.notes.length ? (
                        step.notes.map((note) => (
                          <div className="note" key={note.messageId}>
                            <Markdown text={note.markdown} />
                            {sourceLink(note.messageId)}
                          </div>
                        ))
                      ) : (
                        <p className="muted">
                          No accompanying notes for this step.
                        </p>
                      )}
                      {sourceLink(step.id)}
                    </div>
                  </div>
                )}
              </div>
              <div className="step-controls">
                <button
                  disabled={notesSelected}
                  onClick={() => onChangeStep(-1)}
                >
                  {!notesSelected && index === 0 ? "Notes" : "Previous step"}
                </button>
                <span className="muted">
                  Use left / right arrow keys or swipe
                </span>
                <button
                  className="primary"
                  disabled={!notesSelected && index >= strategy.steps.length - 1}
                  onClick={() => onChangeStep(1)}
                >
                  {notesSelected ? "Step 1" : "Next step"}
                </button>
              </div>
              <div
                className="mobile-step-dock"
                role="navigation"
                aria-label="Step navigation"
              >
                <button
                  type="button"
                  className="dock-btn"
                  disabled={notesSelected}
                  onClick={() => onChangeStep(-1)}
                  aria-label={
                    !notesSelected && index === 0
                      ? "Go to notes"
                      : "Previous step"
                  }
                >
                  <Arrow back />
                  <span>{!notesSelected && index === 0 ? "Notes" : "Prev"}</span>
                </button>
                <div className="dock-indicator">
                  <span className="dock-step-name">
                    {notesSelected ? "Notes" : `Step ${index + 1}`}
                  </span>
                  {strategy.steps.length > 0 && (
                    <span className="dock-step-count">
                      {notesSelected
                        ? `${strategy.steps.length} steps`
                        : `${index + 1} / ${strategy.steps.length}`}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  className="dock-btn primary"
                  disabled={!notesSelected && index >= strategy.steps.length - 1}
                  onClick={() => onChangeStep(1)}
                  aria-label={notesSelected ? "Start step 1" : "Next step"}
                >
                  <span>{notesSelected ? "Step 1" : "Next"}</span>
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
