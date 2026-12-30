"use client";

import { useState, useTransition } from "react";
import { sendInvoice, markInvoicePaid, deleteInvoice, refundInvoice } from "../actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useConfirm } from "@/components/confirm-provider";
import { trySave } from "@/lib/try-save";

type Props = {
  invoiceId: string;
  status: string;
  customerEmail: string | null;
  /** What the customer still has to pay. */
  amountDue: number;
  refundablePence: number;
  /** Paid through Stripe, so a refund goes back to the card by itself. */
  paidOnline: boolean;
};

const fmt = (n: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);

export function InvoiceActions({ invoiceId, status, customerEmail, amountDue, refundablePence, paidOnline }: Props) {
  const confirm = useConfirm();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [refunding, setRefunding] = useState(false);
  const refundablePounds = refundablePence / 100;
  const [refundAmount, setRefundAmount] = useState(refundablePounds.toFixed(2));
  const [refundReason, setRefundReason] = useState("");

  async function handleRefund() {
    const amount = parseFloat(refundAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Enter a valid refund amount.");
      return;
    }
    const ok = await confirm({
      title: `Refund ${fmt(amount)}?`,
      description: paidOnline
        ? "The money goes back to the customer's card. It can take 5 to 10 working days to arrive."
        : `This only records the refund. Give the customer ${fmt(amount)} back yourself, the same way they paid.`,
      confirmLabel: "Refund",
      destructive: true,
    });
    if (!ok) return;
    setError(null);
    setSuccess(null);
    startTransition(async () => {
      const result = await trySave(() => refundInvoice(invoiceId, { amountPence: Math.round(amount * 100), reason: refundReason.trim() || undefined }));
      if ("error" in result) setError(result.error);
      else {
        setSuccess(paidOnline ? `${fmt(amount)} is on its way back to the card.` : `Refund recorded. Give the customer ${fmt(amount)} back yourself.`);
        setRefunding(false);
      }
    });
  }

  function handle(fn: () => Promise<{ error: string } | { success: true }>, msg: string) {
    setError(null);
    setSuccess(null);
    startTransition(async () => {
      const result = await trySave(fn);
      if ("error" in result) setError(result.error);
      else setSuccess(msg);
    });
  }

  async function handleDelete() {
    const ok = await confirm({
      title: "Delete this invoice?",
      description: "The invoice is removed and the job reverts to complete status.",
      confirmLabel: "Delete invoice",
      destructive: true,
    });
    if (!ok) return;
    setError(null);
    startTransition(async () => {
      const result = await trySave(() => deleteInvoice(invoiceId));
      if (result && "error" in result) setError(result.error);
    });
  }

  const isUnpaid = status === "draft" || status === "sent" || status === "overdue";
  const alreadySent = isUnpaid && status !== "draft";

  async function handleSend() {
    const ok = await confirm({
      title: alreadySent ? "Send this invoice again?" : "Send this invoice?",
      description: `It goes to ${customerEmail} now, with ${fmt(amountDue)} to pay.`,
      confirmLabel: alreadySent ? "Send again" : "Send invoice",
    });
    if (ok) handle(() => sendInvoice(invoiceId), "Invoice sent.");
  }

  async function handleMarkPaid() {
    const ok = await confirm({
      title: `Mark ${fmt(amountDue)} as paid?`,
      description: "Do this once you have the money. It can't be undone here.",
      confirmLabel: "Mark as paid",
    });
    if (ok) handle(() => markInvoicePaid(invoiceId), "Marked as paid.");
  }

  return (
    <div className="rounded-lg border p-4 flex flex-col gap-3">
      <h2 className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">Actions</h2>
      <div className="flex flex-wrap gap-2">
        {isUnpaid && customerEmail && (
          <Button variant={alreadySent ? "outline" : "default"} onClick={handleSend} loading={pending}>
            {alreadySent ? "Send again" : "Send to customer"}
          </Button>
        )}
        {isUnpaid && (
          <Button
            variant="outline"
            onClick={handleMarkPaid}
            disabled={pending}
          >
            Mark as paid
          </Button>
        )}
        {isUnpaid && (
          <Button variant="destructive" onClick={handleDelete} disabled={pending}>
            Delete
          </Button>
        )}
        <Button variant="outline" onClick={() => window.open(`/api/invoice/${invoiceId}/print`, "_blank")} disabled={pending}>
          Print / Save PDF
        </Button>
        {refundablePence > 0 && !refunding && (
          <Button variant="outline" onClick={() => setRefunding(true)} disabled={pending}>
            Refund
          </Button>
        )}
      </div>

      {refunding && (
        <div className="flex flex-col gap-2 rounded-lg border p-3">
          <p className="text-sm font-medium">Refund (up to {fmt(refundablePounds)})</p>
          <p className="text-sm text-muted-foreground">
            {paidOnline
              ? "This was paid online, so the money goes back to the customer's card."
              : "This wasn't paid online, so you give the money back yourself. We record the refund."}
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex flex-col gap-1">
              <label htmlFor="refund-amount" className="text-xs text-muted-foreground">Amount (£)</label>
              <Input id="refund-amount" type="number" step="0.01" min="0" max={refundablePounds} value={refundAmount} onChange={(e) => setRefundAmount(e.target.value)} className="w-32" disabled={pending} />
            </div>
            <div className="flex flex-1 flex-col gap-1">
              <label htmlFor="refund-reason" className="text-xs text-muted-foreground">Reason (optional)</label>
              <Input id="refund-reason" value={refundReason} onChange={(e) => setRefundReason(e.target.value)} placeholder="e.g. goodwill / overcharge" disabled={pending} />
            </div>
            <Button onClick={handleRefund} loading={pending}>Issue refund</Button>
            <Button variant="outline" onClick={() => setRefunding(false)} disabled={pending}>Cancel</Button>
          </div>
        </div>
      )}

      {success && <p role="status" className="text-sm text-ws-green">{success}</p>}
      {error && <p role="alert" className="text-sm text-ws-red">{error}</p>}
      {!customerEmail && isUnpaid && (
        <p className="text-xs text-muted-foreground">Customer has no email — cannot send electronically.</p>
      )}
    </div>
  );
}
