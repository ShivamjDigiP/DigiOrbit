"use client";

import { useEffect, useRef } from "react";
import { Button } from "./Button";

// Replaces window.confirm. A native modal <dialog>: focus is trapped, Esc cancels, focus starts on Cancel.
export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  tone = "danger",
  busy,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  tone?: "danger" | "primary";
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      cancel.current?.focus();
    } else if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      aria-labelledby="confirm-title"
      className="m-auto w-[min(440px,calc(100vw-2rem))] rounded-sheet border border-line-strong bg-surface-3 p-6 text-fg shadow-modal backdrop:bg-[var(--scrim)]"
    >
      <h2 id="confirm-title" className="text-lead font-medium">{title}</h2>
      <p className="mt-2 text-body text-fg-muted">{body}</p>
      <div className="mt-6 flex justify-end gap-2">
        <button ref={cancel} type="button" onClick={onCancel} className="ui-focus h-10 rounded-full border border-line-control bg-surface-2 px-4 text-body font-medium text-fg">
          Cancel
        </button>
        <Button variant={tone} onClick={onConfirm} loading={busy}>
          {confirmLabel}
        </Button>
      </div>
    </dialog>
  );
}
