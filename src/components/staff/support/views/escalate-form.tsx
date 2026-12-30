"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { TICKET_TYPES, TYPE_LABELS, type TicketType } from "@/lib/support-tickets-shared";
import {
  createSupportTicketAction,
  createShotUploadUrlAction,
} from "@/app/staff/support-widget/actions";
import { trySave } from "@/lib/try-save";
import { captureScreenshot, sentryEventId } from "../use-support-context";

export type EscalateFormState = {
  type: TicketType;
  subject: string;
  body: string;
  screenshotOn: boolean;
};

export function EscalateForm({
  pathname,
  branchName,
  buildSha,
  brandColor,
  onBrand,
  form,
  setForm,
  onBack,
  onSent,
}: {
  pathname: string;
  branchName: string;
  buildSha: string | null;
  brandColor: string;
  onBrand: string;
  form: EscalateFormState;
  setForm: React.Dispatch<React.SetStateAction<EscalateFormState>>;
  onBack: () => void;
  onSent: (ref: string) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [shot, setShot] = useState<Blob | null>(null);
  const [shotUrl, setShotUrl] = useState<string | null>(null);
  const [sentryId, setSentryId] = useState<string | null>(null);
  const captured = useRef(false);
  const shotUrlRef = useRef<string | null>(null);

  // Capture once per form open — the [data-support-widget] filter removes the
  // panel itself, so the image shows the page behind it. The object URL lives
  // in a ref so the unmount cleanup sees the real value, not the first
  // render's null.
  useEffect(() => {
    if (captured.current) return;
    captured.current = true;
    void captureScreenshot().then((blob) => {
      setShot(blob);
      if (blob) {
        shotUrlRef.current = URL.createObjectURL(blob);
        setShotUrl(shotUrlRef.current);
      }
    });
    void sentryEventId().then(setSentryId);
    return () => {
      if (shotUrlRef.current) URL.revokeObjectURL(shotUrlRef.current);
    };
  }, []);

  function submit() {
    setError(null);
    startTransition(async () => {
      let screenshotPath: string | null = null;
      if (form.screenshotOn && shot) {
        // Upload at submit, not capture — abandoned forms leave no orphans.
        // Any failure falls through: the ticket must still send.
        try {
          const minted = await createShotUploadUrlAction();
          if (!("error" in minted)) {
            const put = await fetch(minted.url, {
              method: "PUT",
              headers: { "Content-Type": "image/png", Authorization: `Bearer ${minted.token}` },
              body: shot,
            });
            if (put.ok) screenshotPath = minted.path;
          }
        } catch {
          /* send without the screenshot */
        }
      }

      const fd = new FormData();
      fd.set("type", form.type);
      fd.set("subject", form.subject);
      fd.set("body", form.body);
      fd.set("from_path", pathname);
      if (screenshotPath) fd.set("screenshot_path", screenshotPath);
      if (sentryId) fd.set("sentry_event_id", sentryId);

      const result = await trySave(() => createSupportTicketAction(fd));
      if ("error" in result) setError(result.error);
      else onSent(result.ref);
    });
  }

  return (
    <div className="flex flex-1 flex-col gap-[11px] overflow-y-auto overscroll-contain p-3.5">
      <button
        onClick={onBack}
        className="min-h-11 self-start text-xs text-ws-text-2 hover:text-ws-text sm:min-h-6"
      >
        ← Back to the chat
      </button>
      <h2 className="text-sm font-semibold text-ws-text">Raise a ticket</h2>

      <div role="group" aria-label="What it's about" className="flex flex-wrap gap-1.5">
        {TICKET_TYPES.map((t) => (
          <button
            key={t}
            onClick={() => setForm((f) => ({ ...f, type: t }))}
            aria-pressed={form.type === t}
            className="min-h-11 rounded-[7px] px-[11px] text-xs sm:min-h-8"
            style={
              form.type === t
                ? {
                    border: `1px solid ${brandColor}`,
                    background: `color-mix(in srgb, ${brandColor} 14%, transparent)`,
                    color: "var(--color-ws-text)",
                    fontWeight: 600,
                  }
                : { border: "1px solid var(--color-ws-border)", color: "var(--color-ws-text-2)" }
            }
          >
            {TYPE_LABELS[t]}
          </button>
        ))}
      </div>

      <label className="text-xs text-ws-text-2">
        Subject
        <input
          value={form.subject}
          onChange={(e) => setForm((f) => ({ ...f, subject: e.target.value }))}
          minLength={3}
          maxLength={150}
          className="mt-1 w-full rounded-lg border border-ws-border bg-ws-page px-[11px] py-[9px] font-sans text-[16px] text-ws-text outline-none focus-visible:border-ws-text-2 focus-visible:ring-2 focus-visible:ring-ws-text-2/40 sm:text-sm"
        />
      </label>
      <label className="text-xs text-ws-text-2">
        What&apos;s going on?
        <textarea
          rows={5}
          value={form.body}
          onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))}
          maxLength={10000}
          className="mt-1 w-full resize-y rounded-lg border border-ws-border bg-ws-page px-[11px] py-[9px] font-sans text-[16px] leading-normal text-ws-text outline-none focus-visible:border-ws-text-2 focus-visible:ring-2 focus-visible:ring-ws-text-2/40 sm:text-sm"
        />
      </label>

      <div className="rounded-lg border border-dashed border-ws-border p-2.5 text-xs leading-[1.55] text-ws-text-2">
        <p>
          We also send{" "}
          {new Intl.ListFormat("en-GB").format([
            "the page you're on",
            `your branch (${branchName})`,
            "your role",
            ...(buildSha ? ["the app version"] : []),
            ...(sentryId ? ["a report of the last error"] : []),
          ])}
          , so we can help faster.
        </p>
        <label className="mt-1 flex min-h-11 items-center gap-2 text-ws-text sm:min-h-8">
          <input
            type="checkbox"
            checked={form.screenshotOn && !!shot}
            onChange={(e) => setForm((f) => ({ ...f, screenshotOn: e.target.checked }))}
            disabled={!shot}
            className="h-4 w-4"
          />
          Send a picture of this page
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {shotUrl && <img src={shotUrl} alt="" className="h-6 w-9 rounded-[2px] border border-ws-border-2 object-cover object-top" />}
        </label>
      </div>

      {error && <p role="alert" className="m-0 text-xs text-ws-red">{error}</p>}

      <button
        onClick={submit}
        disabled={pending}
        className="min-h-11 rounded-lg py-2.5 text-sm font-semibold disabled:opacity-50"
        style={{ background: brandColor, color: onBrand }}
      >
        {pending ? "Sending…" : "Send to AI Garage"}
      </button>
      <div className="text-center text-xs text-ws-text-3">
        We reply here and by email.
      </div>
    </div>
  );
}
