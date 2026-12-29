"use client";

import { Dialog } from "@base-ui/react/dialog";

// A form in a pop-up on a staff page. Render it while it should be open. It keeps the
// keyboard inside and closes on Escape; a click outside doesn't close it, so a slip can't
// lose what was typed.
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
  return (
    <Dialog.Root open disablePointerDismissal onOpenChange={(open) => !open && onClose()}>
      {/* Inside the staff shell, so it keeps the staff colours and fonts. */}
      <Dialog.Portal container={typeof document === "undefined" ? null : document.querySelector<HTMLElement>(".staff .dark")}>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/60 print:hidden" />
        <Dialog.Popup
          className={`fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto overscroll-contain rounded-2xl border border-ws-border bg-ws-card p-5 text-ws-text shadow-[0_24px_64px_rgba(0,0,0,.65)] outline-none ${className}`}
        >
          <Dialog.Title className="mb-4 text-lg font-semibold">{title}</Dialog.Title>
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
