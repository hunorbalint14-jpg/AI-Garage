"use client";

import { useState, useTransition } from "react";
import { Download, AlertTriangle, Trash2 } from "lucide-react";
import { updateConsent, anonymizeCustomer, exportCustomerData, deleteCustomerHard } from "./gdpr-actions";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/confirm-provider";
import { trySave } from "@/lib/try-save";

const REASON_LABEL = "Reason (kept in the audit log)";

type Props = {
  customerId: string;
  customerName: string;
  emailConsent: boolean;
  smsConsent: boolean;
  consentUpdatedAt: string | null;
  anonymizedAt: string | null;
  canErase: boolean;
  isOwner: boolean;
};

export function GdprPanel({
  customerId,
  customerName,
  emailConsent,
  smsConsent,
  consentUpdatedAt,
  anonymizedAt,
  canErase,
  isOwner,
}: Props) {
  const confirm = useConfirm();
  const [email, setEmail] = useState(emailConsent);
  const [sms, setSms] = useState(smsConsent);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  function handleSaveConsent() {
    setError(null);
    setSaved(false);
    startTransition(async () => {
      const res = await trySave(() => updateConsent(customerId, email, sms));
      if ("error" in res) setError(res.error);
      else { setSaved(true); setTimeout(() => setSaved(false), 2000); }
    });
  }

  function handleExport() {
    setError(null);
    startTransition(async () => {
      const res = await trySave(() => exportCustomerData(customerId));
      if ("error" in res) { setError(res.error); return; }
      const blob = new Blob([res.data], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `customer-${customerId.slice(0, 8)}-export.json`;
      a.click();
      URL.revokeObjectURL(url);
    });
  }

  async function handleAnonymize() {
    let reason = "";
    const ok = await confirm({
      title: `Erase the personal details of ${customerName}?`,
      description:
        "This removes their name, email and phone, and you can't undo it. Invoices are kept, because tax rules need them.",
      confirmLabel: "Erase personal details",
      destructive: true,
      input: { label: REASON_LABEL, onChange: (value) => (reason = value) },
    });
    if (!ok) return;
    setError(null);
    startTransition(async () => {
      const res = await trySave(() => anonymizeCustomer(customerId, reason));
      if ("error" in res) setError(res.error);
    });
  }

  async function handleHardDelete() {
    let reason = "";
    const ok = await confirm({
      title: `Delete ${customerName} and everything about them?`,
      description:
        "Their vehicles, bookings and reminders are deleted too. This only works if they have no invoices, and you can't undo it.",
      confirmLabel: "Delete everything",
      destructive: true,
      input: { label: REASON_LABEL, onChange: (value) => (reason = value) },
    });
    if (!ok) return;
    setError(null);
    startTransition(async () => {
      const res = await trySave(() => deleteCustomerHard(customerId, reason));
      if ("error" in res) setError(res.error);
    });
  }

  if (anonymizedAt) {
    return (
      <p className="flex items-center gap-2 text-sm text-ws-amber">
        <AlertTriangle className="h-4 w-4 flex-none" />
        Personal details erased on {new Date(anonymizedAt).toLocaleDateString("en-GB")}. Invoices are kept.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      <label className="flex items-center gap-2 text-sm text-ws-text-2 pointer-coarse:min-h-11">
        <input
          type="checkbox"
          checked={email}
          onChange={(e) => setEmail(e.target.checked)}
          className="h-4 w-4 accent-current"
        />
        Agreed to marketing by email
      </label>
      <label className="mb-1 flex items-center gap-2 text-sm text-ws-text-2 pointer-coarse:min-h-11">
        <input
          type="checkbox"
          checked={sms}
          onChange={(e) => setSms(e.target.checked)}
          className="h-4 w-4 accent-current"
        />
        Agreed to marketing by SMS
      </label>

      <p className="text-xs text-ws-text-3">
        {consentUpdatedAt
          ? `Last changed ${new Date(consentUpdatedAt).toLocaleDateString("en-GB")}`
          : "No date recorded for this choice"}
      </p>
      <p className="text-xs text-ws-text-3">
        This is for marketing only. Booking confirmations and MOT reminders are sent either way.
      </p>

      <Button size="sm" variant="outline" onClick={handleSaveConsent} loading={pending} className="mt-1 self-start">
        {saved ? "Saved" : "Save consent"}
      </Button>

      <div className="mt-2 flex flex-wrap items-center gap-3 border-t border-ws-border pt-3 text-sm">
        <button
          type="button"
          onClick={handleExport}
          disabled={pending}
          className="inline-flex items-center gap-1.5 text-ws-text-2 underline underline-offset-2 hover:text-ws-text disabled:opacity-50 pointer-coarse:min-h-11"
        >
          <Download className="h-3.5 w-3.5" />
          Export data
        </button>
        {canErase && (
          <button
            type="button"
            onClick={handleAnonymize}
            disabled={pending}
            className="inline-flex items-center gap-1.5 text-ws-amber underline underline-offset-2 hover:brightness-110 disabled:opacity-50 pointer-coarse:min-h-11"
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            Erase personal details
          </button>
        )}
        {isOwner && (
          <button
            type="button"
            onClick={handleHardDelete}
            disabled={pending}
            className="inline-flex items-center gap-1.5 text-ws-red underline underline-offset-2 hover:brightness-110 disabled:opacity-50 pointer-coarse:min-h-11"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete everything
          </button>
        )}
      </div>

      {error && <p role="alert" className="mt-2 text-xs text-ws-red">{error}</p>}
    </div>
  );
}
