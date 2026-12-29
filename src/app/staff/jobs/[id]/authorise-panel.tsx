"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { PenLine, Send, ShieldAlert, ShieldCheck } from "lucide-react";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { trySave } from "@/lib/try-save";
import { authorisedTotal, variationState, type AuthItemSnapshot } from "@/lib/work-auth-shared";
import { captureCounterSignature, requestReauthorisation } from "./auth-actions";

// Counter-signature sheet (#503 PR 2). Full-screen on the workshop tablet:
// itemised estimate → org T&Cs → canvas signature (pointer events, so
// finger/stylus/mouse all work). Exports a small PNG (canvas is capped at
// 600px wide) through the server action body.

function formatGBP(n: number): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);
}

export type ExistingAuth = {
  id: string;
  total: number;
  signedName: string | null;
  authorisedAt: string | null;
} | null;

export function AuthorisePanel({
  jobId,
  items,
  terms,
  customerName,
  existing,
  thresholdPct,
  pendingReauth,
}: {
  jobId: string;
  items: AuthItemSnapshot[];
  terms: string | null;
  customerName: string | null;
  existing: ExistingAuth;
  /** organizations.variation_threshold_pct — the warn tolerance. */
  thresholdPct: number;
  /** A live re-auth request is out with the customer. */
  pendingReauth: { requestedAt: string | null; total: number } | null;
}) {
  const [open, setOpen] = useState(false);
  const [signerName, setSignerName] = useState(customerName ?? "");
  const [busy, setBusy] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [auth, setAuth] = useState(existing);
  const [pending, setPending] = useState(pendingReauth);
  const [hasInk, setHasInk] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawing = useRef(false);

  const total = authorisedTotal(items);
  const variation = variationState(total, auth ? auth.total : null, thresholdPct);
  // A pending request covering the CURRENT total quiets the warning — the
  // ball is with the customer.
  const exceeds = variation.state === "exceeds" && !(pending && pending.total >= total);

  async function handleRequestReauth() {
    setRequesting(true);
    setError(null);
    setNotice(null);
    const res = await trySave(() => requestReauthorisation(jobId));
    setRequesting(false);
    if ("error" in res) return setError(res.error);
    setPending({ requestedAt: new Date().toISOString(), total: res.total });
    setNotice(`Re-authorisation request sent via ${res.channels.join(" + ")}.`);
  }

  // Plain 2D-canvas signature pad. Pointer events unify mouse/touch/stylus;
  // touch-action:none stops the screen scrolling mid-signature.
  function inkPoint(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = e.currentTarget;
    const r = canvas.getBoundingClientRect();
    return {
      ctx: canvas.getContext("2d")!,
      x: ((e.clientX - r.left) / r.width) * canvas.width,
      y: ((e.clientY - r.top) / r.height) * canvas.height,
    };
  }

  function startInk(e: React.PointerEvent<HTMLCanvasElement>) {
    drawing.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    const { ctx, x, y } = inkPoint(e);
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#111827";
    ctx.beginPath();
    ctx.moveTo(x, y);
  }

  function moveInk(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return;
    const { ctx, x, y } = inkPoint(e);
    ctx.lineTo(x, y);
    ctx.stroke();
    setHasInk(true);
  }

  function endInk() {
    drawing.current = false;
  }

  function close() {
    setOpen(false);
    setHasInk(false);
    setError(null);
  }

  function clearCanvas() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.getContext("2d")!.clearRect(0, 0, canvas.width, canvas.height);
    setHasInk(false);
  }

  async function handleSave() {
    const canvas = canvasRef.current;
    if (!canvas || !hasInk) return setError("Please sign in the box first.");
    setBusy(true);
    setError(null);
    const res = await trySave(() => captureCounterSignature(jobId, { signatureDataUrl: canvas.toDataURL("image/png"), signerName }));
    setBusy(false);
    if ("error" in res) return setError(res.error);
    setAuth({ id: res.authId, total: res.total, signedName: signerName || customerName, authorisedAt: new Date().toISOString() });
    close();
  }

  return (
    <section className="rounded-lg border p-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {exceeds ? (
            <ShieldAlert className="h-5 w-5 shrink-0 text-ws-amber" />
          ) : (
            <ShieldCheck className={`h-5 w-5 shrink-0 ${auth ? "text-ws-green" : "text-muted-foreground"}`} />
          )}
          <div>
            <h2 className="text-sm font-semibold">Work authorisation</h2>
            {auth ? (
              <p className="mt-0.5 text-xs text-muted-foreground">
                <span className="font-semibold text-ws-green">Authorised {formatGBP(auth.total)}</span>
                {auth.signedName && <> · {auth.signedName}</>}
                {auth.authorisedAt && (
                  <>
                    {" · signed "}
                    {new Date(auth.authorisedAt).toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                  </>
                )}
                {" · "}
                <Link href={`/staff/authorisations/${auth.id}`} className="underline underline-offset-2">
                  View record →
                </Link>
              </p>
            ) : (
              <p className="mt-0.5 text-xs text-muted-foreground">
                Not authorised — take a signature at the counter before starting work.
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {exceeds && (
            <Button variant="outline" size="sm" onClick={handleRequestReauth} loading={requesting}>
              <Send className="h-3.5 w-3.5" /> Request re-authorisation
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => setOpen(true)} disabled={items.length === 0}>
            <PenLine className="h-3.5 w-3.5" /> {auth ? "Re-sign at counter" : "Authorise work"}
          </Button>
        </div>
      </div>
      {exceeds && variation.state === "exceeds" && (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-ws-amber">
          The job now totals <span className="font-semibold tabular-nums">{formatGBP(variation.live)}</span> — that
          exceeds the authorised <span className="font-semibold tabular-nums">{formatGBP(variation.authorised)}</span> by{" "}
          {variation.overPct}% (your tolerance is {thresholdPct}%). Get the customer&apos;s OK before the extra work.
        </p>
      )}
      {pending && (
        <p className="text-xs text-muted-foreground">
          Re-authorisation for <span className="font-semibold tabular-nums">{formatGBP(pending.total)}</span> is with
          the customer
          {pending.requestedAt &&
            ` (sent ${new Date(pending.requestedAt).toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })})`}
          . You&apos;ll get a notification when they respond.
        </p>
      )}
      {notice && <p role="status" className="text-xs text-ws-green">{notice}</p>}
      {error && !open && <p role="alert" className="text-xs text-ws-red">{error}</p>}
      {items.length === 0 && !auth && (
        <p className="text-xs text-muted-foreground">Add the estimate items first — authorisation covers an itemised estimate.</p>
      )}

      <AlertDialog open={open} onOpenChange={(next) => !next && !busy && close()}>
        <AlertDialogContent className="staff dark flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl flex-col gap-4 overflow-y-auto p-4 sm:p-6">
            <div>
              <AlertDialogTitle>Authorise this work</AlertDialogTitle>
              <AlertDialogDescription className="mt-1">
                Please check the items below, read the terms, and sign to authorise.
              </AlertDialogDescription>
            </div>

            <div className="rounded-lg border overflow-hidden">
              <table className="w-full text-sm">
                <tbody>
                  {items.map((it, i) => (
                    <tr key={i} className="border-b last:border-b-0">
                      <td className="px-3 py-2">
                        {it.description}
                        <span className="ml-1.5 text-xs text-muted-foreground capitalize">· {it.type}</span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                        {it.quantity} × {formatGBP(it.unit_price)}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-muted/40 font-semibold">
                    <td className="px-3 py-2">Total (inc. VAT)</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatGBP(total)}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            {terms && (
              <div className="max-h-36 overflow-y-auto rounded-lg border bg-muted/20 p-3 text-xs whitespace-pre-wrap text-muted-foreground">
                {terms}
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <label htmlFor="signer-name" className="text-xs text-muted-foreground">Name of person authorising</label>
              <input
                id="signer-name"
                autoComplete="off"
                value={signerName}
                onChange={(e) => setSignerName(e.target.value)}
                placeholder="Customer name"
                className="w-full rounded-md border bg-transparent px-3 py-2 text-base md:text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span id="signature-label" className="text-xs text-muted-foreground">Signature (draw with a finger, pen or mouse)</span>
                <button type="button" onClick={clearCanvas} className="text-xs text-muted-foreground underline underline-offset-2 pointer-coarse:-my-3 pointer-coarse:min-h-11 pointer-coarse:px-2">
                  Clear
                </button>
              </div>
              <canvas
                ref={canvasRef}
                width={600}
                height={300}
                role="img"
                aria-labelledby="signature-label"
                onPointerDown={startInk}
                onPointerMove={moveInk}
                onPointerUp={endInk}
                onPointerCancel={endInk}
                className="w-full rounded-lg border bg-white"
                style={{ touchAction: "none" }}
              />
            </div>

            {error && <p role="alert" className="text-sm text-ws-red">{error}</p>}

            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" onClick={close} disabled={busy}>
                Cancel
              </Button>
              <Button onClick={handleSave} loading={busy} disabled={!hasInk}>
                Authorise {formatGBP(total)}
              </Button>
            </div>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
