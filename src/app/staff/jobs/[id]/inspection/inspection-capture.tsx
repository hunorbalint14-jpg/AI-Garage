"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Camera, Plus, Sparkles, Trash2, Wrench, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AiAssistMenu } from "@/components/staff/ai-assist-menu";
import { useConfirm } from "@/components/confirm-provider";
import { trySave } from "@/lib/try-save";
import { InspectionQuotePanel } from "./quote-panel";
import { InspectionSendPanel } from "./send-panel";
import {
  updateInspectionItem,
  addInspectionFinding,
  removeInspectionFinding,
  sweepRemainingGreen,
  completeInspection,
  prepareInspectionPhoto,
  attachInspectionMedia,
  removeInspectionMedia,
  generateInspectionSummaries,
  rewriteInspectionFinding,
  updateInspectionSummary,
  setInspectionVerdict,
} from "./actions";
import { VERDICTS, type Verdict } from "@/lib/pre-purchase";

// eVHC tech capture (#497 Phase 2). Phone-in-the-workshop surface: big touch
// targets, one-thumb RAG grading, autosave on every interaction. The speed
// trick is the default-green sweep — the tech only touches exceptions and one
// tap confirms the rest.

export type Rag = "green" | "amber" | "red" | "not_checked";

export type CaptureItem = {
  id: string;
  section: string;
  label: string;
  rag: Rag;
  note: string;
  /** Pre-purchase only: why it wasn't checked, and a rough cost to fix (as typed). */
  notCheckedReason: string;
  repairEstimate: string;
  customerSummary: string;
  suggestedRepair: string | null;
  suggestedPrice: number | null;
  outcome: "none" | "quoted" | "approved" | "declined";
  adhoc: boolean;
  media: { id: string; url: string; path: string }[];
};

type SaveResult = { error: string } | { success: true };

const RAG_OPTIONS: { value: Rag; label: string; on: string; off: string }[] = [
  { value: "green", label: "OK", on: "bg-green-500/25 text-ws-green border-green-500/50", off: "text-muted-foreground border-transparent" },
  { value: "amber", label: "Advise", on: "bg-amber-500/25 text-ws-amber border-amber-500/50", off: "text-muted-foreground border-transparent" },
  { value: "red", label: "Urgent", on: "bg-red-500/25 text-ws-red border-red-500/50", off: "text-muted-foreground border-transparent" },
];

// Downscale a photo to ≤1600px on the long edge before upload — workshop
// phone photos are 10MB+ raw and the report only needs screen resolution.
async function resizePhoto(file: File): Promise<{ blob: Blob; mime: string }> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size < 1.5 * 1024 * 1024) return { blob: file, mime: file.type };
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  return blob ? { blob, mime: "image/jpeg" } : { blob: file, mime: file.type };
}

export function InspectionCapture({
  jobId,
  inspectionId,
  status: statusProp,
  vehicleLine,
  customerName,
  initialItems,
  initialQuote,
  prePurchase,
  buyerOwnsCar,
  initialVerdict,
}: {
  jobId: string;
  inspectionId: string;
  status: string;
  vehicleLine: string;
  customerName: string;
  initialItems: CaptureItem[];
  initialQuote: { id: string; status: string } | null;
  prePurchase: boolean;
  /** Pre-purchase only: they bought it, so the repairs can be quoted. */
  buyerOwnsCar: boolean;
  initialVerdict: Verdict | null;
}) {
  const confirm = useConfirm();
  // Status lives in state: completing keeps the tech on this page (the review
  // card appears below) instead of a server round-trip + remount.
  const [status, setStatus] = useState(statusProp);
  const [items, setItems] = useState(initialItems);
  const [quote, setQuote] = useState(initialQuote);
  const [verdict, setVerdict] = useState(initialVerdict);
  // Items where the mechanic has tapped "Can't check" but not given a reason yet.
  const [skipping, setSkipping] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyItem, setBusyItem] = useState<string | null>(null);
  const [rewriting, setRewriting] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [, startTransition] = useTransition();
  const [completing, setCompleting] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newFinding, setNewFinding] = useState("");
  const [saving, setSaving] = useState(0);
  const [saved, setSaved] = useState(false);
  // Typed text the server doesn't have yet, by box. It stays here until a save
  // works, so a dropped connection never loses it.
  const unsent = useRef(new Map<string, () => Promise<SaveResult>>());
  const [hasUnsent, setHasUnsent] = useState(false);
  const typingTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const router = useRouter();

  const readOnly = status === "sent";
  const complete = status === "complete";

  const sections = useMemo(() => {
    const bySection = new Map<string, CaptureItem[]>();
    for (const it of items) {
      const arr = bySection.get(it.section) ?? [];
      arr.push(it);
      bySection.set(it.section, arr);
    }
    return [...bySection.entries()];
  }, [items]);

  const counts = useMemo(
    () => ({
      red: items.filter((i) => i.rag === "red").length,
      amber: items.filter((i) => i.rag === "amber").length,
      green: items.filter((i) => i.rag === "green").length,
      unchecked: items.filter((i) => i.rag === "not_checked" && !(prePurchase && i.notCheckedReason.trim())).length,
      cantCheck: prePurchase ? items.filter((i) => i.rag === "not_checked" && i.notCheckedReason.trim()).length : 0,
    }),
    [items, prePurchase],
  );

  const advisories = useMemo(() => items.filter((i) => i.rag === "amber" || i.rag === "red"), [items]);
  const missingSummaries = advisories.some((i) => !i.customerSummary.trim());

  function patchLocal(itemId: string, patch: Partial<CaptureItem>) {
    setItems((prev) => prev.map((i) => (i.id === itemId ? { ...i, ...patch } : i)));
  }

  function save(action: () => Promise<SaveResult>, onFail?: () => void) {
    setError(null);
    setSaving((n) => n + 1);
    startTransition(async () => {
      const result = await trySave(action);
      setSaving((n) => n - 1);
      setSaved(true);
      if ("error" in result) {
        onFail?.();
        setError(result.error);
      }
    });
  }

  function sendText() {
    clearTimeout(typingTimer.current);
    for (const [key, action] of [...unsent.current]) {
      unsent.current.delete(key);
      save(action, () => {
        // Newer text for the same box wins.
        if (!unsent.current.has(key)) unsent.current.set(key, action);
        setHasUnsent(true);
      });
    }
    setHasUnsent(false);
  }

  function queueText(key: string, action: () => Promise<SaveResult>) {
    unsent.current.set(key, action);
    setHasUnsent(true);
    clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(sendText, 800);
  }

  // Leaving within the app: send what's still waiting, and drop the browser's
  // copy of this page, or Back would show it as it was before any of this.
  const leave = useRef(() => {});
  useEffect(() => {
    leave.current = () => {
      sendText();
      if (saved || saving > 0) router.refresh();
    };
  });
  useEffect(() => () => leave.current(), []);

  // Leaving the app or closing the page.
  const unsaved = hasUnsent || saving > 0;
  useEffect(() => {
    if (!unsaved) return;
    const onHide = () => document.visibilityState === "hidden" && leave.current();
    const warn = (e: BeforeUnloadEvent) => {
      leave.current();
      e.preventDefault();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("beforeunload", warn);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("beforeunload", warn);
    };
  }, [unsaved]);

  function setRag(itemId: string, rag: Rag) {
    if (readOnly) return;
    const prev = items.find((i) => i.id === itemId)?.rag;
    patchLocal(itemId, { rag });
    save(() => updateInspectionItem(itemId, { rag }), () => patchLocal(itemId, { rag: prev }));
  }

  function cantCheck(item: CaptureItem) {
    setSkipping((prev) => new Set(prev).add(item.id));
    if (item.rag !== "not_checked") setRag(item.id, "not_checked");
  }

  function chooseVerdict(next: Verdict) {
    const prev = verdict;
    setVerdict(next);
    save(() => setInspectionVerdict(inspectionId, next), () => setVerdict(prev));
  }

  function setNote(itemId: string, note: string) {
    patchLocal(itemId, { note });
    queueText(`note:${itemId}`, () => updateInspectionItem(itemId, { note }));
  }

  function setReason(itemId: string, notCheckedReason: string) {
    patchLocal(itemId, { notCheckedReason });
    queueText(`reason:${itemId}`, () => updateInspectionItem(itemId, { notCheckedReason }));
  }

  function setEstimate(itemId: string, repairEstimate: string) {
    patchLocal(itemId, { repairEstimate });
    queueText(`estimate:${itemId}`, () =>
      updateInspectionItem(itemId, { repairEstimate: repairEstimate === "" ? null : Number(repairEstimate) }),
    );
  }

  async function addPhoto(itemId: string, file: File) {
    setBusyItem(itemId);
    setError(null);
    try {
      const { blob, mime } = await resizePhoto(file);
      const prep = await trySave(() => prepareInspectionPhoto(itemId, { mime, sizeBytes: blob.size }));
      if ("error" in prep) throw new Error(prep.error);
      const put = await fetch(prep.url, { method: "PUT", body: blob, headers: { "content-type": mime } }).catch(() => null);
      if (!put?.ok) throw new Error("Upload failed — check your connection and try again.");
      const attach = await trySave(() => attachInspectionMedia(itemId, { path: prep.path, mime, sizeBytes: blob.size }));
      if ("error" in attach) throw new Error(attach.error);
      setSaved(true);
      const objectUrl = URL.createObjectURL(blob);
      setItems((prev) =>
        prev.map((i) =>
          i.id === itemId ? { ...i, media: [...i.media, { id: attach.mediaId, url: objectUrl, path: prep.path }] } : i,
        ),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Photo upload failed.");
    } finally {
      setBusyItem(null);
    }
  }

  async function removePhoto(item: CaptureItem, mediaId: string) {
    const ok = await confirm({ title: `Delete this photo of ${item.label}?`, confirmLabel: "Delete photo", destructive: true });
    if (!ok) return;
    save(async () => {
      const result = await trySave(() => removeInspectionMedia(mediaId));
      if (!("error" in result)) {
        setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, media: i.media.filter((m) => m.id !== mediaId) } : i)));
      }
      return result;
    });
  }

  async function handleSweep() {
    setError(null);
    const result = await trySave(() => sweepRemainingGreen(inspectionId));
    if ("error" in result) {
      setError(result.error);
      return false;
    }
    setSaved(true);
    setItems((prev) => prev.map((i) => (i.rag === "not_checked" ? { ...i, rag: "green" } : i)));
    return true;
  }

  async function handleComplete() {
    sendText();
    setError(null);
    if (counts.unchecked > 0 && !prePurchase) {
      const ok = await confirm({
        title: `Mark ${counts.unchecked} unchecked item${counts.unchecked === 1 ? "" : "s"} as OK?`,
        description: "Everything you haven't graded will be recorded as checked and OK.",
        confirmLabel: "Mark OK & complete",
      });
      if (!ok) return;
      if (!(await handleSweep())) return;
    }
    setCompleting(true);
    const result = await trySave(() => completeInspection(inspectionId));
    setCompleting(false);
    if ("error" in result) return setError(result.error);
    // Stay on the page: the customer-wording review appears below. AI drafting
    // is opt-in — the "Write with AI" button and per-finding controls own it.
    setStatus("complete");
  }

  // Batch AI drafts for every amber/red finding still missing a summary.
  // Server falls back to the raw notes when AI is unavailable — the flow is
  // never blocked on Claude.
  async function handleGenerate() {
    setGenerating(true);
    setError(null);
    setNotice(null);
    const res = await trySave(() => generateInspectionSummaries(inspectionId));
    setGenerating(false);
    if ("error" in res) return setError(res.error);
    if (res.items.length > 0) {
      setItems((prev) =>
        prev.map((i) => {
          const p = res.items.find((x) => x.id === i.id);
          return p
            ? { ...i, customerSummary: p.customerSummary, suggestedRepair: p.suggestedRepair, suggestedPrice: p.suggestedPrice }
            : i;
        }),
      );
    }
    if (!res.aiUsed) {
      setNotice("AI is unavailable right now — summaries were taken from your notes. Give them a read before sending.");
    }
  }

  async function handleRewrite(itemId: string) {
    setRewriting(itemId);
    setError(null);
    const res = await trySave(() => rewriteInspectionFinding(itemId));
    setRewriting(null);
    if ("error" in res) return setError(res.error);
    patchLocal(itemId, {
      customerSummary: res.item.customerSummary,
      suggestedRepair: res.item.suggestedRepair,
      suggestedPrice: res.item.suggestedPrice,
    });
  }

  function setSummary(itemId: string, text: string) {
    patchLocal(itemId, { customerSummary: text });
    queueText(`summary:${itemId}`, () => updateInspectionSummary(itemId, text));
  }

  async function handleAddFinding() {
    const label = newFinding.trim();
    if (!label) return;
    setError(null);
    const result = await trySave(() => addInspectionFinding(inspectionId, { label }));
    if ("error" in result) return setError(result.error);
    setSaved(true);
    setItems((prev) => [
      ...prev,
      {
        id: result.itemId,
        section: "Other findings",
        label,
        rag: "amber",
        note: "",
        notCheckedReason: "",
        repairEstimate: "",
        customerSummary: "",
        suggestedRepair: null,
        suggestedPrice: null,
        outcome: "none",
        adhoc: true,
        media: [],
      },
    ]);
    setNewFinding("");
    setAdding(false);
  }

  async function removeFinding(item: CaptureItem) {
    const ok = await confirm({
      title: `Remove "${item.label}"?`,
      description: "Its note and photos go too.",
      confirmLabel: "Remove finding",
      destructive: true,
    });
    if (!ok) return;
    save(async () => {
      const result = await trySave(() => removeInspectionFinding(item.id));
      if (!("error" in result)) setItems((prev) => prev.filter((i) => i.id !== item.id));
      return result;
    });
  }

  const done = items.length - counts.unchecked;

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4">
      <div>
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-xl font-semibold">{prePurchase ? "Pre-purchase inspection" : "Health check"}</h1>
          <Link href={`/staff/jobs/${jobId}`} className="text-sm text-muted-foreground underline underline-offset-2">
            Job card →
          </Link>
        </div>
        {customerName && <p className="mt-1 text-sm text-muted-foreground">{customerName}</p>}
        {(complete || readOnly) && (
          <p className="mt-2 rounded-md border border-green-500/30 bg-green-500/10 px-3 py-2 text-sm text-ws-green">
            {readOnly ? "Report sent to the customer — read-only." : "Check complete. Review the customer wording below — grades and wording stay editable until the report is sent."}
          </p>
        )}
      </div>

      {/* Stays in view, so a failed save is seen where it happens. The negative
          top undoes the page's own padding, as on the job card. */}
      <div className="sticky -top-6 z-[5] -mx-6 border-b border-ws-border bg-ws-page px-6 py-2.5 sm:-top-14">
        <div className="flex items-center justify-between gap-3 text-sm">
          <span className="min-w-0 truncate font-medium">{vehicleLine}</span>
          <span className="flex shrink-0 gap-2 tabular-nums text-muted-foreground">
            <span role="status">{saving > 0 || (hasUnsent && !error) ? "Saving…" : error ? "" : saved ? "Saved" : ""}</span>
            {done} of {items.length} done
          </span>
        </div>
        {error && (
          <p role="alert" className="mt-1 text-sm text-ws-red">
            {error}{" "}
            {hasUnsent && (
              <button type="button" onClick={sendText} className="font-medium underline underline-offset-2 pointer-coarse:py-2">
                Save the text again
              </button>
            )}
          </p>
        )}
      </div>

      {sections.map(([section, sectionItems]) => (
        <section key={section} className="rounded-lg border">
          <h2 className="border-b px-4 py-2.5 text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">
            {section}
          </h2>
          <ul>
            {sectionItems.map((item) => {
              const expanded = item.rag === "amber" || item.rag === "red";
              const skipped = item.rag === "not_checked" && (skipping.has(item.id) || !!item.notCheckedReason);
              return (
                <li key={item.id} className="border-b px-4 py-3 last:border-b-0">
                  {/* Four buttons don't fit beside the label on a phone. */}
                  <div className={`flex justify-between gap-3 ${prePurchase ? "flex-col sm:flex-row sm:items-center" : "items-center"}`}>
                    <span className={`text-sm leading-snug ${item.rag === "not_checked" ? "" : "text-muted-foreground"}`}>
                      {item.label}
                      {item.adhoc && !readOnly && (
                        <button
                          type="button"
                          aria-label={`Remove ${item.label}`}
                          onClick={() => removeFinding(item)}
                          className="-my-3 ml-1 inline-grid size-9 place-items-center align-middle text-muted-foreground hover:text-ws-red pointer-coarse:size-11"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </span>
                    <div className="flex shrink-0 gap-1" role="group" aria-label={`${item.label} grade`}>
                      {RAG_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={item.rag === opt.value}
                          disabled={readOnly}
                          onClick={() => setRag(item.id, item.rag === opt.value ? "not_checked" : opt.value)}
                          className={`min-w-[58px] pointer-coarse:min-h-11 rounded-md border px-2 py-2 text-xs font-semibold transition-colors ${
                            item.rag === opt.value ? opt.on : opt.off
                          } ${readOnly ? "opacity-60" : "hover:border-current/40"}`}
                        >
                          {opt.label}
                        </button>
                      ))}
                      {prePurchase && (
                        <button
                          type="button"
                          aria-pressed={skipped}
                          disabled={readOnly}
                          onClick={() => cantCheck(item)}
                          className={`rounded-md border px-2 py-2 text-xs font-semibold transition-colors pointer-coarse:min-h-11 ${
                            skipped ? "border-current/40 bg-muted" : "border-transparent text-muted-foreground"
                          } ${readOnly ? "opacity-60" : "hover:border-current/40"}`}
                        >
                          Can&apos;t check
                        </button>
                      )}
                    </div>
                  </div>

                  {prePurchase && skipped && (
                    <input
                      value={item.notCheckedReason}
                      onChange={(e) => setReason(item.id, e.target.value)}
                      onBlur={sendText}
                      aria-label={`Why ${item.label} wasn't checked`}
                      placeholder="Why not? The buyer sees this, e.g. 'not fitted' or 'engine was already warm'"
                      disabled={readOnly}
                      maxLength={300}
                      className="mt-3 w-full rounded-md border bg-transparent px-3 py-2 text-base md:text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    />
                  )}

                  {expanded && (
                    <div className="mt-3 flex flex-col gap-2">
                      <textarea
                        value={item.note}
                        onChange={(e) => setNote(item.id, e.target.value)}
                        onBlur={sendText}
                        aria-label={`Note on ${item.label}`}
                        placeholder="Shorthand is fine — e.g. 'osf lower arm bush split'"
                        rows={2}
                        disabled={readOnly}
                        className="w-full rounded-md border bg-transparent px-3 py-2 text-base md:text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring resize-none"
                      />
                      {prePurchase && (
                        <label className="flex items-center gap-2 text-sm text-muted-foreground">
                          Rough cost to put right, inc VAT £
                          <input
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step="1"
                            value={item.repairEstimate}
                            onChange={(e) => setEstimate(item.id, e.target.value)}
                            onBlur={sendText}
                            placeholder="optional"
                            disabled={readOnly}
                            className="w-28 rounded-md border bg-transparent px-2 py-1.5 text-right text-sm tabular-nums text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                          />
                        </label>
                      )}
                      <div className="flex flex-wrap items-center gap-4">
                        {item.media.map((m) => (
                          <span key={m.id} className="relative">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={m.url} alt={`Photo of ${item.label}`} className="h-16 w-16 rounded-md border object-cover" />
                            {!readOnly && (
                              <button
                                type="button"
                                aria-label="Remove photo"
                                onClick={() => removePhoto(item, m.id)}
                                className="absolute -right-4 -top-4 grid size-9 place-items-center text-muted-foreground hover:text-ws-red"
                              >
                                <X className="size-5 rounded-full border bg-background p-0.5" />
                              </button>
                            )}
                          </span>
                        ))}
                        {!readOnly && (
                          <label
                            className={`relative flex h-16 w-16 cursor-pointer has-focus-visible:ring-1 has-focus-visible:ring-ring items-center justify-center rounded-md border border-dashed text-muted-foreground hover:text-foreground ${
                              busyItem === item.id ? "animate-pulse" : ""
                            }`}
                          >
                            <Camera className="h-5 w-5" />
                            <input
                              type="file"
                              accept="image/*"
                              capture="environment"
                              aria-label={`Add a photo of ${item.label}`}
                              className="sr-only"
                              disabled={busyItem === item.id}
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                e.target.value = "";
                                if (f) void addPhoto(item.id, f);
                              }}
                            />
                          </label>
                        )}
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      {!readOnly && (
        <div className="rounded-lg border border-dashed p-4">
          {adding ? (
            <div className="flex flex-col gap-2">
              <input
                autoFocus
                value={newFinding}
                onChange={(e) => setNewFinding(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleAddFinding()}
                aria-label="New finding"
                placeholder="Describe the finding — e.g. 'oil leak from rocker cover'"
                className="w-full rounded-md border bg-transparent px-3 py-2 text-base md:text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              />
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={handleAddFinding}>Add finding</Button>
                <Button size="sm" variant="outline" onClick={() => setAdding(false)}>Cancel</Button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="flex w-full items-center justify-center gap-2 py-1 text-sm text-muted-foreground hover:text-foreground"
            >
              <Plus className="h-4 w-4" /> Add a finding outside the checklist
            </button>
          )}
        </div>
      )}

      {notice && <p role="status" className="text-sm text-ws-amber">{notice}</p>}

      {/* Action card at the end of the checklist — the tech finishes at the
          bottom anyway, and the staff shell's mobile tab bar owns the fixed
          viewport bottom, so an in-flow card beats a fixed footer here. */}
      <div className="rounded-lg border px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs tabular-nums text-muted-foreground">
            <span className="text-ws-red font-semibold">{counts.red} red</span>
            {" · "}
            <span className="text-ws-amber font-semibold">{counts.amber} amber</span>
            {" · "}
            <span className="text-ws-green font-semibold">{counts.green} green</span>
            {counts.cantCheck > 0 && <> · {counts.cantCheck} couldn&apos;t check</>}
            {counts.unchecked > 0 && <> · {counts.unchecked} {prePurchase ? "to do" : "unchecked"}</>}
          </p>
          {!readOnly && (
            <div className="flex gap-2">
              {counts.unchecked > 0 && !prePurchase && (
                <Button variant="outline" size="sm" onClick={handleSweep}>
                  Everything else OK
                </Button>
              )}
              {!complete && (
                <Button size="sm" onClick={handleComplete} loading={completing}>
                  {prePurchase ? "Complete inspection" : "Complete check"}
                </Button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Customer wording review (Phase 3) — appears once the check is
          complete. Staff write the summaries; Claude helps only on request
          (batch "Write with AI" fills empty ones, per-finding controls do the
          rest). Everything stays editable until the report is sent. */}
      {(complete || readOnly) && (
        <section className="rounded-lg border">
          <div className="flex items-center justify-between gap-3 border-b px-4 py-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">
              Customer report wording
            </h2>
            {!readOnly && missingSummaries && !generating && (
              <Button variant="outline" size="sm" onClick={handleGenerate}>
                <Sparkles className="h-3.5 w-3.5" /> Write with AI
              </Button>
            )}
          </div>
          {generating && (
            <p className="animate-pulse border-b px-4 py-3 text-sm text-muted-foreground">
              Writing customer-friendly summaries…
            </p>
          )}
          {advisories.length === 0 ? (
            <p className="px-4 py-3 text-sm text-muted-foreground">
              {prePurchase ? "No problems found, so there's nothing to word." : "No advisories — the report will show a clean bill of health."}
            </p>
          ) : (
            <ul>
              {advisories.map((item) => (
                <li key={item.id} className="border-b px-4 py-3 last:border-b-0">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm font-medium leading-snug">{item.label}</span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      {item.outcome !== "none" && (
                        <span className="rounded-md border px-2 py-0.5 text-xs text-muted-foreground">On quote</span>
                      )}
                      <span
                        className={`rounded-md border px-2 py-0.5 text-xs font-semibold ${
                          item.rag === "red"
                            ? "border-red-500/50 bg-red-500/25 text-ws-red"
                            : "border-amber-500/50 bg-amber-500/25 text-ws-amber"
                        }`}
                      >
                        {item.rag === "red" ? "Urgent" : "Advise"}
                      </span>
                    </span>
                  </div>
                  {item.note && <p className="mt-1 text-xs text-muted-foreground">Tech note: {item.note}</p>}
                  <div className="mt-2 flex flex-col gap-2">
                    <textarea
                      value={item.customerSummary}
                      onChange={(e) => setSummary(item.id, e.target.value)}
                      onBlur={sendText}
                      aria-label={`Customer wording for ${item.label}`}
                      placeholder="Customer-friendly wording — what was found, why it matters, what you recommend"
                      rows={3}
                      disabled={readOnly || generating}
                      className="w-full rounded-md border bg-transparent px-3 py-2 text-base md:text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring resize-none"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {item.suggestedRepair ? (
                        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <Wrench className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            {item.suggestedRepair}
                            {item.suggestedPrice !== null && (
                              <span className="tabular-nums"> · £{item.suggestedPrice.toFixed(2)}</span>
                            )}
                          </span>
                        </p>
                      ) : (
                        <span />
                      )}
                      {!readOnly && (
                        <div className="flex flex-wrap items-center gap-1">
                          <AiAssistMenu
                            channel="generic"
                            getText={() => item.customerSummary}
                            onText={(t) => setSummary(item.id, t)}
                            disabled={generating || rewriting !== null}
                          />
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleRewrite(item.id)}
                            loading={rewriting === item.id}
                            disabled={generating || (rewriting !== null && rewriting !== item.id)}
                          >
                            <Sparkles className="h-3.5 w-3.5" /> Regenerate from note
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {prePurchase && (complete || readOnly) && (
        <section className="rounded-lg border">
          <h2 id="verdict-heading" className="border-b px-4 py-2.5 text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">
            Overall result
          </h2>
          <div role="radiogroup" aria-labelledby="verdict-heading" className="flex flex-col gap-3 px-4 py-3">
            {(Object.keys(VERDICTS) as Verdict[]).map((v) => (
              <label key={v} className="flex items-start gap-2.5 text-sm">
                <input
                  type="radio"
                  name="verdict"
                  checked={verdict === v}
                  onChange={() => chooseVerdict(v)}
                  disabled={readOnly}
                  className="mt-0.5 h-4 w-4 accent-current"
                />
                <span>
                  {VERDICTS[v].label}
                  <span className="block text-xs text-muted-foreground">The buyer reads: {VERDICTS[v].description}</span>
                </span>
              </label>
            ))}
          </div>
        </section>
      )}

      {/* Quote generation (Phase 4) — price up the advisories into a draft
          unified quote; the existing quote pipeline handles everything after. */}
      {(prePurchase ? buyerOwnsCar : complete || readOnly) && (
        <InspectionQuotePanel
          inspectionId={inspectionId}
          items={items}
          quote={quote}
          readOnly={readOnly && !prePurchase}
          onQuoted={(quoteId, itemIds) => {
            setQuote({ id: quoteId, status: "draft" });
            setItems((prev) => prev.map((i) => (itemIds.includes(i.id) ? { ...i, outcome: "quoted" } : i)));
          }}
        />
      )}

      {/* Send the customer report (Phase 5). Sending locks the check and
          flips a draft findings-quote to pending. */}
      {(complete || readOnly) && (
        <InspectionSendPanel
          inspectionId={inspectionId}
          status={status}
          items={items}
          hasQuote={!prePurchase && !!quote && quote.status !== "cancelled"}
          prePurchase={prePurchase}
          needsVerdict={prePurchase && !verdict}
          onSent={() => {
            setStatus("sent");
            setQuote((prev) => (prev && prev.status === "draft" ? { ...prev, status: "pending" } : prev));
          }}
        />
      )}
    </div>
  );
}
