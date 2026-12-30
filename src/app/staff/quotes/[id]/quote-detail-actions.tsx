"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Send, X, PenLine, BellRing, CalendarPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  cancelStandaloneQuote,
  sendQuoteDraft,
  sendManualReminder,
  convertQuoteToBooking,
  type QuoteNotifyChannel,
} from "../actions";
import { useConfirm } from "@/components/confirm-provider";
import { channelWords } from "@/lib/quote-service-shared";
import { trySave } from "@/lib/try-save";
import { CustomerLink } from "../customer-link";

export type ReminderProps = {
  hasEmail: boolean;
  hasPhone: boolean;
  // Channels the quote originally went out on — pre-ticked in the picker.
  sentChannels: string[];
  // False for quotes sent before the reminder feature stored the link.
  linkAvailable: boolean;
};

const CHANNEL_LABELS: { key: QuoteNotifyChannel; label: string; needs: "email" | "phone" }[] = [
  { key: "email", label: "Email", needs: "email" },
  { key: "sms", label: "Text", needs: "phone" },
  { key: "whatsapp", label: "WhatsApp", needs: "phone" },
];

export type ConvertProps = {
  quoteType: "job" | "standalone";
  convertedBookingId: string | null;
  customerName: string | null;
  vehicleReg: string | null;
};

export function QuoteDetailActions({
  quoteId,
  status,
  reminder,
  convert,
  can,
}: {
  quoteId: string;
  status: string;
  reminder?: ReminderProps;
  convert?: ConvertProps;
  /** What this person may do. The actions check again. */
  can: { edit: boolean; revise: boolean; send: boolean; book: boolean };
}) {
  const router = useRouter();
  const confirm = useConfirm();
  // "Charlie Customer, AB19 CDE", for confirmations that name the entity.
  const quoteRef = [convert?.customerName, convert?.vehicleReg].filter(Boolean).join(", ");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [customerUrl, setCustomerUrl] = useState<string | null>(null);
  const [reminderOpen, setReminderOpen] = useState(false);
  const [convertOpen, setConvertOpen] = useState(false);
  const [scheduledAt, setScheduledAt] = useState("");
  const [duration, setDuration] = useState("60");
  const [sendConfirmation, setSendConfirmation] = useState(true);
  const [timeWarning, setTimeWarning] = useState<string | null>(null);
  const [creditWarning, setCreditWarning] = useState<string | null>(null);
  const [reminderChannels, setReminderChannels] = useState<Record<QuoteNotifyChannel, boolean>>(() => ({
    email: !!reminder?.hasEmail && (reminder.sentChannels.length === 0 || reminder.sentChannels.includes("email")),
    sms: !!reminder?.hasPhone && (reminder?.sentChannels.length === 0 || !!reminder?.sentChannels.includes("sms")),
    whatsapp: !!reminder?.hasPhone && !!reminder?.sentChannels.includes("whatsapp"),
  }));

  async function handleSend() {
    const ok = await confirm({
      title: quoteRef ? `Send the quote for ${quoteRef}?` : "Send this quote to the customer now?",
      description:
        `The customer gets it now by ${channelWords([...(reminder?.hasEmail ? ["email"] : []), ...(reminder?.hasPhone ? ["sms"] : [])]) || "email or text"}.`,
      confirmLabel: "Send quote",
    });
    if (!ok) return;
    setError(null);
    setInfo(null);
    startTransition(async () => {
      const result = await trySave(() => sendQuoteDraft(quoteId));
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setInfo(`Sent by ${channelWords(result.channels)}.`);
      setCustomerUrl(result.customerUrl);
      router.refresh();
    });
  }

  async function handleCancel() {
    const ok = await confirm({
      title: quoteRef ? `Cancel the quote for ${quoteRef}?` : "Cancel this quote?",
      description: "The customer link stops working immediately.",
      confirmLabel: "Cancel quote",
      cancelLabel: "Keep quote",
      destructive: true,
    });
    if (!ok) return;
    setError(null);
    startTransition(async () => {
      const result = await trySave(() => cancelStandaloneQuote(quoteId));
      if ("error" in result) {
        setError(result.error);
        return;
      }
      router.refresh();
    });
  }

  function handleReminderSend() {
    setError(null);
    setInfo(null);
    const selected = (Object.keys(reminderChannels) as QuoteNotifyChannel[]).filter((c) => reminderChannels[c]);
    if (selected.length === 0) {
      setError("Choose how to send the reminder.");
      return;
    }
    startTransition(async () => {
      const result = await trySave(() => sendManualReminder({ quoteId, channels: selected }));
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setInfo(`Reminder sent by ${channelWords(result.channels)}.`);
      setReminderOpen(false);
      router.refresh();
    });
  }

  function handleConvert(confirmTime: boolean) {
    setError(null);
    setInfo(null);
    if (!scheduledAt) {
      setError("Pick a date and time for the booking.");
      return;
    }
    startTransition(async () => {
      const result = await trySave(() => convertQuoteToBooking({
        quoteId,
        scheduledAt,
        durationMinutes: parseInt(duration, 10) || 60,
        sendConfirmation,
        confirmTime,
        confirmCredit: !!creditWarning,
      }));
      if ("error" in result) {
        setTimeWarning(null);
        setCreditWarning(null);
        setError(result.error);
        return;
      }
      if ("creditWarning" in result) {
        setCreditWarning(result.creditWarning);
        return;
      }
      if ("timeWarning" in result) {
        setTimeWarning(result.timeWarning);
        return;
      }
      router.push(`/staff/bookings/${result.bookingId}`);
    });
  }

  const canSend = can.send && status === "draft";
  const canEdit = can.edit && status === "draft";
  const canCancel = can.send && (status === "pending" || status === "draft");
  const canRevise = can.revise && (status === "pending" || status === "expired");
  const canRemind = can.send && status === "pending" && !!reminder;
  const canConvert =
    can.book && status === "approved" && convert?.quoteType === "standalone" && !convert.convertedBookingId;

  if (!canSend && !canEdit && !canCancel && !canRevise && !canConvert && status !== "approved") {
    return null;
  }

  return (
    <section className="rounded-lg border p-4 flex flex-col gap-3">
      <h2 className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">Actions</h2>
      <div className="flex flex-wrap gap-2">
        {canSend && (
          <Button onClick={handleSend} disabled={pending}>
            <Send className="mr-2 h-4 w-4" /> Send to customer
          </Button>
        )}
        {canEdit && (
          <Button
            variant="outline"
            disabled={pending}
            nativeButton={false}
            render={
              <Link href={`/staff/quotes/${quoteId}/revise`}>
                <PenLine className="mr-2 h-4 w-4" /> Edit draft
              </Link>
            }
          />
        )}
        {canRevise && (
          <Button
            variant="outline"
            disabled={pending}
            nativeButton={false}
            render={
              <Link href={`/staff/quotes/${quoteId}/revise`}>
                <PenLine className="mr-2 h-4 w-4" /> Revise and send again
              </Link>
            }
          />
        )}
        {canRemind && (
          <Button
            variant="outline"
            onClick={() => setReminderOpen((v) => !v)}
            disabled={pending || !reminder.linkAvailable}
          >
            <BellRing className="mr-2 h-4 w-4" /> Send reminder
          </Button>
        )}
        {canCancel && (
          <Button variant="outline" onClick={handleCancel} disabled={pending}>
            <X className="mr-2 h-4 w-4" /> Cancel quote
          </Button>
        )}
      </div>
      {canRemind && !reminder.linkAvailable && (
        <p className="text-xs text-muted-foreground">
          This quote is too old for a reminder. Use Revise and send again to give the customer a new link.
        </p>
      )}
      {canRemind && reminderOpen && (
        <div className="rounded-md border bg-muted/20 p-3 flex flex-col gap-2">
          <p className="text-xs text-muted-foreground">
            The customer gets the same link again.
          </p>
          <div className="flex flex-wrap gap-4 text-sm">
            {CHANNEL_LABELS.map(({ key, label, needs }) => {
              const available = needs === "email" ? reminder.hasEmail : reminder.hasPhone;
              return (
                <label key={key} className={`flex items-center gap-2 ${available ? "" : "opacity-50"}`}>
                  <input
                    type="checkbox"
                    checked={reminderChannels[key]}
                    disabled={pending || !available}
                    onChange={(e) => setReminderChannels((c) => ({ ...c, [key]: e.target.checked }))}
                  />
                  {label}
                  {!available && (needs === "email" ? " (no address)" : " (no phone)")}
                </label>
              );
            })}
          </div>
          <div>
            <Button size="sm" onClick={handleReminderSend} loading={pending}>
              <BellRing className="mr-2 h-3.5 w-3.5" /> Send now
            </Button>
          </div>
        </div>
      )}
      {canConvert && (
        <div className="flex flex-wrap gap-2">
          <Button variant={convertOpen ? "outline" : "default"} onClick={() => setConvertOpen((v) => !v)} disabled={pending}>
            <CalendarPlus className="mr-2 h-4 w-4" /> Book this work
          </Button>
        </div>
      )}
      {canConvert && convertOpen && (
        <div className="rounded-md border bg-muted/20 p-3 flex flex-col gap-3">
          <p className="text-xs text-muted-foreground">
            Creates a booking for {convert.customerName ?? "the customer"}
            {convert.vehicleReg ? `, ${convert.vehicleReg}` : ""}. The approved items go
            on the job when work starts.
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Date &amp; time
              <input
                type="datetime-local"
                value={scheduledAt}
                onChange={(e) => {
                  setScheduledAt(e.target.value);
                  setTimeWarning(null);
                }}
                disabled={pending}
                className="rounded-md border border-black/20 dark:border-white/25 bg-transparent px-3 py-2 text-sm text-foreground"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Duration
              <select
                value={duration}
                onChange={(e) => setDuration(e.target.value)}
                disabled={pending}
                className="rounded-md border border-black/20 dark:border-white/25 bg-transparent px-3 py-2 text-sm text-foreground"
              >
                <option value="30">30 min</option>
                <option value="45">45 min</option>
                <option value="60">1 hour</option>
                <option value="90">1.5 hours</option>
                <option value="120">2 hours</option>
                <option value="180">3 hours</option>
                <option value="240">4 hours</option>
              </select>
            </label>
            <label className="flex items-center gap-2 pb-2 text-sm">
              <input
                type="checkbox"
                checked={sendConfirmation}
                disabled={pending}
                onChange={(e) => setSendConfirmation(e.target.checked)}
              />
              Send confirmation
            </label>
          </div>
          {creditWarning ? (
            <div className="rounded-md border border-ws-amber-border bg-ws-amber-bg p-2 text-sm text-ws-amber flex flex-col gap-2">
              <p>{creditWarning}</p>
              <div className="flex gap-2">
                <Button size="sm" onClick={() => handleConvert(false)} loading={pending}>
                  Book anyway
                </Button>
                <Button size="sm" variant="outline" onClick={() => setCreditWarning(null)} disabled={pending}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : timeWarning ? (
            <div className="rounded-md border border-ws-amber-border bg-ws-amber-bg p-2 text-sm text-ws-amber flex flex-col gap-2">
              <p>{timeWarning}</p>
              <div className="flex gap-2">
                <Button size="sm" onClick={() => handleConvert(true)} loading={pending}>
                  Book anyway
                </Button>
                <Button size="sm" variant="outline" onClick={() => setTimeWarning(null)} disabled={pending}>
                  Change time
                </Button>
              </div>
            </div>
          ) : (
            <div>
              <Button size="sm" onClick={() => handleConvert(false)} loading={pending}>
                <CalendarPlus className="mr-2 h-3.5 w-3.5" /> Create booking
              </Button>
            </div>
          )}
        </div>
      )}
      {status === "approved" && convert?.quoteType === "standalone" && convert.convertedBookingId && (
        <p className="text-sm text-muted-foreground">
          Quote approved and booked in.{" "}
          <Link href={`/staff/bookings/${convert.convertedBookingId}`} className="underline text-foreground">
            View booking
          </Link>
        </p>
      )}
      {status === "approved" && convert?.quoteType !== "standalone" && (
        <p className="text-sm text-muted-foreground">
          Quote approved. The approved work continues on the linked job.
        </p>
      )}
      {customerUrl && <CustomerLink url={customerUrl} />}
      {info && <p role="status" className="text-sm text-ws-green">{info}</p>}
      {error && <p role="alert" className="text-sm text-ws-red">{error}</p>}
    </section>
  );
}
