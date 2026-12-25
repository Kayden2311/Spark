"use client";

import { useId, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { useDialog } from "../../_ui/dialog";

/**
 * Modal dialog labelled by its title (keyboard and focus: useDialog). The backdrop closes it too, unless `busy`.
 * The "drawer" variant slides in from the right on wide screens and fills the screen on phones; "wide" is a
 * dialog with room for multi-step forms.
 */
export function Modal({ title, description, onClose, busy = false, tone = "default", variant = "dialog", children }: {
  title: string;
  description?: ReactNode;
  onClose(): void;
  busy?: boolean;
  tone?: "default" | "danger";
  variant?: "dialog" | "drawer" | "wide";
  children: ReactNode;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const dialog = useDialog({ onClose, busy });

  return createPortal(
    <div className="wsModalLayer" data-variant={variant} onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <div
        {...dialog}
        aria-describedby={description ? descriptionId : undefined}
        aria-labelledby={titleId}
        className="wsModal"
        data-tone={tone}
        data-variant={variant}
      >
        <header className="wsModalHeader">
          <h2 id={titleId}>{title}</h2>
          <button aria-label="Close" className="wsModalClose" disabled={busy} onClick={onClose} type="button">
            <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </header>
        {description && <div className="wsModalText" id={descriptionId}>{description}</div>}
        {children}
      </div>
    </div>,
    document.body,
  );
}
