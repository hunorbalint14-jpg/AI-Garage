"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { startBooking, cancelBooking, markNoShow, markVisitWasted, deleteBooking, chargeNoShowFee, moveBooking } from "../actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useConfirm } from "@/components/confirm-provider";
import { trySave } from "@/lib/try-save";
import { EditDetails, type EditableDetails } from "./edit-details";

type Props = {
  bookingId: string;
  status: string;
  hasJob: boolean;
  /** UK date and time, "YYYY-MM-DDTHH:mm". */
  scheduledAt: string;
  /** We have the customer's email or phone. */
  hasContact: boolean;
  /** The booking is still to come, and we have the customer's email or phone. */
  canTellCustomer?: boolean;
  /** Set when a mechanic goes to the car. paidPence is null when nothing was paid online. */
  visit?: { feePence: number; paidPence: number | null } | null;
  jobId?: string;
  cardOnFile?: boolean;
  noShowFeePence?: number;
  noShowChargedAt?: string | null;
  noShowChargeAmountPence?: number | null;
  noShowChargeError?: string | null;
  /** Set while the booking can still be corrected. */
  details?: EditableDetails | null;
};

const fmtGBP = (pence: number) =>
  new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(pence / 100);

export function BookingActions({
  bookingId,
  status,
  hasJob,
  scheduledAt,
  hasContact,
  canTellCustomer = false,
  visit = null,
  jobId,
  cardOnFile = false,
  noShowFeePence = 0,
  noShowChargedAt = null,
  noShowChargeAmountPence = null,
  noShowChargeError = null,
  details = null,
}: Props) {
  const router = useRouter();
  const confirm = useConfirm();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [changing, setChanging] = useState<"time" | "details" | null>(null);
  const [chargeInfo, setChargeInfo] = useState<string | null>(null);

  const isFinal = status === "complete" || status === "cancelled" || status === "no_show";
  const canChargeNoShow =
    status === "no_show" && !visit && cardOnFile && noShowFeePence > 0 && !noShowChargedAt;

  async function handleChargeNoShow() {
    const ok = await confirm({
      title: `Charge the ${fmtGBP(noShowFeePence)} no-show fee?`,
      description: "The customer's saved card is charged immediately via Stripe.",
      confirmLabel: "Charge card",
    });
    if (!ok) return;
    setError(null);
    setChargeInfo(null);
    startTransition(async () => {
      const result = await trySave(() => chargeNoShowFee(bookingId));
      if ("error" in result) setError(result.error);
      else setChargeInfo(`No-show fee of ${fmtGBP(result.amountPence)} charged.`);
    });
  }

  function handleStart() {
    setError(null);
    startTransition(async () => {
      const result = await trySave(() => startBooking(bookingId));
      if ("error" in result) {
        setError(result.error);
      } else if (result.jobId) {
        router.push(`/staff/jobs/${result.jobId}`);
      }
    });
  }

  function handleChangeTime(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setError(null);
    startTransition(async () => {
      const move = {
        bookingId,
        scheduledAt: String(form.get("scheduledAt")),
        notifyCustomer: form.get("tell") === "on",
      };
      let result = await trySave(() => moveBooking(move));
      if ("timeWarning" in result) {
        if (!(await confirm({ title: "Move the booking there anyway?", description: result.timeWarning, confirmLabel: "Move booking" }))) return;
        result = await trySave(() => moveBooking({ ...move, confirmTime: true }));
      }
      if ("error" in result) setError(result.error);
      else setChanging(null);
    });
  }

  async function handleCancel() {
    let tell = canTellCustomer;
    const ok = await confirm({
      title: "Cancel this booking?",
      description: "The slot is freed and the customer will need to rebook.",
      confirmLabel: "Cancel booking",
      cancelLabel: "Keep booking",
      destructive: true,
      ...(canTellCustomer && {
        checkbox: { label: "Tell the customer it's cancelled", onChange: (checked: boolean) => (tell = checked) },
      }),
    });
    if (!ok) return;
    setError(null);
    startTransition(async () => {
      const result = await trySave(() => cancelBooking(bookingId, tell));
      if ("error" in result) setError(result.error);
    });
  }

  async function handleNoShow() {
    const ok = await confirm({
      title: "Mark this booking as no-show?",
      description:
        "Records that the customer didn't attend. If a card is on file, the no-show fee can be charged afterwards.",
      confirmLabel: "Mark no-show",
    });
    if (!ok) return;
    setError(null);
    startTransition(async () => {
      const result = await trySave(() => markNoShow(bookingId));
      if ("error" in result) setError(result.error);
    });
  }

  async function handleVisitWasted() {
    const { feePence, paidPence } = visit!;
    const refund = Math.max(0, (paidPence ?? 0) - feePence);
    const ok = await confirm({
      title: "Mark this visit as wasted?",
      description: `Use this when the mechanic set off but couldn't inspect the car. ${
        paidPence === null
          ? feePence > 0
            ? `Nothing was paid online, so you get a job with just the ${fmtGBP(feePence)} call-out fee on it, ready to invoice.`
            : "There's no call-out fee to charge."
          : refund > 0
            ? `The buyer gets ${fmtGBP(refund)} back${feePence > 0 ? ` and you keep the ${fmtGBP(feePence)} call-out fee` : ""}.`
            : `You keep the ${fmtGBP(feePence)} call-out fee.`
      } The buyer is told.`,
      confirmLabel: refund > 0 ? `Refund ${fmtGBP(refund)}` : "Mark as wasted",
    });
    if (!ok) return;
    setError(null);
    startTransition(async () => {
      const result = await trySave(() => markVisitWasted(bookingId));
      if ("error" in result) setError(result.error);
      else if (result.jobId) router.push(`/staff/jobs/${result.jobId}`);
    });
  }

  async function handleDelete() {
    const ok = await confirm({
      title: "Delete this booking permanently?",
      description: "The booking is removed entirely, including its history. This cannot be undone.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    setError(null);
    startTransition(async () => {
      const result = await trySave(() => deleteBooking(bookingId));
      if ("error" in result) setError(result.error);
    });
  }

  return (
    <div className="rounded-lg border p-4 flex flex-col gap-3">
      <h2 className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">Actions</h2>
      <div className="flex flex-wrap gap-2">
        {!hasJob && !isFinal && (
          <Button onClick={handleStart} loading={pending}>
            Start work (create job card)
          </Button>
        )}
        {hasJob && jobId && (
          <Button variant="outline" onClick={() => router.push(`/staff/jobs/${jobId}`)}>
            Open job card
          </Button>
        )}
        {status === "scheduled" && (
          <Button
            variant="outline"
            onClick={() => setChanging((open) => (open === "time" ? null : "time"))}
            aria-expanded={changing === "time"}
            disabled={pending}
          >
            Change time
          </Button>
        )}
        {details && (
          <Button
            variant="outline"
            onClick={() => setChanging((open) => (open === "details" ? null : "details"))}
            aria-expanded={changing === "details"}
            disabled={pending}
          >
            Edit service, car or notes
          </Button>
        )}
        {!isFinal && (
          <>
            <Button variant="outline" onClick={handleCancel} disabled={pending}>
              Cancel booking
            </Button>
            {status === "scheduled" && (
              <Button variant="outline" onClick={visit ? handleVisitWasted : handleNoShow} disabled={pending}>
                {visit ? "Visit wasted" : "Mark no-show"}
              </Button>
            )}
          </>
        )}
        {canChargeNoShow && (
          <Button variant="outline" onClick={handleChargeNoShow} disabled={pending}>
            Charge {fmtGBP(noShowFeePence)} no-show fee
          </Button>
        )}
        <Button variant="destructive" onClick={handleDelete} disabled={pending}>
          Delete
        </Button>
      </div>
      {details && changing === "details" && (
        <EditDetails bookingId={bookingId} details={details} onDone={() => setChanging(null)} />
      )}
      {changing === "time" && status === "scheduled" && (
        <form onSubmit={handleChangeTime} className="flex flex-col items-start gap-3 rounded-md border p-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="newTime">New date and time</Label>
            <Input id="newTime" name="scheduledAt" type="datetime-local" defaultValue={scheduledAt} required autoFocus />
          </div>
          {hasContact && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="tell" defaultChecked /> Tell the customer the new time
            </label>
          )}
          <Button type="submit" variant="outline" size="sm" loading={pending}>
            Save new time
          </Button>
        </form>
      )}
      {noShowChargedAt && !noShowChargeError && noShowChargeAmountPence != null && (
        <p className="text-sm text-ws-green">
          No-show fee of {fmtGBP(noShowChargeAmountPence)} charged on{" "}
          {new Date(noShowChargedAt).toLocaleDateString("en-GB")}.
        </p>
      )}
      {noShowChargeError && (
        <p role="alert" className="text-sm text-ws-amber">
          {noShowChargedAt ? "" : "Last charge attempt failed: "}
          {noShowChargeError}
        </p>
      )}
      {status === "no_show" && !visit && !cardOnFile && noShowFeePence > 0 && (
        <p className="text-xs text-muted-foreground">
          No card on file for this booking — the no-show fee can&apos;t be charged.
        </p>
      )}
      <div role="status">{chargeInfo && <p className="text-sm text-ws-green">{chargeInfo}</p>}</div>
      {error && <p role="alert" className="text-sm text-ws-red">{error}</p>}
    </div>
  );
}
