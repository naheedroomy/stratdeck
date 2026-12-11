import { useEffect, useRef, useState } from "react";
import type React from "react";

export function ZoomDialog({
  image,
  onClose,
}: {
  image: { url: string; label: string } | null;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [scaled, setScaled] = useState(false);
  const touchYStart = useRef<number | null>(null);

  useEffect(() => {
    if (image && dialog.current && !dialog.current.open) {
      setScaled(false);
      try {
        dialog.current.showModal();
      } catch {
        // Fallback if dialog.showModal is not available
      }
    }
  }, [image]);

  if (!image) return null;

  const handleTouchStart = (e: React.TouchEvent) => {
    const touch = e.touches[0];
    if (touch) touchYStart.current = touch.clientY;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchYStart.current === null) return;
    const touch = e.changedTouches[0];
    if (!touch) return;
    const deltaY = touch.clientY - touchYStart.current;
    touchYStart.current = null;
    if (deltaY > 60) {
      onClose();
    }
  };

  return (
    <dialog
      ref={dialog}
      className={`zoom ${scaled ? "scaled" : ""}`}
      onCancel={onClose}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      aria-label={image.label}
    >
      <div className="zoom-handle" aria-hidden="true" />
      <div className="zoom-bar">
        <span>{image.label}</span>
        <div className="zoom-actions">
          <button
            type="button"
            className="zoom-scale-btn"
            onClick={() => setScaled((prev) => !prev)}
            aria-label={scaled ? "Fit to screen" : "Zoom image"}
          >
            {scaled ? "Fit" : "Zoom"}
          </button>
          <button type="button" onClick={onClose}>
            Close image <kbd>Esc</kbd>
          </button>
        </div>
      </div>
      <div className="zoom-body" onClick={() => setScaled((prev) => !prev)}>
        <img src={image.url} alt={image.label} />
      </div>
    </dialog>
  );
}
