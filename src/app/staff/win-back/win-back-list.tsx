"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { AiAssistMenu } from "@/components/staff/ai-assist-menu";
import { trySave } from "@/lib/try-save";
import { draftWinBackPreview, sendWinBack, dismissWinBack } from "./actions";

const TEXTAREA_CLASS =
  "w-full rounded-md border border-black/20 dark:border-white/25 bg-transparent px-3 py-2 text-sm shadow-sm resize-none placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50";

export type WinBackVehicle = {
  vehicleId: string;
  registration: string;
  make: string | null;
  model: string | null;
  year: number | null;
  motExpiry: string | null;
  lastMotTestDate: string | null;
  flaggedAt: string;
  customerId: string;
  customerName: string | null;
  hasEmail: boolean;
  hasPhone: boolean;
  emailConsent: boolean;
  smsConsent: boolean;
};

type ComposerState = {
  vehicleId: string;
  phase: "ready" | "sending";
  /** True while an opt-in "Write it for me" draft is in flight. */
  drafting: boolean;
  subject: string;
  emailText: string;
  smsText: string;
  error: string | null;
};

function formatDate(d: string | null): string {
  if (!d) return "—";
  return new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function WinBackList({ vehicles }: { vehicles: WinBackVehicle[] }) {
  const [composer, setComposer] = useState<ComposerState | null>(null);
  const [channels, setChannels] = useState<Set<"email" | "sms" | "whatsapp">>(new Set(["email"]));
  const [notice, setNotice] = useState<{ text: string; failed?: boolean } | null>(null);
  const [, startTransition] = useTransition();

  if (vehicles.length === 0) {
    return (
      <div className="rounded-lg border bg-card p-8 text-center text-sm text-muted-foreground">
        No win-back candidates right now. Vehicles appear here when the nightly MOT sync spots a
        fresh test with no booking or job at this garage around the test date.
      </div>
    );
  }

  // Opens straight into an empty, editable composer — AI only runs if the
  // staff member picks "Write it for me" from the assist menu.
  function openComposer(v: WinBackVehicle) {
    setNotice(null);
    setComposer({
      vehicleId: v.vehicleId,
      phase: "ready",
      drafting: false,
      subject: "",
      emailText: "",
      smsText: "",
      error: null,
    });
    setChannels(new Set([v.emailConsent && v.hasEmail ? "email" : "sms"]));
  }

  // "Write it for me" — fills subject + email + SMS from the AI draft,
  // overwriting whatever is in the fields.
  function handleDraft() {
    if (!composer || composer.phase !== "ready" || composer.drafting) return;
    const { vehicleId } = composer;
    setComposer({ ...composer, drafting: true, error: null });
    startTransition(async () => {
      const result = await trySave(() => draftWinBackPreview(vehicleId));
      setComposer((prev) => {
        if (!prev || prev.vehicleId !== vehicleId) return prev;
        if ("error" in result) return { ...prev, drafting: false, error: result.error };
        return {
          ...prev,
          drafting: false,
          subject: result.subject,
          emailText: result.email,
          smsText: result.sms,
          error: null,
        };
      });
    });
  }

  function handleSend() {
    if (!composer || composer.phase !== "ready") return;
    const { vehicleId, subject, emailText, smsText } = composer;
    setComposer({ ...composer, phase: "sending" });
    startTransition(async () => {
      const result = await trySave(() => sendWinBack(vehicleId, subject, emailText || null, smsText || null, {
        email: channels.has("email"),
        sms: channels.has("sms"),
        whatsapp: channels.has("whatsapp"),
      }));
      if ("error" in result) {
        setComposer((prev) => (prev ? { ...prev, phase: "ready", error: result.error } : prev));
      } else {
        setComposer(null);
        setNotice({ text: `Message sent by ${result.channels.join(", ")}.` });
      }
    });
  }

  function handleDismiss(vehicleId: string) {
    setNotice(null);
    startTransition(async () => {
      const result = await trySave(() => dismissWinBack(vehicleId));
      if ("error" in result) setNotice({ text: result.error, failed: true });
    });
  }

  function toggleChannel(ch: "email" | "sms" | "whatsapp") {
    setChannels((prev) => {
      const next = new Set(prev);
      if (next.has(ch)) next.delete(ch);
      else next.add(ch);
      return next;
    });
  }

  const composing = composer && vehicles.find((v) => v.vehicleId === composer.vehicleId);
  const allowed = {
    email: !!composing?.hasEmail && composing.emailConsent,
    sms: !!composing?.hasPhone && composing.smsConsent,
  };

  return (
    <div className="flex flex-col gap-4">
      {notice && (
        <p
          role={notice.failed ? "alert" : "status"}
          className={`rounded-md border px-3 py-2 text-sm ${
            notice.failed
              ? "border-ws-red-border bg-ws-red-bg text-ws-red"
              : "border-ws-green-border bg-ws-green-bg"
          }`}
        >
          {notice.text}
        </p>
      )}

      <div className="@container/list overflow-x-auto rounded-lg border">
        <table className="phone-cards w-full text-sm">
          <thead>
            <tr className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3 border-b bg-muted/40 text-left">
              <th className="px-3 py-2 font-medium">Vehicle</th>
              <th className="px-3 py-2 font-medium">Customer</th>
              <th className="px-3 py-2 font-medium">MOT tested</th>
              <th className="px-3 py-2 font-medium">New expiry</th>
              <th className="px-3 py-2 font-medium">Flagged</th>
              <th className="px-3 py-2 font-medium">Contact</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {vehicles.map((v) => {
              const canEmail = v.hasEmail && v.emailConsent;
              const canSms = v.hasPhone && v.smsConsent;
              const isOpen = composer?.vehicleId === v.vehicleId;
              return (
                <tr key={v.vehicleId} className="border-b last:border-b-0 align-top">
                  <td className="px-3 py-2">
                    <span className="font-mono font-medium">{v.registration}</span>
                    <span className="block text-xs text-muted-foreground">
                      {[v.year, v.make, v.model].filter(Boolean).join(" ") || "—"}
                    </span>
                  </td>
                  <td className="px-3 py-2 narrow:order-1">
                    <Link href={`/staff/customers/${v.customerId}`} className="underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
                      {v.customerName ?? "Unnamed customer"}
                    </Link>
                  </td>
                  <td data-label="MOT tested" className="px-3 py-2 tabular-nums">{formatDate(v.lastMotTestDate)}</td>
                  <td data-label="New expiry" className="px-3 py-2 tabular-nums">{formatDate(v.motExpiry)}</td>
                  <td data-label="Flagged" className="px-3 py-2 tabular-nums">{formatDate(v.flaggedAt)}</td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">
                    {canEmail && <span className="mr-2">email ✓</span>}
                    {canSms && <span className="mr-2">SMS ✓</span>}
                    {!canEmail && !canSms && <span>no marketing consent</span>}
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap narrow:ml-auto">
                    <Button
                      size="sm"
                      variant="outline"
                      className="mr-2"
                      disabled={(!canEmail && !canSms) || isOpen}
                      onClick={() => openComposer(v)}
                    >
                      Draft message
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => handleDismiss(v.vehicleId)}>
                      Dismiss
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {composer && (
        <div key={composer.vehicleId} className="flex flex-col gap-3 rounded-lg border bg-card p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">
              Win-back message —{" "}
              <span className="font-mono">{composing?.registration}</span>
            </h2>
            <Button size="sm" variant="ghost" onClick={() => setComposer(null)}>
              Close
            </Button>
          </div>

          {composer.error && <p role="alert" className="text-sm text-destructive">{composer.error}</p>}

          <label className="text-xs font-medium text-muted-foreground">
            Subject (email)
            <input
              className="mt-1 w-full rounded-md border border-black/20 dark:border-white/25 bg-transparent px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
              // The form opens below the whole list: bring it into view.
              autoFocus
              value={composer.subject}
              onChange={(e) => setComposer({ ...composer, subject: e.target.value })}
              placeholder="Leave blank to use the standard subject"
              disabled={composer.phase === "sending"}
            />
          </label>

          <div className="text-xs font-medium text-muted-foreground">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="winback-email">Email body</label>
              <div className="flex items-center gap-2">
                {composer.drafting && <span className="font-normal">Drafting with AI…</span>}
                <AiAssistMenu
                  channel="email"
                  getText={() => composer.emailText}
                  onText={(t) => setComposer((prev) => (prev ? { ...prev, emailText: t } : prev))}
                  onDraft={handleDraft}
                  disabled={composer.phase === "sending" || composer.drafting}
                />
              </div>
            </div>
            <textarea
              className={`${TEXTAREA_CLASS} mt-1`}
              id="winback-email"
              rows={6}
              value={composer.emailText}
              onChange={(e) => setComposer({ ...composer, emailText: e.target.value })}
              placeholder="Write your message — the “Book your appointment” button is added automatically"
              disabled={composer.phase === "sending"}
            />
          </div>

          <div className="text-xs font-medium text-muted-foreground">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="winback-sms">SMS / WhatsApp body</label>
              <div className="flex items-center gap-2">
                {composer.drafting && <span className="font-normal">Drafting with AI…</span>}
                <AiAssistMenu
                  channel="sms"
                  getText={() => composer.smsText}
                  onText={(t) => setComposer((prev) => (prev ? { ...prev, smsText: t } : prev))}
                  onDraft={handleDraft}
                  disabled={composer.phase === "sending" || composer.drafting}
                />
              </div>
            </div>
            <textarea
              className={`${TEXTAREA_CLASS} mt-1`}
              id="winback-sms"
              rows={3}
              value={composer.smsText}
              onChange={(e) => setComposer({ ...composer, smsText: e.target.value })}
              placeholder="Write your text — the booking link is added automatically"
              disabled={composer.phase === "sending"}
            />
          </div>

          <div className="flex items-center gap-4 text-sm">
            {(["email", "sms", "whatsapp"] as const).map((ch) => (
              <label key={ch} className="flex items-center gap-1.5 pointer-coarse:min-h-11">
                <input
                  type="checkbox"
                  checked={channels.has(ch)}
                  onChange={() => toggleChannel(ch)}
                  disabled={composer.phase === "sending" || !allowed[ch === "email" ? "email" : "sms"]}
                />
                {ch === "sms" ? "SMS" : ch === "whatsapp" ? "WhatsApp" : "Email"}
              </label>
            ))}
            <span className="ml-auto">
              <Button
                size="sm"
                onClick={handleSend}
                disabled={
                  composer.phase === "sending" ||
                  channels.size === 0 ||
                  // Every ticked channel must have its message — never silently skip one.
                  (channels.has("email") && !composer.emailText.trim()) ||
                  ((channels.has("sms") || channels.has("whatsapp")) && !composer.smsText.trim())
                }
              >
                {composer.phase === "sending" ? "Sending…" : "Send"}
              </Button>
            </span>
          </div>
          <p className="text-xs text-muted-foreground">
            {!(allowed.email && allowed.sms) &&
              `This customer hasn't agreed to marketing by ${allowed.email ? "text" : "email"}, or we don't have their ${allowed.email ? "number" : "address"}. `}
            Sending takes the car off this list.
          </p>
        </div>
      )}
    </div>
  );
}
