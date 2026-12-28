"use client";

import Link from "next/link";
import { Zap } from "lucide-react";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { addJobItem, removeJobItem, completeJob, reopenJob, deleteJob, updateJob, sendReviewRequest, suggestLabourTime } from "../actions";
import { createInvoiceFromJob, sendInvoice } from "../../invoices/actions";
import { VoiceNotes } from "./voice-notes";
import { ItemRow } from "./item-row";
import { PartsSuggest } from "./parts-suggest";
import { QuoteBuilder } from "./quote-builder";
import { QuoteList, type QuoteSummary } from "./quote-list";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useConfirm } from "@/components/confirm-provider";
import { WorkshopBadge, type WorkshopTone } from "@/components/staff/workshop";
import { serviceNetUnitPrice, vatRateFor, isVatTreatment } from "@/lib/vat";
import { labourPrefillPrice } from "@/lib/labour-rate";
import type { LabourSource } from "@/lib/labour-history";
import { LabourTimeOptions, bestLabourTime, type LabourTimes } from "@/components/staff/labour-time-options";

type Job = {
  id: string;
  status: string;
  description: string | null;
  notes: string | null;
  created_at: string;
  completed_at: string | null;
  booking_id: string | null;
  high_voltage: boolean;
  customer: { id: string; full_name: string | null; email: string | null; phone: string | null } | null;
  vehicle: { id: string; registration: string; make: string | null; model: string | null; year: number | null } | null;
};

type JobItem = {
  id: string;
  description: string;
  quantity: number;
  unit_price: number;
  type: string;
};

type Product = {
  id: string;
  name: string;
  unit_price: number;
  category: string;
};

type Service = {
  id: string;
  name: string;
  price: number | null;
  vat_included: boolean;
  vat_treatment: string;
  category: string;
};

const STATUS_TONE: Record<string, WorkshopTone> = {
  open: "blue",
  complete: "green",
  invoiced: "purple",
};

function formatGBP(n: number): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);
}

export function JobDetail({
  job,
  items,
  products,
  services,
  quotes,
  canSendQuotes,
  canOrderParts,
  canInvoice,
  canRequestReview,
  labourRate,
  vatRegistered,
}: {
  job: Job;
  items: JobItem[];
  products: Product[];
  services: Service[];
  quotes: QuoteSummary[];
  /** quotes_send: without it the quote builder only saves drafts. */
  canSendQuotes: boolean;
  canOrderParts: boolean;
  canInvoice: boolean;
  canRequestReview: boolean;
  /** Labour charge-out rate (£/hr ex VAT): fills the price when a line becomes labour. */
  labourRate: number | null;
  vatRegistered: boolean;
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const [pending, startTransition] = useTransition();
  const [suggestPending, startSuggest] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [reviewSuccess, setReviewSuccess] = useState<string | null>(null);
  const detailsForm = useRef<HTMLFormElement>(null);
  const [detailsSaving, startDetailsSave] = useTransition();
  const [detailsSaved, setDetailsSaved] = useState<"saved" | { error: string } | null>(null);

  // Controlled add-item form state
  const [itemDesc, setItemDesc] = useState("");
  const [itemType, setItemType] = useState("part");
  const [itemQty, setItemQty] = useState("1");
  const [itemUnitPrice, setItemUnitPrice] = useState("0");
  const [productId, setProductId] = useState("");
  const [serviceId, setServiceId] = useState("");
  const [labourTimes, setLabourTimes] = useState<LabourTimes | null>(null);
  const [labourFrom, setLabourFrom] = useState<LabourSource | null>(null);
  const [labourError, setLabourError] = useState<string | null>(null);

  function clearLabourTimes() {
    setLabourTimes(null);
    setLabourFrom(null);
    setLabourError(null);
  }

  function handleProductPick(id: string) {
    setProductId(id);
    if (!id) return;
    setServiceId(""); // a line is a product OR a service, not both
    const p = products.find((x) => x.id === id);
    if (!p) return;
    setItemDesc(p.name);
    setItemType("part");
    setItemUnitPrice(String(p.unit_price));
    clearLabourTimes();
  }

  function handleServicePick(id: string) {
    setServiceId(id);
    if (!id) return;
    setProductId("");
    const s = services.find((x) => x.id === id);
    if (!s) return;
    setItemDesc(s.name);
    setItemType("labour");
    // Line prices are ex-VAT (the invoice adds VAT on top), so a VAT-inclusive
    // catalogue price is backed out here — the total then matches the
    // advertised price. Mirrors the server conversion in addJobItem.
    const rate = vatRegistered ? vatRateFor(isVatTreatment(s.vat_treatment) ? s.vat_treatment : "standard") : 0;
    setItemUnitPrice(String(serviceNetUnitPrice(s.price ?? 0, s.vat_included, rate)));
    clearLabourTimes();
  }

  const isOpen = job.status === "open";
  const isInvoiced = job.status === "invoiced";

  const labourTotal = items.filter((i) => i.type === "labour").reduce((sum, i) => sum + i.quantity * i.unit_price, 0);
  const partsTotal = items.filter((i) => i.type === "part").reduce((sum, i) => sum + i.quantity * i.unit_price, 0);
  const otherTotal = items.filter((i) => i.type === "other").reduce((sum, i) => sum + i.quantity * i.unit_price, 0);
  const subtotal = labourTotal + partsTotal + otherTotal;

  function handleAddItem(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const form = e.currentTarget;
    const formData = new FormData(form);
    startTransition(async () => {
      const result = await addJobItem(job.id, formData);
      if ("error" in result) {
        setError(result.error);
      } else {
        form.reset();
        setItemDesc("");
        setItemType("part");
        setItemQty("1");
        setItemUnitPrice("0");
        setProductId("");
        setServiceId("");
        clearLabourTimes();
      }
    });
  }

  function handleSuggestLabour() {
    if (!itemDesc.trim()) return;
    clearLabourTimes();
    startSuggest(async () => {
      const result = await suggestLabourTime(itemDesc.trim(), job.vehicle);
      if ("error" in result) {
        setLabourError(result.error);
      } else {
        setLabourTimes(result);
        const best = bestLabourTime(result);
        if (best) {
          setItemQty(String(best.hours));
          setLabourFrom(best.source);
        }
      }
    });
  }

  function handleRemoveItem(itemId: string) {
    setError(null);
    startTransition(async () => {
      const result = await removeJobItem(job.id, itemId);
      if ("error" in result) setError(result.error);
    });
  }

  // Runs when the reader leaves a changed field, and from the button.
  function saveDetails() {
    if (!isOpen || !detailsForm.current) return;
    const formData = new FormData(detailsForm.current);
    startDetailsSave(async () => {
      const result = await updateJob(job.id, formData);
      setDetailsSaved("error" in result ? { error: result.error } : "saved");
    });
  }

  async function handleComplete() {
    const ok = await confirm({
      title: job.vehicle ? `Mark the job for ${job.vehicle.registration} complete?` : "Mark this job complete?",
      description: "No further items can be added once the job is complete.",
      confirmLabel: "Mark complete",
    });
    if (!ok) return;
    setError(null);
    const details = detailsForm.current ? new FormData(detailsForm.current) : undefined;
    startTransition(async () => {
      const result = await completeJob(job.id, details);
      if ("error" in result) setError(result.error);
    });
  }

  function handleReopen() {
    setError(null);
    startTransition(async () => {
      const result = await reopenJob(job.id);
      if ("error" in result) setError(result.error);
    });
  }

  async function handleDelete() {
    const ok = await confirm({
      title:
        job.customer?.full_name || job.vehicle
          ? `Delete the job for ${[job.customer?.full_name, job.vehicle?.registration].filter(Boolean).join(" — ")}?`
          : "Delete this job permanently?",
      description: "The job card and its items are removed permanently. This cannot be undone.",
      confirmLabel: "Delete job",
      destructive: true,
    });
    if (!ok) return;
    setError(null);
    startTransition(async () => {
      const result = await deleteJob(job.id);
      if ("error" in result) setError(result.error);
    });
  }

  function handleCreateInvoice() {
    setError(null);
    startTransition(async () => {
      const result = await createInvoiceFromJob(job.id);
      if ("error" in result) setError(result.error);
      else router.push(`/staff/invoices/${result.invoiceId}`);
    });
  }

  async function handleCreateAndSendInvoice() {
    const ok = await confirm({
      title: `Send this invoice to ${job.customer?.full_name ?? "the customer"}?`,
      description: `It goes to ${job.customer?.email} now, for ${formatGBP(subtotal)}${vatRegistered ? " before VAT" : ""} and before any discount or deposit. To check it first, choose "Create invoice (draft)".`,
      confirmLabel: "Send invoice",
    });
    if (!ok) return;
    setError(null);
    startTransition(async () => {
      const result = await createInvoiceFromJob(job.id);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      const sendResult = await sendInvoice(result.invoiceId);
      if ("error" in sendResult) {
        setError(`Invoice created, but send failed: ${sendResult.error}`);
        router.push(`/staff/invoices/${result.invoiceId}`);
        return;
      }
      router.push(`/staff/invoices/${result.invoiceId}`);
    });
  }

  function handleReviewRequest() {
    setReviewSuccess(null);
    setError(null);
    startTransition(async () => {
      const result = await sendReviewRequest(job.id);
      if ("error" in result) setError(result.error);
      else setReviewSuccess(`Review request sent via ${result.channels.join(" + ")}.`);
    });
  }

  const inputClass = "w-full rounded-md border border-black/20 dark:border-white/25 bg-transparent px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50";

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            Job card
            {job.high_voltage && (
              <span className="inline-flex items-center gap-1 rounded-full bg-ws-amber-bg px-2 py-0.5 text-xs font-medium text-ws-amber dark:bg-amber-950/40 dark:text-amber-300">
                <Zap className="h-3.5 w-3.5 fill-amber-400 text-amber-500" />
                High voltage
              </span>
            )}
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Created {new Date(job.created_at).toLocaleDateString("en-GB")}
            {job.completed_at && ` · Completed ${new Date(job.completed_at).toLocaleDateString("en-GB")}`}
          </p>
        </div>
        <WorkshopBadge tone={STATUS_TONE[job.status] ?? "neutral"} className="shrink-0 mt-1">
          {job.status}
        </WorkshopBadge>
      </div>

      <section className="rounded-lg border p-4">
        <h2 className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ws-text-3 mb-3">Customer & Vehicle</h2>
        <dl className="grid grid-cols-[140px_1fr] gap-y-1 text-sm">
          <dt className="text-muted-foreground">Customer</dt>
          <dd>
            {job.customer ? (
              <Link href={`/staff/customers/${job.customer.id}`} className="underline">
                {job.customer.full_name ?? "Unknown"}
              </Link>
            ) : "—"}
          </dd>
          <dt className="text-muted-foreground">Vehicle</dt>
          <dd>
            {job.vehicle ? (
              <span>
                <span className="font-mono">{job.vehicle.registration}</span>
                {(job.vehicle.make || job.vehicle.model) && (
                  <span className="text-muted-foreground"> — {[job.vehicle.year, job.vehicle.make, job.vehicle.model].filter(Boolean).join(" ")}</span>
                )}
              </span>
            ) : "—"}
          </dd>
        </dl>
      </section>

      {isOpen && <VoiceNotes jobId={job.id} />}

      {isOpen && (
        <QuoteBuilder
          jobId={job.id}
          products={products}
          canSend={canSendQuotes}
          labourRate={labourRate}
          vatRegistered={vatRegistered}
          vehicle={job.vehicle}
        />
      )}

      <QuoteList quotes={quotes} />

      <form
        ref={detailsForm}
        onSubmit={(e) => {
          e.preventDefault();
          saveDetails();
        }}
        onInput={() => setDetailsSaved(null)}
        onBlur={(e) => {
          const field = e.target as HTMLElement;
          if ((field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && field.value !== field.defaultValue) saveDetails();
        }}
        className="rounded-lg border p-4 flex flex-col gap-3">
        <h2 className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ws-text-3">Description & notes</h2>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="description">Job description</Label>
          <Input
            id="description"
            name="description"
            defaultValue={job.description ?? ""}
            placeholder="e.g. Annual service + brake pads"
            disabled={pending || !isOpen}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="notes">Notes</Label>
          <textarea
            id="notes"
            name="notes"
            rows={3}
            defaultValue={job.notes ?? ""}
            placeholder="Internal notes about the work"
            disabled={pending || !isOpen}
            className={inputClass + " resize-none"}
          />
        </div>
        {isOpen && (
          <div className="flex items-center gap-3">
            <Button type="submit" size="sm" variant="outline" disabled={pending || detailsSaving}>
              Save changes
            </Button>
            <p role="status" className="text-xs text-muted-foreground">
              {detailsSaving ? "Saving…" : detailsSaved === "saved" ? "Saved" : detailsSaved ? <span className="text-ws-red">{detailsSaved.error}</span> : null}
            </p>
          </div>
        )}
      </form>

      <section className="rounded-lg border">
        <div className="flex items-center justify-between gap-3 p-4 border-b">
          <h2 className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ws-text-3">Items</h2>
          {isOpen && canOrderParts && items.some((it) => it.type === "part") && (
            <Link href={`/staff/purchase-orders?job=${job.id}`} className="text-sm text-primary underline">
              Order parts for this job
            </Link>
          )}
        </div>

        {items.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">No items yet.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left">
              <tr>
                <th className="px-4 py-2 font-medium">Description</th>
                <th className="px-4 py-2 font-medium">Type</th>
                <th className="px-4 py-2 font-medium text-right">Qty</th>
                <th className="px-4 py-2 font-medium text-right">Unit £</th>
                <th className="px-4 py-2 font-medium text-right">Total</th>
                {isOpen && <th className="px-4 py-2" />}
              </tr>
            </thead>
            <tbody>
              {items.map((it) => (
                <ItemRow
                  key={it.id}
                  jobId={job.id}
                  itemId={it.id}
                  description={it.description}
                  type={it.type}
                  initialQuantity={it.quantity}
                  initialUnitPrice={it.unit_price}
                  editable={isOpen}
                  onRemove={() => handleRemoveItem(it.id)}
                  removePending={pending}
                />
              ))}
            </tbody>
            <tfoot className="bg-muted/30 text-sm">
              {labourTotal > 0 && (
                <tr className="border-t">
                  <td colSpan={4} className="px-4 py-1.5 text-right text-muted-foreground">Labour</td>
                  <td className="px-4 py-1.5 text-right tabular-nums">{formatGBP(labourTotal)}</td>
                  {isOpen && <td />}
                </tr>
              )}
              {partsTotal > 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-1.5 text-right text-muted-foreground">Parts</td>
                  <td className="px-4 py-1.5 text-right tabular-nums">{formatGBP(partsTotal)}</td>
                  {isOpen && <td />}
                </tr>
              )}
              {otherTotal > 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-1.5 text-right text-muted-foreground">Other</td>
                  <td className="px-4 py-1.5 text-right tabular-nums">{formatGBP(otherTotal)}</td>
                  {isOpen && <td />}
                </tr>
              )}
              <tr className="border-t-2">
                <td colSpan={4} className="px-4 py-2 text-right font-semibold">Subtotal (ex. VAT)</td>
                <td className="px-4 py-2 text-right tabular-nums font-semibold">{formatGBP(subtotal)}</td>
                {isOpen && <td />}
              </tr>
            </tfoot>
          </table>
        )}

        {isOpen && <PartsSuggest jobId={job.id} />}

        {isOpen && (
          <form onSubmit={handleAddItem} className="p-4 border-t flex flex-col gap-3 bg-muted/10">
            <h3 className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ws-text-3">Add item</h3>
            {/* Links the line to a catalogue product (decrements stock on complete)
                or a service (recognised by plan included-services allowances). */}
            <input type="hidden" name="productId" value={productId} />
            <input type="hidden" name="serviceId" value={serviceId} />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {products.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="product-pick" className="text-xs">Pick from products</Label>
                  <select
                    id="product-pick"
                    value={productId}
                    onChange={(e) => handleProductPick(e.target.value)}
                    disabled={pending}
                    className={inputClass}
                  >
                    <option value="">— Custom item / no product —</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} · {formatGBP(p.unit_price)}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {services.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="service-pick" className="text-xs">Pick from services</Label>
                  <select
                    id="service-pick"
                    value={serviceId}
                    onChange={(e) => handleServicePick(e.target.value)}
                    disabled={pending}
                    className={inputClass}
                  >
                    <option value="">— Custom item / no service —</option>
                    {services.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}{s.price != null ? ` · ${formatGBP(s.price)}` : ""}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_140px_100px_120px_auto] gap-2 items-end">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="description-new" className="text-xs">Description</Label>
                <Input
                  id="description-new"
                  name="description"
                  placeholder="e.g. Front brake pads"
                  required
                  disabled={pending}
                  value={itemDesc}
                  onChange={(e) => {
                    setItemDesc(e.target.value);
                    clearLabourTimes();
                    // Manual edit detaches from any picked product / service.
                    if (productId) setProductId("");
                    if (serviceId) setServiceId("");
                  }}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="type" className="text-xs">Type</Label>
                <select
                  id="type"
                  name="type"
                  value={itemType}
                  onChange={(e) => {
                    const price = labourPrefillPrice(e.target.value, itemUnitPrice, labourRate);
                    setItemType(e.target.value);
                    if (price !== null) setItemUnitPrice(price);
                    clearLabourTimes();
                  }}
                  disabled={pending}
                  className={inputClass}
                >
                  <option value="part">Part</option>
                  <option value="labour">Labour</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="quantity" className="text-xs">Qty / hrs</Label>
                  {/* A picked service has a fixed price, so hours would multiply it. */}
                  {itemType === "labour" && !serviceId && itemDesc.trim().length > 3 && (
                    <button
                      type="button"
                      onClick={handleSuggestLabour}
                      disabled={suggestPending}
                      className="text-[10px] text-primary underline disabled:opacity-50"
                    >
                      {suggestPending ? "…" : "Suggest"}
                    </button>
                  )}
                </div>
                <Input
                  id="quantity"
                  name="quantity"
                  type="number"
                  step="any"
                  min="0.01"
                  required
                  disabled={pending}
                  value={itemQty}
                  onChange={(e) => {
                    setItemQty(e.target.value);
                    setLabourFrom(null);
                  }}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="unitPrice" className="text-xs">Unit price (£)</Label>
                <Input
                  id="unitPrice"
                  name="unitPrice"
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  disabled={pending}
                  value={itemUnitPrice}
                  onFocus={(e) => {
                    if (itemUnitPrice === "0" || itemUnitPrice === "0.00") {
                      setItemUnitPrice("");
                      e.currentTarget.select();
                    }
                  }}
                  onChange={(e) => setItemUnitPrice(e.target.value)}
                  onBlur={() => {
                    if (itemUnitPrice === "") setItemUnitPrice("0");
                  }}
                />
              </div>
              <Button type="submit" loading={pending}>Add</Button>
            </div>
            <input type="hidden" name="labourSource" value={labourFrom ?? ""} />
            {labourError && <p className="text-xs text-ws-red">{labourError}</p>}
            {labourTimes && (
              <LabourTimeOptions
                times={labourTimes}
                source={labourFrom}
                onPick={(hours, source) => {
                  setItemQty(String(hours));
                  setLabourFrom(source);
                }}
                disabled={pending}
              />
            )}
          </form>
        )}
      </section>

      <div className="rounded-lg border p-4 flex flex-col gap-3">
        <h2 className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ws-text-3">Actions</h2>
        <div className="flex flex-wrap gap-2">
          {isOpen && (
            <Button onClick={handleComplete} disabled={pending}>
              Mark complete
            </Button>
          )}
          {!isOpen && !isInvoiced && (
            <>
              {canInvoice && job.customer?.email && (
                <Button onClick={handleCreateAndSendInvoice} loading={pending}>
                  Create & send invoice
                </Button>
              )}
              {canInvoice && (
                <Button variant="outline" onClick={handleCreateInvoice} disabled={pending}>
                  Create invoice (draft)
                </Button>
              )}
              {canRequestReview && (
                <Button variant="outline" onClick={handleReviewRequest} disabled={pending}>
                  Request Google review
                </Button>
              )}
              <Button variant="outline" onClick={handleReopen} disabled={pending}>
                Reopen job
              </Button>
            </>
          )}
          {isInvoiced && canRequestReview && (
            <Button variant="outline" onClick={handleReviewRequest} disabled={pending}>
              Request Google review
            </Button>
          )}
          {!isInvoiced && (
            <Button variant="destructive" onClick={handleDelete} disabled={pending}>
              Delete job
            </Button>
          )}
        </div>
        {reviewSuccess && <p className="text-sm text-ws-green">{reviewSuccess}</p>}
        {error && <p className="text-sm text-ws-red">{error}</p>}
      </div>
    </div>
  );
}
