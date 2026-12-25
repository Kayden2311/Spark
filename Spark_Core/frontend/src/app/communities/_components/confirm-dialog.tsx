"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useDialog } from "../../_ui/dialog";
import { contentErrorMessage } from "../_lib/content-api";

interface ConfirmDialogProps {
  /** The question, for example "Delete this post? This can't be undone." */
  message: string;
  confirmLabel: string;
  /** Resolves when the action succeeded; a rejection keeps the dialog open and shows the error. */
  onConfirm: () => Promise<void>;
  onClose: () => void;
  /** Where focus goes on close when the opener no longer exists (for example the deleted card is gone). */
  fallbackFocus?: () => HTMLElement | null;
}

/** A small modal confirmation. Escape and Cancel close it; focus starts on Cancel and returns to the opener. */
export function ConfirmDialog({ message, confirmLabel, onConfirm, onClose, fallbackFocus }: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const messageId = useId();

  const dialog = useDialog({ onClose, busy, initialFocus: cancel, fallbackFocus });

  // Disabling the buttons while sending drops focus; after a failure put it back on Cancel.
  useEffect(() => {
    if (error) cancel.current?.focus();
  }, [error]);

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
    } catch (failure) {
      setError(contentErrorMessage(failure));
      setBusy(false);
    }
  };

  return (
    <div className="circleDialogBackdrop">
      <div {...dialog} aria-describedby={messageId} className="circleDialog" aria-label={confirmLabel}>
        <p className="circleDialogMessage" id={messageId}>
          {message}
        </p>
        {error && (
          <p className="circleNotice circleNoticeError" role="alert">
            {error}
          </p>
        )}
        <div className="circleDialogActions">
          <button className="circleGhostBtn" disabled={busy} onClick={onClose} ref={cancel} type="button">
            Cancel
          </button>
          <button className="circleCtaBtn circleDangerBtn" disabled={busy} onClick={() => void confirm()} type="button">
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
