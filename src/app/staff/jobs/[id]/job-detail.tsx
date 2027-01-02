"use client";

import Link from "next/link";
import { Phone, Zap } from "lucide-react";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { addJobItem, completeJob, reopenJob, deleteJob, updateJob, sendReviewRequest, suggestLabourTime } from "../actions";
import { createInvoiceFromJob, sendInvoice } from "../../invoices/actions";
import { VoiceNotes } from "./voice-notes";
import { trySave } from "@/lib/try-save";
import { ItemRow } from "./item-row";
import { PartsSuggest } from "./parts-suggest";
import { QuoteBuilder } from "./quote-builder";
import { QuoteList, type QuoteSummary } from "./quote-list";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useConfirm } from "@/components/confirm-provider";
import { PhoneLink } from "@/components/phone-link";
import { Plate, WorkshopBadge, type WorkshopTone } from "@/components/staff/workshop";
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
  collectsCar,
  labourRate,
  vatRegistered,
  children,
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
  /** The car on the job is this customer's, and it came to the garage. */
  collectsCar: boolean;
  /** Labour charge-out rate (£/hr ex VAT): fills the price when a line becomes labour. */
  labourRate: number | null;
  vatRegistered: boolean;
  /** The cards between the description and the quotes. */
  children: React.ReactNode;
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const [pending, startTransition] = useTransition();
  const [suggestPending, startSuggest] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [mainError, setMainError] = useState<string | null>(null);
  const [readyNote, setReadyNote] = useState<{ text: string; failed: boolean } | null>(null);
  const [itemError, setItemError] = useState<string | null>(null);
  const [reviewSuccess, setReviewSuccess] = useState<string | null>(null);
  const detailsForm = useRef<HTMLFormElement>(null);
  const detailsTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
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
  const canEmailInvoice = !!job.customer?.email;

  const labourTotal = items.filter((i) => i.type === "labour").reduce((sum, i) => sum + i.quantity * i.unit_price, 0);
  const partsTotal = items.filter((i) => i.type === "part").reduce((sum, i) => sum + i.quantity * i.unit_price, 0);
  const otherTotal = items.filter((i) => i.type === "other").reduce((sum, i) => sum + i.quantity * i.unit_price, 0);
  const subtotal = labourTotal + partsTotal + otherTotal;

  function handleAddItem(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setItemError(null);
    const form = e.currentTarget;
    const formData = new FormData(form);
    startTransition(async () => {
      const result = await trySave(() => addJobItem(job.id, formData));
      if ("error" in result) {
        setItemError(result.error);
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
      const result = await trySave(() => suggestLabourTime(itemDesc.trim(), job.vehicle));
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

  // Runs after a pause in typing, when the reader leaves a changed field, and
  // from the button. A phone doesn't leave the field when a link is tapped.
  function saveDetails() {
    clearTimeout(detailsTimer.current);
    if (!isOpen || !detailsForm.current) return;
    const formData = new FormData(detailsForm.current);
    startDetailsSave(async () => {
      const result = await trySave(() => updateJob(job.id, formData));
      setDetailsSaved("error" in result ? { error: result.error } : "saved");
    });
  }

  async function handleComplete() {
    const channels = collectsCar ? [job.customer?.email && "email", job.customer?.phone && "text"].filter(Boolean) : [];
    const name = job.customer?.full_name ?? "the customer";
    let tell = channels.length > 0;
    const ok = await confirm({
      title: job.vehicle ? `Mark the job for ${job.vehicle.registration} complete?` : "Mark this job complete?",
      description: "No further items can be added once the job is complete.",
      confirmLabel: "Mark complete",
      ...(tell && {
        checkbox: { label: `Tell ${name} by ${channels.join(" and ")} that the car is ready to collect`, onChange: (checked: boolean) => (tell = checked) },
      }),
    });
    if (!ok) return;
    clearTimeout(detailsTimer.current);
    setMainError(null);
    setReadyNote(null);
    const details = detailsForm.current ? new FormData(detailsForm.current) : undefined;
    startTransition(async () => {
      const result = await trySave(() => completeJob(job.id, details, tell));
      if ("error" in result) setMainError(result.error);
      else if (tell) {
        const { told, notTold } = result;
        setReadyNote({
          text: [
            told.length ? `We told ${name} by ${told.join(" and ")} that the car is ready.` : `The job is complete, but ${name} hasn't been told. Call them instead.`,
            ...notTold,
          ].join(" "),
          failed: !told.length,
        });
      }
    });
  }

  function handleReopen() {
    setError(null);
    setReadyNote(null);
    startTransition(async () => {
      const result = await trySave(() => reopenJob(job.id));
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
      const result = await trySave(() => deleteJob(job.id));
      if ("error" in result) setError(result.error);
    });
  }

  function handleCreateInvoice() {
    const showError = canEmailInvoice ? setError : setMainError;
    showError(null);
    startTransition(async () => {
      const result = await trySave(() => createInvoiceFromJob(job.id));
      if ("error" in result) showError(result.error);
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
    setMainError(null);
    startTransition(async () => {
      const result = await trySave(() => createInvoiceFromJob(job.id));
      if ("error" in result) {
        setMainError(result.error);
        return;
      }
      const sendResult = await trySave(() => sendInvoice(result.invoiceId));
      if ("error" in sendResult) {
        setMainError(`Invoice created, but send failed: ${sendResult.error}`);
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
      const result = await trySave(() => sendReviewRequest(job.id));
      if ("error" in result) setError(result.error);
      else setReviewSuccess(`Review request sent via ${result.channels.join(" + ")}.`);
    });
  }

  const inputClass = "w-full rounded-md border border-black/20 dark:border-white/25 bg-transparent px-3 py-2 text-base md:text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50";

  return (
    <div className="flex flex-col gap-6">
      {/* Stays in view, so nobody works on the wrong car. The negative top undoes
          the page's own padding; the right padding clears the fixed help and
          bell buttons. */}
      <div className="sticky -top-6 z-[5] sm:-top-14 -mx-6 border-b border-ws-border bg-ws-page px-6 py-3 sm:pr-32 lg:-mx-8 lg:pl-8">
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="flex flex-col items-start gap-1 text-base font-semibold sm:flex-row sm:items-center sm:gap-2 sm:text-lg">
              {job.vehicle ? <Plate reg={job.vehicle.registration} className="text-sm" /> : "Job card"}
              <span className="max-w-full truncate empty:hidden">{[job.vehicle?.make, job.vehicle?.model].filter(Boolean).join(" ")}</span>
            </h1>
            <div className="mt-1 flex min-w-0 items-center gap-2 text-sm">
              <WorkshopBadge tone={STATUS_TONE[job.status] ?? "neutral"} className="shrink-0">
                {job.status}
              </WorkshopBadge>
              {job.high_voltage && (
                <span title="High voltage" className="shrink-0">
                  <Zap aria-hidden className="h-4 w-4 fill-amber-400 text-amber-500" />
                  <span className="sr-only">High voltage</span>
                </span>
              )}
              {job.customer && (
                <Link href={`/staff/customers/${job.customer.id}`} className="truncate underline">
                  {job.customer.full_name ?? "Unknown"}
                </Link>
              )}
            </div>
          </div>
          {job.customer?.phone && (
            <PhoneLink
              phone={job.customer.phone}
              aria-label={`Call ${job.customer.full_name ?? "the customer"} on ${job.customer.phone}`}
              className="flex h-10 shrink-0 items-center gap-2 rounded-md border px-3 text-sm"
            >
              <Phone aria-hidden className="h-4 w-4" />
              <span className="hidden sm:inline">{job.customer.phone}</span>
            </PhoneLink>
          )}
          {isOpen ? (
            <Button className="h-10" onClick={handleComplete} loading={pending}>
              Mark complete
            </Button>
          ) : !isInvoiced && canInvoice ? (
            <Button className="h-10" onClick={canEmailInvoice ? handleCreateAndSendInvoice : handleCreateInvoice} loading={pending}>
              {canEmailInvoice ? "Send invoice" : "Create invoice"}
            </Button>
          ) : null}
        </div>
        {mainError && (
          <p role="alert" className="mt-2 text-sm text-ws-red">
            {mainError}
          </p>
        )}
        {readyNote && (
          <p role={readyNote.failed ? "alert" : "status"} className={`mt-2 text-sm ${readyNote.failed ? "text-ws-red" : "text-ws-green"}`}>
            {readyNote.text}
          </p>
        )}
      </div>

      <p className="-mt-2 text-sm text-muted-foreground">
        Created {new Date(job.created_at).toLocaleDateString("en-GB")}
        {job.completed_at && ` · Completed ${new Date(job.completed_at).toLocaleDateString("en-GB")}`}
        {job.booking_id && (
          <>
            {" · "}
            <Link href={`/staff/bookings/${job.booking_id}`} className="underline">
              View booking
            </Link>
          </>
        )}
      </p>

      <form
        ref={detailsForm}
        onSubmit={(e) => {
          e.preventDefault();
          saveDetails();
        }}
        onInput={() => {
          setDetailsSaved(null);
          clearTimeout(detailsTimer.current);
          detailsTimer.current = setTimeout(saveDetails, 1000);
        }}
        onBlur={(e) => {
          const field = e.target as HTMLElement;
          if ((field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && field.value !== field.defaultValue) saveDetails();
        }}
        className="rounded-lg border p-4 flex flex-col gap-3">
        <h2 className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">Description & notes</h2>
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

      {children}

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

      <section className="rounded-lg border">
        <div className="flex items-center justify-between gap-3 p-4 border-b">
          <h2 className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">Items</h2>
          {isOpen && canOrderParts && items.some((it) => it.type === "part") && (
            <Link href={`/staff/purchase-orders?job=${job.id}`} className="text-sm text-primary underline">
              Order parts for this job
            </Link>
          )}
        </div>

        {items.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">No items yet.</p>
        ) : (
          <table className="block w-full text-sm sm:table">
            <thead className="hidden bg-muted/50 text-left sm:table-header-group">
              <tr>
                <th className="px-4 py-2 font-medium">Description</th>
                <th className="px-4 py-2 font-medium">Type</th>
                <th className="px-4 py-2 font-medium text-right">Qty</th>
                <th className="px-4 py-2 font-medium text-right">Unit £</th>
                <th className="px-4 py-2 font-medium text-right">Total</th>
                {isOpen && <th className="px-4 py-2" />}
              </tr>
            </thead>
            <tbody className="block sm:table-row-group">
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
                />
              ))}
            </tbody>
            <tfoot className="block border-t bg-muted/30 py-2 text-sm sm:table-footer-group">
              {labourTotal > 0 && (
                <tr className="flex justify-between sm:table-row sm:border-t">
                  <td colSpan={4} className="px-4 py-1.5 text-right text-muted-foreground">Labour</td>
                  <td className="px-4 py-1.5 text-right tabular-nums">{formatGBP(labourTotal)}</td>
                  {isOpen && <td className="hidden sm:table-cell" />}
                </tr>
              )}
              {partsTotal > 0 && (
                <tr className="flex justify-between sm:table-row">
                  <td colSpan={4} className="px-4 py-1.5 text-right text-muted-foreground">Parts</td>
                  <td className="px-4 py-1.5 text-right tabular-nums">{formatGBP(partsTotal)}</td>
                  {isOpen && <td className="hidden sm:table-cell" />}
                </tr>
              )}
              {otherTotal > 0 && (
                <tr className="flex justify-between sm:table-row">
                  <td colSpan={4} className="px-4 py-1.5 text-right text-muted-foreground">Other</td>
                  <td className="px-4 py-1.5 text-right tabular-nums">{formatGBP(otherTotal)}</td>
                  {isOpen && <td className="hidden sm:table-cell" />}
                </tr>
              )}
              <tr className="flex justify-between sm:table-row sm:border-t-2">
                <td colSpan={4} className="px-4 py-2 text-right font-semibold">Subtotal (ex. VAT)</td>
                <td className="px-4 py-2 text-right tabular-nums font-semibold">{formatGBP(subtotal)}</td>
                {isOpen && <td className="hidden sm:table-cell" />}
              </tr>
            </tfoot>
          </table>
        )}

        {isOpen && <PartsSuggest jobId={job.id} />}

        {isOpen && (
          <form onSubmit={handleAddItem} className="p-4 border-t flex flex-col gap-3 bg-muted/10">
            <h3 className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">Add item</h3>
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
                      className="text-xs text-primary underline disabled:opacity-50"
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
              <Button type="submit" variant="outline" loading={pending}>Add</Button>
            </div>
            {itemError && (
              <p role="alert" className="text-sm text-ws-red">
                {itemError}
              </p>
            )}
            <input type="hidden" name="labourSource" value={labourFrom ?? ""} />
            {labourError && <p role="alert" className="text-xs text-ws-red">{labourError}</p>}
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
        <h2 className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">More actions</h2>
        <div className="flex flex-wrap gap-2">
          {!isOpen && !isInvoiced && (
            <>
              {canInvoice && canEmailInvoice && (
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
        {reviewSuccess && <p role="status" className="text-sm text-ws-green">{reviewSuccess}</p>}
        {error && <p role="alert" className="text-sm text-ws-red">{error}</p>}
      </div>
    </div>
  );
}
