"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Send, Save, Check, Video, Sparkles, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CustomerVehiclePicker } from "@/components/staff/customer-vehicle-picker";
import { AiAssistMenu } from "@/components/staff/ai-assist-menu";
import type { PickerCustomer } from "@/app/staff/customer-picker-actions";
import {
  prepareStandaloneQuoteUpload,
  createStandaloneQuote,
  sendFreshStandaloneQuote,
  type StandaloneQuoteItemInput,
} from "../actions";
import { suggestLabourTime } from "../../jobs/actions";
import { seedQuoteFromDiagnostic, type SeedFromDiagnosticResult } from "../ai-actions";
import { channelWords, DEFAULT_VAT_RATE } from "@/lib/quote-service-shared";
import { useConfirm } from "@/components/confirm-provider";
import { CustomerLink } from "../customer-link";
import { LineFields, QuoteTotals, inputClass, quoteTotals, type LineDraft } from "../line-fields";
import { labourPrefillPrice } from "@/lib/labour-rate";
import type { LabourSource } from "@/lib/labour-history";
import { LabourTimeOptions, bestLabourTime, type LabourTimes } from "@/components/staff/labour-time-options";
import { trySave } from "@/lib/try-save";

type Product = { id: string; name: string; unit_price: number; category: string };

type DraftItem = LineDraft & {
  product_id: string;
  // Set by "Estimate hours" and shown under the row, cleared on edit.
  times?: LabourTimes;
  /** Which suggestion the hours came from, null once they are typed in. */
  labour_source?: LabourSource | null;
};

const newDraftItem = (): DraftItem => ({
  description: "",
  type: "part",
  quantity: "1",
  unit_price: "0",
  product_id: "",
});

function formatGBP(n: number): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);
}

type Phase = "idle" | "uploading" | "sending" | "sent" | "error";

type Props = {
  products: Product[];
  defaultValidityDays: number;
  /** Labour charge-out rate (£/hr ex VAT): fills the price when a line becomes labour. */
  labourRate?: number | null;
  /** quotes_send: without it only "Save as draft" is offered (the action refuses a send). */
  canSend: boolean;
  vatRegistered: boolean;
};

/** "New quote" after sending gives an empty form by starting this one again. */
export function QuoteBuilder(props: Props) {
  const [round, setRound] = useState(0);
  return <QuoteForm key={round} {...props} onNew={() => setRound((n) => n + 1)} />;
}

function QuoteForm({
  products,
  defaultValidityDays,
  canSend,
  labourRate,
  vatRegistered,
  onNew,
}: Props & { onNew: () => void }) {
  const vatRate = vatRegistered ? DEFAULT_VAT_RATE : 0;
  const router = useRouter();
  const confirm = useConfirm();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const [selectedCustomer, setSelectedCustomer] = useState<PickerCustomer | null>(null);
  const [vehicleId, setVehicleId] = useState("");
  const customerId = selectedCustomer?.id ?? "";

  const [title, setTitle] = useState("");
  const [customerMessage, setCustomerMessage] = useState("");
  const [items, setItems] = useState<DraftItem[]>([newDraftItem()]);
  const [validityDays, setValidityDays] = useState(String(defaultValidityDays));

  // Optional video state
  const [videoPath, setVideoPath] = useState<string | null>(null);
  const [pendingQuoteId, setPendingQuoteId] = useState<string | null>(null);
  const [videoMime, setVideoMime] = useState<string | null>(null);
  const [videoSize, setVideoSize] = useState<number>(0);
  const [uploadPercent, setUploadPercent] = useState(0);

  const [customerUrl, setCustomerUrl] = useState<string | null>(null);
  const [sentBy, setSentBy] = useState<string[]>([]);

  // AI assist (Phase 9): per-row labour estimates + seed-from-diagnostic.
  const [estimatingIdx, setEstimatingIdx] = useState<number | null>(null);
  const [symptom, setSymptom] = useState("");
  const [seeding, setSeeding] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [diagnosis, setDiagnosis] = useState<Extract<SeedFromDiagnosticResult, { success: true }>["diagnosis"] | null>(null);

  const selectedVehicle = selectedCustomer?.vehicles.find((v) => v.id === vehicleId) ?? null;
  const vehicleDescription = selectedVehicle
    ? [selectedVehicle.year, selectedVehicle.make, selectedVehicle.model].filter(Boolean).join(" ") || undefined
    : undefined;

  function handleEstimate(idx: number) {
    const desc = items[idx]?.description.trim();
    if (!desc) {
      setAiError("Type a description for the labour line first.");
      return;
    }
    setAiError(null);
    setEstimatingIdx(idx);
    startTransition(async () => {
      const result = await trySave(() => suggestLabourTime(desc, selectedVehicle));
      setEstimatingIdx(null);
      if ("error" in result) {
        setAiError(result.error);
        return;
      }
      const best = bestLabourTime(result);
      updateItem(idx, {
        times: result,
        ...(best && { quantity: String(best.hours), labour_source: best.source }),
      });
    });
  }

  function handleSeedFromDiagnostic() {
    if (!symptom.trim()) {
      setAiError("Describe the symptom first.");
      return;
    }
    setAiError(null);
    setSeeding(true);
    startTransition(async () => {
      const result = await trySave(() => seedQuoteFromDiagnostic({
        symptom,
        vehicleDescription,
        vehicleReg: selectedVehicle?.registration ?? undefined,
      }));
      setSeeding(false);
      if ("error" in result) {
        setAiError(result.error);
        return;
      }
      setDiagnosis(result.diagnosis);
      if (!title.trim()) setTitle(result.title);
      if (!customerMessage.trim()) setCustomerMessage(result.customerMessage);
      const seeded: DraftItem[] = result.items.map((it) => ({
        description: it.description,
        type: it.type,
        quantity: String(it.quantity),
        unit_price: String(it.unit_price),
        product_id: "",
        times: { garage: null, ai: { hours: it.quantity, note: it.note } },
        labour_source: "ai",
      }));
      setItems((prev) => {
        const nonEmpty = prev.filter((it) => it.description.trim());
        return nonEmpty.length ? [...nonEmpty, ...seeded] : seeded;
      });
    });
  }

  function updateItem(idx: number, patch: Partial<DraftItem>) {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  }
  function editLine(idx: number, patch: Partial<LineDraft>) {
    const more: Partial<DraftItem> = {};
    if (patch.description !== undefined) Object.assign(more, { product_id: "", times: undefined, labour_source: null });
    if (patch.quantity !== undefined) more.labour_source = null;
    if (patch.type) {
      const price = labourPrefillPrice(patch.type, items[idx].unit_price, labourRate);
      if (price !== null) more.unit_price = price;
    }
    updateItem(idx, { ...patch, ...more });
  }
  function pickProduct(idx: number, productId: string) {
    if (!productId) {
      updateItem(idx, { product_id: "" });
      return;
    }
    const p = products.find((x) => x.id === productId);
    if (!p) return;
    updateItem(idx, {
      product_id: productId,
      description: p.name,
      type: "part",
      unit_price: String(p.unit_price),
    });
  }
  function addItem() { setItems((prev) => [...prev, newDraftItem()]); }
  function removeItem(idx: number) { setItems((prev) => prev.filter((_, i) => i !== idx)); }

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    const ext = file.name.split(".").pop()?.toLowerCase() || "mp4";
    setVideoMime(file.type);
    setVideoSize(file.size);
    setUploadPercent(0);
    setPhase("uploading");

    startTransition(async () => {
      const prep = await trySave(() => prepareStandaloneQuoteUpload(file.type, file.size, ext));
      if ("error" in prep) {
        setError(prep.error);
        setPhase("error");
        return;
      }
      setVideoPath(prep.path);
      setPendingQuoteId(prep.quoteId);

      const xhr = new XMLHttpRequest();
      xhr.open("PUT", prep.uploadUrl, true);
      xhr.setRequestHeader("Content-Type", file.type);
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable) setUploadPercent(Math.round((ev.loaded / ev.total) * 100));
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          setUploadPercent(100);
          setPhase("idle");
        } else {
          setError(`Upload failed (HTTP ${xhr.status}).`);
          setPhase("error");
        }
      };
      xhr.onerror = () => {
        setError("Upload failed — check connection and retry.");
        setPhase("error");
      };
      xhr.send(file);
    });
  }

  function parseItems(): { ok: true; items: StandaloneQuoteItemInput[] } | { ok: false; error: string } {
    if (!customerId) return { ok: false, error: "Choose a customer first." };
    const parsed: StandaloneQuoteItemInput[] = items.map((it) => ({
      description: it.description.trim(),
      type: it.type,
      quantity: parseFloat(it.quantity),
      unit_price: parseFloat(it.unit_price),
      product_id: it.product_id || null,
      no_vat: it.no_vat,
      labour_source: it.labour_source,
    }));
    const bad = parsed.findIndex((it) => !it.description || !Number.isFinite(it.quantity) || it.quantity <= 0);
    if (bad >= 0) return { ok: false, error: `Item ${bad + 1} needs a description and a quantity.` };
    return { ok: true, items: parsed };
  }

  function commonArgs(itemsParsed: StandaloneQuoteItemInput[]) {
    const days = Number(validityDays);
    return {
      quoteId: pendingQuoteId ?? undefined,
      customerId,
      vehicleId: vehicleId || null,
      title: title.trim() || undefined,
      customerMessage: customerMessage.trim() || undefined,
      items: itemsParsed,
      videoPath: videoPath ?? undefined,
      videoMime: videoMime ?? undefined,
      videoSizeBytes: videoSize || undefined,
      expiresInDays: Number.isFinite(days) && days > 0 && days <= 365 ? days : undefined,
    };
  }

  function handleSaveDraft() {
    const parsed = parseItems();
    if (!parsed.ok) { setError(parsed.error); return; }
    setError(null);
    startTransition(async () => {
      const created = await trySave(() => createStandaloneQuote({ ...commonArgs(parsed.items), sendImmediately: false }));
      if ("error" in created) { setError(created.error); return; }
      router.push(`/staff/quotes/${created.quoteId}`);
    });
  }

  async function handleSendNow() {
    const parsed = parseItems();
    if (!parsed.ok) { setError(parsed.error); return; }
    if (!selectedCustomer?.email && !selectedCustomer?.phone) {
      setError("This customer has no email or phone. Add one on their record first.");
      return;
    }
    const { email, phone } = selectedCustomer;
    const total = formatGBP(quoteTotals(items, vatRate).total);
    const ok = await confirm({
      title: `Send this ${total} quote to ${selectedCustomer.full_name ?? "the customer"}?`,
      description: `It goes now by ${[email && `email to ${email}`, phone && `text to ${phone}`].filter(Boolean).join(" and by ")}.`,
      confirmLabel: "Send quote",
    });
    if (!ok) return;
    setError(null);
    setPhase("sending");
    startTransition(async () => {
      const created = await trySave(() => createStandaloneQuote({ ...commonArgs(parsed.items), sendImmediately: true }));
      if ("error" in created) {
        setError(created.error);
        setPhase("error");
        return;
      }
      if (!created.customerUrl) {
        setError("The quote is saved, but it has no link. Open it from the quotes list.");
        setPhase("error");
        return;
      }
      // Dispatch email + SMS now using the token captured in the URL.
      const url = new URL(created.customerUrl);
      const token = url.searchParams.get("t") ?? "";
      const sent = await trySave(() => sendFreshStandaloneQuote(created.quoteId, token));
      setSentBy("error" in sent ? [] : sent.channels);
      setCustomerUrl(created.customerUrl);
      setPhase("sent");
    });
  }

  if (phase === "sent" && customerUrl) {
    return (
      <section className="rounded-lg border p-5 flex flex-col gap-3">
        {sentBy.length > 0 ? (
          <p role="status" className="flex items-center gap-2 text-sm text-ws-green">
            <Check className="h-4 w-4" /> Quote sent by {channelWords(sentBy)}.
          </p>
        ) : (
          <p role="alert" className="text-sm text-ws-amber">
            The quote is saved, but the customer wasn&apos;t told: neither email nor text went. Send them this link yourself.
          </p>
        )}
        <CustomerLink url={customerUrl} />
        <div className="flex gap-2">
          <Button onClick={() => router.push("/staff/quotes")}>Back to quotes</Button>
          <Button variant="outline" onClick={onNew}>New quote</Button>
        </div>
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-5">
      {/* Customer + vehicle */}
      <div className="rounded-lg border p-4 flex flex-col gap-3">
        <h2 className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">Customer & vehicle</h2>
        <CustomerVehiclePicker
          disabled={pending}
          vehicleLabel="Vehicle (optional)"
          hideVehicleUntilCustomer
          onCustomerChange={setSelectedCustomer}
          onVehicleChange={setVehicleId}
        />
      </div>

      {/* AI assist — seed the quote from a described symptom */}
      <div className="rounded-lg border p-4 flex flex-col gap-3">
        <h2 className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3 flex items-center gap-2">
          <Sparkles className="h-4 w-4" /> AI assist
        </h2>
        <p className="text-xs text-muted-foreground">
          Describe the problem and AI drafts a title, a message and a labour line with estimated hours.
          You can change everything, and nothing is sent.
        </p>
        <div className="flex flex-col sm:flex-row gap-2">
          <Input
            aria-label="Symptom"
            placeholder="e.g. Grinding noise from front when braking"
            value={symptom}
            onChange={(e) => setSymptom(e.target.value)}
            disabled={pending || seeding}
          />
          <Button
            type="button"
            variant="outline"
            onClick={handleSeedFromDiagnostic}
            loading={seeding}
            disabled={pending}
            className="shrink-0"
          >
            <Sparkles className="mr-2 h-4 w-4" /> Write a draft
          </Button>
        </div>
        {diagnosis && (
          <div className="rounded-md border bg-muted/20 p-3 text-sm flex flex-col gap-1.5">
            <p className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">
              Likely causes ({diagnosis.urgency === "urgent" ? "urgent" : diagnosis.urgency === "soon" ? "see within 2 weeks" : "monitor"})
            </p>
            <ul className="list-disc pl-5">
              {diagnosis.likelyCauses.map((c, i) => (
                <li key={i}>
                  {c.cause} <span className="text-xs text-muted-foreground">({c.probability})</span>
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">
              Typical cost guide: {diagnosis.estimatedCost}. This is an AI suggestion, so check it before sending.
            </p>
          </div>
        )}
        {aiError && <p role="alert" className="text-sm text-ws-red">{aiError}</p>}
      </div>

      {/* Title + message */}
      <div className="rounded-lg border p-4 flex flex-col gap-3">
        <h2 className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">Quote details</h2>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="title" className="text-xs">Title (shown to customer)</Label>
          <Input
            id="title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Annual service + front brake pads"
            disabled={pending}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="customer-message" className="text-xs">Message to customer (optional)</Label>
            <AiAssistMenu
              channel="generic"
              getText={() => customerMessage}
              onText={setCustomerMessage}
              disabled={pending}
            />
          </div>
          <textarea
            id="customer-message"
            rows={3}
            value={customerMessage}
            onChange={(e) => setCustomerMessage(e.target.value)}
            placeholder="e.g. Includes all parts and labour. Vehicle drop-off any weekday morning."
            disabled={pending}
            className={inputClass + " resize-none"}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="validity-days" className="text-xs">Valid for (days)</Label>
          <Input
            id="validity-days"
            type="number"
            min="1"
            max="365"
            value={validityDays}
            onChange={(e) => setValidityDays(e.target.value)}
            disabled={pending}
            className="w-32"
          />
        </div>
      </div>

      {/* Optional video */}
      <div className="rounded-lg border p-4 flex flex-col gap-3">
        <h2 className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3 flex items-center gap-2">
          <Video className="h-4 w-4" /> Optional video
        </h2>
        {phase === "uploading" ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm">Uploading… {uploadPercent}%</p>
            <div className="h-2 w-full rounded bg-muted overflow-hidden">
              <div className="h-full bg-primary transition-all" style={{ width: `${uploadPercent}%` }} />
            </div>
          </div>
        ) : videoPath ? (
          <div className="flex items-center justify-between rounded-md border bg-ws-green-bg p-2 text-sm">
            <span className="text-ws-green">✓ Video uploaded</span>
            <button type="button" onClick={() => { setVideoPath(null); setPendingQuoteId(null); if (fileInputRef.current) fileInputRef.current.value = ""; }} className="text-xs underline text-muted-foreground">
              Remove
            </button>
          </div>
        ) : (
          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept="video/mp4,video/quicktime,video/webm,video/*"
              onChange={handleFile}
              disabled={pending}
              className="peer sr-only"
              id="quote-video-input"
            />
            <label htmlFor="quote-video-input" className="inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm cursor-pointer hover:bg-muted peer-focus-visible:ring-2 peer-focus-visible:ring-ring">
              <Video className="h-4 w-4" /> Record or choose a video (up to 80 MB)
            </label>
            <p className="text-xs text-muted-foreground mt-1">A quote works fine without one.</p>
          </div>
        )}
      </div>

      {/* Items */}
      <div className="rounded-lg border p-4 flex flex-col gap-3">
        <h2 className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">Items</h2>
        {items.map((it, idx) => (
          <div key={idx} className="rounded-md border p-3 flex flex-col gap-2 bg-muted/10">
            {products.length > 0 && (
              <select
                aria-label="Product"
                value={it.product_id}
                onChange={(e) => pickProduct(idx, e.target.value)}
                disabled={pending}
                className={inputClass}
              >
                <option value="">Not from the product list</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {formatGBP(p.unit_price)}
                  </option>
                ))}
              </select>
            )}
            <LineFields
              item={it}
              number={idx + 1}
              onChange={(patch) => editLine(idx, patch)}
              onRemove={items.length > 1 ? () => removeItem(idx) : undefined}
              vatRegistered={vatRegistered}
              disabled={pending}
            />
            {it.type === "labour" && (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => handleEstimate(idx)}
                  loading={estimatingIdx === idx}
                  disabled={pending || estimatingIdx !== null}
                >
                  <Zap className="mr-1 h-3.5 w-3.5" /> Estimate hours
                </Button>
                {it.times && (
                  <LabourTimeOptions
                    times={it.times}
                    source={it.labour_source ?? null}
                    onPick={(hours, source) => updateItem(idx, { quantity: String(hours), labour_source: source })}
                    disabled={pending}
                  />
                )}
              </div>
            )}
          </div>
        ))}
        <Button type="button" variant="outline" size="sm" onClick={addItem} disabled={pending} className="self-start">
          <Plus className="mr-1 h-4 w-4" /> Add item
        </Button>

        <QuoteTotals items={items} vatRate={vatRate} />
      </div>

      {/* Actions */}
      <div className="flex flex-wrap gap-2">
        {canSend && (
          <Button onClick={handleSendNow} disabled={pending || phase === "uploading"}>
            <Send className="mr-2 h-4 w-4" /> {phase === "sending" ? "Sending…" : "Send to customer"}
          </Button>
        )}
        <Button variant="outline" onClick={handleSaveDraft} disabled={pending || phase === "uploading"}>
          <Save className="mr-2 h-4 w-4" /> Save as draft
        </Button>
      </div>

      {error && <p role="alert" className="text-sm text-ws-red">{error}</p>}
    </section>
  );
}
