"use client";

import { useState, useTransition } from "react";
import { AigSpinner } from "@/components/ui/aig-spinner";
import { SlotPicker } from "@/components/slot-picker";
import { cancelCustomerBooking, rescheduleCustomerBooking } from "./booking-actions";
import { PhoneLink } from "@/components/phone-link";
import { useConfirm } from "@/components/confirm-provider";
import { visitAddressLine } from "@/lib/visits";
import { addressOneLine } from "@/lib/garage-identity";
import { slotLabel } from "@/lib/business-hours";
import { onBrandColor } from "@/lib/brand-color";

type Booking = {
  id: string;
  scheduled_at: string;
  type: string;
  status: string;
  duration_minutes: number;
  visit_postcode: string | null;
  visit_address: string | null;
  vehicle: { registration: string } | null;
  location: { id: string; name: string; address: string | null } | null;
};

type Props = {
  booking: Booking;
  orgColor: string;
  garagePhone: string | null;
};

function typeLabel(t: string) {
  return t === "mot" ? "MOT" : t.charAt(0).toUpperCase() + t.slice(1);
}

const dropped = () => ({ error: "The connection dropped. Refresh the page to see if the change was saved, then try again." });

export function BookingCard({ booking, orgColor, garagePhone }: Props) {
  const confirm = useConfirm();
  const [pending, startTransition] = useTransition();
  const [mode, setMode] = useState<"idle" | "reschedule">("idle");
  // SlotPicker value — naive "YYYY-MM-DDTHH:mm", same shape the action expects.
  const [newDateTime, setNewDateTime] = useState<string | null>(null);
  const [moved, setMoved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cancelled, setCancelled] = useState<{ refundDue?: string } | null>(null);

  // Self-serve changes only make sense before work starts — once the booking is
  // in progress (or beyond), cancelling would orphan the job on the workshop
  // side, so the actions give way to a "call us" hint.
  const actionable = booking.status === "scheduled";
  const unpaid = booking.status === "payment_pending";

  async function handleCancel() {
    const ok = await confirm({
      title: "Cancel this appointment?",
      description: "The garage is notified and the slot is released. You can book again any time.",
      confirmLabel: "Cancel appointment",
      cancelLabel: "Keep appointment",
      destructive: true,
    });
    if (!ok) return;
    setError(null);
    startTransition(async () => {
      const result = await cancelCustomerBooking(booking.id).catch(dropped);
      if ("error" in result) setError(result.error);
      else setCancelled("refundDue" in result ? { refundDue: result.refundDue } : {});
    });
  }

  function handleReschedule() {
    if (!newDateTime) return;
    setError(null);
    startTransition(async () => {
      const result = await rescheduleCustomerBooking(booking.id, newDateTime).catch(dropped);
      if ("error" in result) setError(result.error);
      else {
        setMode("idle");
        setNewDateTime(null);
        setMoved(true);
      }
    });
  }

  if (cancelled) {
    return (
      <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 backdrop-blur-sm">
        <p className="text-sm text-gray-400 line-through">
          {typeLabel(booking.type)} — {new Date(booking.scheduled_at).toLocaleString("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
        </p>
        <p className="text-xs text-gray-400 mt-1">Cancelled</p>
        {cancelled.refundDue && (
          <p className="mt-2 text-sm text-gray-300">
            You paid {cancelled.refundDue} online, so a refund is due. The garage will arrange it.
          </p>
        )}
      </div>
    );
  }

  const branchLine = [booking.location?.name, !booking.visit_postcode && addressOneLine(booking.location?.address)].filter(Boolean).join(", ");

  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 backdrop-blur-sm">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="font-semibold">
            {typeLabel(booking.type)} ·{" "}
            {new Date(booking.scheduled_at).toLocaleString("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
          </p>
          <p className="text-sm text-gray-400 mt-0.5">
            {booking.vehicle ? (
              booking.vehicle.registration
            ) : (
              "No vehicle on file"
            )}
            {branchLine && ` · ${branchLine}`}
          </p>
          {booking.visit_postcode && (
            <p className="mt-0.5 text-sm text-gray-400">We&apos;ll come to the car at {visitAddressLine(booking)}</p>
          )}
        </div>
        {unpaid ? (
          <span className="shrink-0 rounded-full bg-amber-500/20 px-2.5 py-0.5 text-xs font-semibold text-amber-400">
            Unpaid
          </span>
        ) : (
          <span className="shrink-0 rounded-full bg-green-500/20 px-2.5 py-0.5 text-xs font-medium text-green-400">
            {booking.status === "in_progress" ? "In progress" : "Confirmed"}
          </span>
        )}
      </div>

      {/* Abandoned Stripe checkout: the appointment is reserved but unpaid —
          the pay route reuses or regenerates the checkout session. Self-serve
          changes stay hidden until it's paid. */}
      {unpaid && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <a
            href={`/book/${booking.id}/pay`}
            className="inline-flex min-h-11 items-center rounded-lg px-4 text-sm font-semibold transition-opacity hover:opacity-90"
            style={{ backgroundColor: orgColor, color: onBrandColor(orgColor) }}
          >
            Complete payment →
          </a>
          <span className="text-xs text-gray-400">
            We hold your time for 30 minutes after you book. Pay to confirm it.
          </span>
        </div>
      )}

      {mode === "reschedule" && booking.location && (
        <div className="mt-4 flex flex-col gap-3">
          <SlotPicker
            visit={!!booking.visit_postcode}
            locationId={booking.location.id}
            durationMinutes={booking.duration_minutes || 60}
            value={newDateTime}
            onChange={setNewDateTime}
            theme="dark"
            primaryColor={orgColor}
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleReschedule}
              disabled={pending || !newDateTime}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg min-h-11 px-3 text-sm font-semibold disabled:opacity-50"
              style={{ backgroundColor: orgColor, color: onBrandColor(orgColor) }}
            >
              {pending && <AigSpinner />}
              {newDateTime
                ? `Confirm — ${slotLabel(newDateTime)}`
                : "Pick a time"}
            </button>
            <button
              type="button"
              onClick={() => { setMode("idle"); setError(null); setNewDateTime(null); }}
              disabled={pending}
              className="rounded-lg border border-white/10 bg-white/5 min-h-11 px-3 text-sm font-medium text-gray-300 hover:bg-white/10"
            >
              Keep current time
            </button>
          </div>
        </div>
      )}

      {!actionable && !unpaid && (
        <p className="mt-3 text-xs text-gray-400">
          Work on this booking has started. To change it,{" "}
          {garagePhone ? <>call us on <PhoneLink phone={garagePhone} /></> : "contact the garage"}.
        </p>
      )}

      {mode === "idle" && !unpaid && (
        <div className="mt-3 flex flex-wrap gap-2">
          {actionable && (
            <button
              type="button"
              onClick={() => { setMode("reschedule"); setMoved(false); }}
              disabled={pending}
              className="rounded-lg border border-white/10 bg-white/5 min-h-11 px-3 text-sm font-medium text-gray-300 hover:bg-white/10 transition-colors disabled:opacity-50"
            >
              Change time
            </button>
          )}
          <a
            href={`/dashboard/ics/${booking.id}`}
            className="inline-flex items-center rounded-lg border border-white/10 bg-white/5 min-h-11 px-3 text-sm font-medium text-gray-300 hover:bg-white/10 transition-colors"
          >
            Add to calendar
          </a>
          {actionable && (
            <button
              type="button"
              onClick={handleCancel}
              disabled={pending}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-500/20 bg-red-500/10 min-h-11 px-3 text-sm font-medium text-red-400 hover:bg-red-500/20 transition-colors disabled:opacity-50"
            >
              {pending && <AigSpinner />}
              Cancel booking
            </button>
          )}
        </div>
      )}

      {moved && (
        <p role="status" className="mt-2 text-sm text-green-400">
          Your appointment is moved. We&apos;ve sent you the new time.
        </p>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-red-400">{error}</p>}
    </div>
  );
}
