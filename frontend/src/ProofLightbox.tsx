import { useEffect, useRef } from "react";

export type ProofShot = {
  src: string;
  name?: string;
  href?: string;
};

export function ProofLightbox({
  open,
  title,
  subtitle,
  shots,
  index,
  onIndex,
  onClose,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  shots: readonly ProofShot[];
  index: number;
  onIndex?: (next: number) => void;
  onClose: () => void;
}) {
  const openerRef = useRef<HTMLElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const active = open && index >= 0 && index < shots.length;

  useEffect(() => {
    if (!active) return;
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusTimer = window.requestAnimationFrame(() => closeBtnRef.current?.focus());
    return () => {
      window.cancelAnimationFrame(focusTimer);
      const opener = openerRef.current;
      if (opener && opener.isConnected) {
        window.requestAnimationFrame(() => opener.focus());
      }
    };
  }, [active]);

  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      } else if (shots.length > 1 && onIndex && event.key === "ArrowLeft") {
        event.preventDefault();
        onIndex((index + shots.length - 1) % shots.length);
      } else if (shots.length > 1 && onIndex && event.key === "ArrowRight") {
        event.preventDefault();
        onIndex((index + 1) % shots.length);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
    };
  }, [active, index, onClose, onIndex, shots.length]);

  if (!active) return null;
  const current = shots[index];

  return (
    <div className="ship-proof-view cs-proof-lightbox" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" className="ship-proof-backdrop" aria-label="关闭预览" onClick={onClose} />
      <header className="cs-lightbox-head">
        <div className="cs-lightbox-title">
          <strong>{title}</strong>
          {(subtitle || current.name) && <small>{subtitle || current.name}</small>}
        </div>
        <div className="cs-lightbox-head-actions">
          {current.href && (
            <a className="cs-lightbox-link" href={current.href} target="_blank" rel="noreferrer">
              新窗口打开
            </a>
          )}
          <button ref={closeBtnRef} type="button" className="secondary cs-lightbox-close" onClick={onClose}>
            关闭
          </button>
        </div>
      </header>
      <div className="ship-proof-stage cs-lightbox-stage">
        <img src={current.src} alt={current.name || title} />
      </div>
      <footer className="ship-proof-nav cs-lightbox-foot">
        {shots.length > 1 && onIndex && (
          <button
            type="button"
            className="secondary cs-lightbox-nav-btn"
            onClick={() => onIndex((index + shots.length - 1) % shots.length)}
          >
            上一张
          </button>
        )}
        <span className="cs-lightbox-counter">
          {index + 1} / {shots.length}
        </span>
        {shots.length > 1 && onIndex && (
          <button
            type="button"
            className="secondary cs-lightbox-nav-btn"
            onClick={() => onIndex((index + 1) % shots.length)}
          >
            下一张
          </button>
        )}
      </footer>
    </div>
  );
}
