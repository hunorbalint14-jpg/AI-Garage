"use client";

import { Check } from "lucide-react";

export function SentView({
  sentRef,
  userEmail,
  brandColor,
  onBrand,
  onViewTickets,
  onDone,
}: {
  sentRef: string | null;
  userEmail: string | null;
  brandColor: string;
  onBrand: string;
  onViewTickets: () => void;
  onDone: () => void;
}) {
  return (
    <div className="flex flex-col items-center gap-2.5 px-6 py-[30px] text-center">
      <span className="grid h-[38px] w-[38px] place-items-center rounded-full border border-ws-green-border bg-ws-green-bg text-ws-green">
        <Check className="h-[17px] w-[17px]" />
      </span>
      <div role="status" className="text-[15px] font-semibold text-ws-text">Ticket sent</div>
      {sentRef && (
        <span className="rounded-[5px] border border-ws-border bg-ws-page px-[9px] py-1 font-mono text-xs text-ws-text-2">
          {sentRef}
        </span>
      )}
      <p className="m-0 text-xs leading-[1.55] text-ws-text-2">
        The AI Garage team replies here{userEmail ? ` and at ${userEmail}` : ""} within two
        working days.
      </p>
      <div className="mt-1 flex gap-2">
        <button
          onClick={onViewTickets}
          className="rounded-lg border border-ws-border min-h-11 px-3.5 text-sm sm:min-h-9 text-ws-text-2 hover:bg-ws-hover hover:text-ws-text"
        >
          View my tickets
        </button>
        <button
          onClick={onDone}
          className="min-h-11 rounded-lg px-4 text-sm sm:min-h-9 font-semibold"
          style={{ background: brandColor, color: onBrand }}
        >
          Done
        </button>
      </div>
    </div>
  );
}
