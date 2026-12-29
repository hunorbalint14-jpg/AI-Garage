"use client";

import { useId, useLayoutEffect, useRef } from "react";

// A form in a pop-up on a staff page. Render it while it should be open. The browser's own
// modal dialog keeps the keyboard inside and closes on Escape; a click outside doesn't
// close it, so a slip can't lose what was typed.
export function FormDialog({
  title,
  onClose,
  className = "max-w-lg",
  children,
}: {
  title: string;
  onClose: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  // Closing before it leaves the page puts focus back where it was. Opened from a menu,
  // that place is gone, so it goes to the menu's button.
  useLayoutEffect(() => {
    const dialog = ref.current;
    const menuButton = document.activeElement?.closest("[role=menu]")?.getAttribute("aria-labelledby");
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (menuButton) document.getElementById(menuButton)?.focus();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className={`m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto overscroll-contain rounded-2xl border border-ws-border bg-ws-card p-5 text-ws-text shadow-[0_24px_64px_rgba(0,0,0,.65)] backdrop:bg-black/60 ${className}`}
    >
      <h2 id={titleId} className="mb-4 text-lg font-semibold">
        {title}
      </h2>
      {children}
    </dialog>
  );
}
