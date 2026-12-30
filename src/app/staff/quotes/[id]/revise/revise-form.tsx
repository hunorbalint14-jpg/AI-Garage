"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { channelWords } from "@/lib/quote-service-shared";
import { trySave } from "@/lib/try-save";
import { CustomerLink } from "../../customer-link";
import { LineFields, QuoteTotals, inputClass, type LineDraft } from "../../line-fields";
import { reviseQuote, updateQuoteDraft, type StandaloneQuoteItemInput, type QuoteNotifyChannel } from "../../actions";

type DraftItem = LineDraft & {
  product_id: string;
  /** Cleared when the hours are changed by hand. */
  labour_source?: "garage" | "ai" | null;
  inspection_item_id?: string | null;
};

const newDraftItem = (): DraftItem => ({
  description: "",
  type: "part",
  quantity: "1",
  unit_price: "0",
  product_id: "",
});

export function ReviseForm({
  quoteId,
  isDraft,
  initialTitle,
  initialDescription,
  initialCustomerMessage,
  initialItems,
  customerName,
  hasEmail,
  hasPhone,
  vatRate,
}: {
  quoteId: string;
  /** Not sent yet: saves the changes and tells nobody. */
  isDraft: boolean;
  initialTitle: string;
  initialDescription: string;
  initialCustomerMessage: string;
  initialItems: { description: string; type: "part" | "labour" | "other"; quantity: number; unit_price: number; product_id: string | null; no_vat: boolean; labour_source: "garage" | "ai" | null; inspection_item_id: string | null }[];
  customerName: string | null;
  hasEmail: boolean;
  hasPhone: boolean;
  /** 0 for a garage that isn't VAT registered. */
  vatRate: number;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [sentInfo, setSentInfo] = useState<{ channels: string[]; url: string } | null>(null);

  const [title, setTitle] = useState(initialTitle);
  const [description, setDescription] = useState(initialDescription);
  const [customerMessage, setCustomerMessage] = useState(initialCustomerMessage);
  const [revisionNote, setRevisionNote] = useState("");
  const [items, setItems] = useState<DraftItem[]>(
    initialItems.length
      ? initialItems.map((it) => ({
          description: it.description,
          type: it.type,
          quantity: String(it.quantity),
          unit_price: String(it.unit_price),
          product_id: it.product_id ?? "",
          no_vat: it.no_vat,
          labour_source: it.labour_source,
          inspection_item_id: it.inspection_item_id,
        }))
      : [newDraftItem()],
  );
  const [channels, setChannels] = useState<Record<QuoteNotifyChannel, boolean>>({
    email: hasEmail,
    sms: hasPhone,
    whatsapp: false,
  });

  function updateItem(idx: number, patch: Partial<DraftItem>) {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  }
  function addItem() {
    setItems((prev) => [...prev, newDraftItem()]);
  }
  function removeItem(idx: number) {
    setItems((prev) => prev.filter((_, i) => i !== idx));
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const payload: StandaloneQuoteItemInput[] = items.map((it) => ({
      description: it.description,
      type: it.type,
      quantity: parseFloat(it.quantity) || 0,
      unit_price: parseFloat(it.unit_price) || 0,
      product_id: it.product_id || null,
      no_vat: it.no_vat,
      labour_source: it.labour_source,
      inspection_item_id: it.inspection_item_id,
    }));
    if (isDraft) {
      startTransition(async () => {
        const result = await trySave(() => updateQuoteDraft({ quoteId, title, description, customerMessage, items: payload }));
        if ("error" in result) setError(result.error);
        else router.push(`/staff/quotes/${quoteId}`);
      });
      return;
    }
    if (!revisionNote.trim()) {
      setError("Say what changed. The customer sees this note.");
      return;
    }
    const selected = (Object.keys(channels) as QuoteNotifyChannel[]).filter((c) => channels[c]);
    if (selected.length === 0) {
      setError("Choose how to tell the customer.");
      return;
    }
    startTransition(async () => {
      const result = await trySave(() => reviseQuote({
        quoteId,
        title,
        description,
        customerMessage,
        items: payload,
        revisionNote,
        channels: selected,
      }));
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setSentInfo({ channels: result.channels, url: result.customerUrl });
    });
  }

  if (sentInfo) {
    return (
      <div className="rounded-lg border p-4 flex flex-col gap-3">
        {sentInfo.channels.length > 0 ? (
          <p role="status" className="text-sm text-ws-green">
            New version sent by {channelWords(sentInfo.channels)}.
          </p>
        ) : (
          <p role="alert" className="text-sm text-ws-amber">
            The new version is saved and the old link no longer works, but the customer wasn&apos;t told.
            Send them this link yourself.
          </p>
        )}
        <CustomerLink url={sentInfo.url} />
        <div>
          <Button variant="outline" onClick={() => router.push(`/staff/quotes/${quoteId}`)}>
            Back to quote
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="title">Title</Label>
        <input
          id="title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          disabled={pending}
          className={inputClass}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="customerMessage">Message to customer</Label>
        <textarea
          id="customerMessage"
          rows={3}
          value={customerMessage}
          onChange={(e) => setCustomerMessage(e.target.value)}
          disabled={pending}
          className={inputClass + " resize-none"}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="description">Staff notes (internal)</Label>
        <textarea
          id="description"
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          disabled={pending}
          className={inputClass + " resize-none"}
        />
      </div>

      <section className="rounded-lg border p-4 flex flex-col gap-3">
        <h2 className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">Items</h2>
        {items.map((it, idx) => (
          <div key={idx} className="rounded-md border bg-muted/10 p-3">
            <LineFields
              item={it}
              number={idx + 1}
              onChange={(patch) => updateItem(idx, patch.quantity === undefined ? patch : { ...patch, labour_source: null })}
              onRemove={items.length > 1 ? () => removeItem(idx) : undefined}
              vatRegistered={vatRate > 0}
              disabled={pending}
            />
          </div>
        ))}
        <Button type="button" size="sm" variant="outline" onClick={addItem} disabled={pending} className="self-start">
          <Plus className="mr-1 h-3.5 w-3.5" /> Add item
        </Button>
        <QuoteTotals items={items} vatRate={vatRate} />
      </section>

      {!isDraft && (
        <>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="revisionNote">
              What changed? <span className="text-ws-red">*</span>
            </Label>
            <textarea
              id="revisionNote"
              rows={2}
              required
              placeholder="e.g. Added rear brake pads; removed wiper replacement as discussed"
              value={revisionNote}
              onChange={(e) => setRevisionNote(e.target.value)}
              disabled={pending}
              className={inputClass + " resize-none"}
            />
            <p className="text-xs text-muted-foreground">
              Shown to {customerName ?? "the customer"} on the updated quote and in the notification.
            </p>
          </div>

          <div className="flex flex-col gap-1.5">
            <p id="notify-by" className="text-sm font-medium">Tell the customer by</p>
            <div role="group" aria-labelledby="notify-by" className="flex flex-wrap gap-4 text-sm">
              <label className={`flex items-center gap-2 ${hasEmail ? "" : "opacity-50"}`}>
                <input
                  type="checkbox"
                  checked={channels.email}
                  disabled={pending || !hasEmail}
                  onChange={(e) => setChannels((c) => ({ ...c, email: e.target.checked }))}
                />
                Email{!hasEmail && " (no address)"}
              </label>
              <label className={`flex items-center gap-2 ${hasPhone ? "" : "opacity-50"}`}>
                <input
                  type="checkbox"
                  checked={channels.sms}
                  disabled={pending || !hasPhone}
                  onChange={(e) => setChannels((c) => ({ ...c, sms: e.target.checked }))}
                />
                Text{!hasPhone && " (no phone)"}
              </label>
              <label className={`flex items-center gap-2 ${hasPhone ? "" : "opacity-50"}`}>
                <input
                  type="checkbox"
                  checked={channels.whatsapp}
                  disabled={pending || !hasPhone}
                  onChange={(e) => setChannels((c) => ({ ...c, whatsapp: e.target.checked }))}
                />
                WhatsApp{!hasPhone && " (no phone)"}
              </label>
            </div>
          </div>
        </>
      )}

      {error && <p role="alert" className="text-sm text-ws-red">{error}</p>}

      <div className="flex gap-2">
        <Button type="submit" loading={pending}>
          {isDraft ? "Save draft" : <><Send className="mr-2 h-4 w-4" /> Send new version</>}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() => router.push(`/staff/quotes/${quoteId}`)}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}
