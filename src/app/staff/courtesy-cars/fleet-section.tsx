"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/confirm-provider";
import { PageHeader } from "@/components/staff/page-header";
import { CustomerVehiclePicker } from "@/components/staff/customer-vehicle-picker";
import {
  addCourtesyCar,
  setCourtesyCarActive,
  checkOutCourtesyCar,
  prepareLoanPhotoUploads,
  attachLoanPhotos,
  prepareLoanSignatureUpload,
  attachLoanSignature,
} from "./actions";
import { dvlaLookup } from "@/app/staff/customers/actions";
import {
  INPUT_CLASS,
  SECTION_LABEL_CLASS,
  PlateChip,
  FuelChipPicker,
  fmtDateTime,
  fuelLabel,
  useClientNow,
} from "./courtesy-ui";
import type { DamageMarker } from "@/lib/courtesy-damage";
import { DamageMap } from "./damage-map";
import type { LoanView } from "./loans-section";

// Mint signed URLs, raw-PUT each file, then attach the verified paths.
// Exported for the return flow in loans-section.
export async function uploadLoanPhotos(
  loanId: string,
  direction: "out" | "in",
  files: File[],
): Promise<string | null> {
  if (files.length === 0) return null;
  const prep = await prepareLoanPhotoUploads(
    loanId,
    direction,
    files.map((f) => ({
      mime: f.type,
      size: f.size,
      ext: f.name.split(".").pop() ?? "jpg",
    })),
  );
  if ("error" in prep) return prep.error;

  for (let i = 0; i < prep.uploads.length; i++) {
    const res = await fetch(prep.uploads[i].url, {
      method: "PUT",
      headers: { "Content-Type": files[i].type },
      body: files[i],
    }).catch(() => null);
    if (!res?.ok) return "The photos didn't upload. Check your connection and try again.";
  }
  const attach = await attachLoanPhotos(loanId, direction, prep.uploads.map((u) => u.path));
  return "error" in attach ? attach.error : null;
}

// Export the drawn signature as a PNG, mint a signed URL, PUT it, attach the path.
async function uploadLoanSignature(loanId: string, canvas: HTMLCanvasElement): Promise<string | null> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) return "Could not capture the signature.";
  const prep = await prepareLoanSignatureUpload(loanId);
  if ("error" in prep) return prep.error;
  const res = await fetch(prep.url, {
    method: "PUT",
    headers: { "Content-Type": "image/png" },
    body: blob,
  }).catch(() => null);
  if (!res?.ok) return "The signature didn't upload. Check your connection and try again.";
  const attach = await attachLoanSignature(loanId, prep.path);
  return "error" in attach ? attach.error : null;
}

// Reset the canvas to a crisp, white, blank pad. Sizing the backing store to
// the element box × DPR keeps strokes sharp on tablets; re-running it (on clear)
// also wipes the bitmap since setting canvas.width resets it.
function resetSignatureCanvas(canvas: HTMLCanvasElement): void {
  const ratio = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  if (rect.width === 0) return;
  canvas.width = Math.round(rect.width * ratio);
  canvas.height = Math.round(rect.height * ratio);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, rect.width, rect.height);
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = "#111827";
}

// Hand-rolled signature pad (pointer events, no dependency). The parent owns the
// canvas ref so it can toBlob() on submit; onInkChange reports whether anything
// has been drawn so the upload is skipped for an untouched pad.
function SignaturePad({
  canvasRef,
  onInkChange,
  disabled,
}: {
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  onInkChange: (hasInk: boolean) => void;
  disabled?: boolean;
}) {
  const drawing = useRef(false);
  const inked = useRef(false);

  useEffect(() => {
    if (canvasRef.current) resetSignatureCanvas(canvasRef.current);
  }, [canvasRef]);

  function point(e: React.PointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function start(e: React.PointerEvent<HTMLCanvasElement>) {
    if (disabled) return;
    const ctx = e.currentTarget.getContext("2d");
    if (!ctx) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    const { x, y } = point(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
  }

  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return;
    const ctx = e.currentTarget.getContext("2d");
    if (!ctx) return;
    const { x, y } = point(e);
    ctx.lineTo(x, y);
    ctx.stroke();
    if (!inked.current) {
      inked.current = true;
      onInkChange(true);
    }
  }

  function stop() {
    drawing.current = false;
  }

  function clear() {
    if (canvasRef.current) resetSignatureCanvas(canvasRef.current);
    inked.current = false;
    onInkChange(false);
  }

  return (
    <div className="mt-1">
      <canvas
        ref={canvasRef}
        className="block h-[140px] w-full rounded-[8px] border border-ws-border bg-white"
        style={{ touchAction: "none" }}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={stop}
        onPointerLeave={stop}
        onPointerCancel={stop}
      />
      <button
        type="button"
        onClick={clear}
        disabled={disabled}
        className="mt-1 text-xs text-ws-text-2 underline transition-colors hover:text-ws-text disabled:opacity-50"
      >
        Clear signature
      </button>
    </div>
  );
}

export type OpenJobView = { id: string; customerId: string; label: string };

export type CourtesyCarView = {
  id: string;
  registration: string;
  make: string | null;
  model: string | null;
  notes: string | null;
  active: boolean;
};

const DAY_MS = 864e5;
/** 2 days of history, today, 4 days ahead — the diary's fixed 7-day window. */
const WINDOW_DAYS = 7;
const TODAY_INDEX = 2;

const GHOST_BUTTON_CLASS =
  "inline-flex flex-none items-center justify-center whitespace-nowrap rounded-[8px] text-ws-text-2 transition-colors hover:bg-ws-hover hover:text-ws-text disabled:opacity-50";
const MICRO_LABEL_CLASS =
  "text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3";

type BarTone = "amber" | "red" | "green";

const BAR_TONES: Record<BarTone, string> = {
  amber: "bg-ws-amber-bg border-ws-amber-border text-ws-amber",
  red: "bg-ws-red-bg border-ws-red-border text-ws-red",
  green: "bg-ws-green-bg border-ws-green-border text-ws-green",
};

type Bar = { key: string; left: number; width: number; tone: BarTone; label: string; title: string };

/** Bars are labelled by surname — the lane is only ~1/7 of a week wide. */
function surname(name: string): string {
  const parts = name.trim().split(/\s+/);
  return parts[parts.length - 1] || name;
}

const STEPS: { n: number; label: string }[] = [
  { n: 1, label: "Who" },
  { n: 2, label: "Condition" },
  { n: 3, label: "Agreement" },
];

/** The page's pop-up window. Base UI moves the focus in, keeps it there and gives it back. */
function CourtesyDialog({
  title,
  eyebrow,
  width,
  onClose,
  container,
  children,
}: {
  title: string;
  eyebrow: string;
  width: string;
  onClose: () => void;
  /** Inside the page, so its greys and the garage's colour apply. */
  container: HTMLElement | null;
  children: React.ReactNode;
}) {
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal container={container}>
        <Dialog.Backdrop className="animate-co-fade-in fixed inset-0 z-50 bg-black/60" />
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4">
          <Dialog.Popup
            className={`animate-co-pop-in pointer-events-auto flex max-h-[88dvh] max-w-[94vw] flex-col rounded-[14px] border border-ws-border bg-ws-card text-ws-text shadow-[0_32px_80px_rgba(0,0,0,0.6)] outline-none ${width}`}
          >
            <div className="flex items-center justify-between gap-2 border-b border-ws-border px-5 pb-3 pt-4">
              <div>
                <div className="text-xs tracking-[0.04em] text-ws-text-3">{eyebrow}</div>
                <Dialog.Title className="mt-[3px] text-[16px] font-bold">{title}</Dialog.Title>
              </div>
              <Dialog.Close
                aria-label="Close"
                className="grid h-[30px] w-[30px] place-items-center rounded-[8px] text-ws-text-2 transition-colors hover:bg-ws-hover hover:text-ws-text pointer-coarse:h-11 pointer-coarse:w-11"
              >
                <X className="h-[15px] w-[15px]" strokeWidth={2} />
              </Dialog.Close>
            </div>
            {children}
          </Dialog.Popup>
        </div>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** One captioned row of the photo gallery. Signed URLs expire, so no next/image. */
function PhotoStrip({ caption, urls }: { caption: string; urls: string[] }) {
  if (urls.length === 0) return null;
  return (
    <div className="mt-2">
      <div className={MICRO_LABEL_CLASS}>{caption}</div>
      <div className="mt-1.5 flex flex-wrap gap-2">
        {urls.map((url, i) => (
          <a key={url} href={url} target="_blank" rel="noreferrer">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={url}
              alt={`${caption} ${i + 1}`}
              className="h-[88px] w-[88px] rounded-md border border-ws-border object-cover"
            />
          </a>
        ))}
      </div>
    </div>
  );
}

export function FleetSection({
  cars,
  loans,
  openLoanCarIds,
  agreement,
  openJobs,
  brandColor,
  onBrand,
}: {
  cars: CourtesyCarView[];
  loans: LoanView[];
  openLoanCarIds: string[];
  agreement: string;
  openJobs: OpenJobView[];
  brandColor: string;
  onBrand: string;
}) {
  // The board is drawn relative to "now", which differs between the server
  // render and hydration — so the clock is read only after mount and the lanes
  // stay empty (structure only) until then.
  const now = useClientNow(loans);
  const clock = useMemo(() => {
    if (now == null) return null;
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    return { windowStart: startOfToday.getTime() - TODAY_INDEX * DAY_MS, now };
  }, [now]);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [manageOpen, setManageOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // Add-car form: registration/make/model are controlled so a DVLA lookup can
  // prefill them. Notes stays uncontrolled (form.reset clears it on success).
  const [addReg, setAddReg] = useState("");
  const [addMake, setAddMake] = useState("");
  const [addModel, setAddModel] = useState("");
  const [lookupPending, startLookup] = useTransition();
  const [lookupHint, setLookupHint] = useState<string | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);

  // Check-out wizard.
  const [wizOpen, setWizOpen] = useState(false);
  const [wizStep, setWizStep] = useState(1);
  const [wizCarId, setWizCarId] = useState<string | null>(null);
  const [wizError, setWizError] = useState<string | null>(null);
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(null);
  const [jobId, setJobId] = useState("");
  const [dueBackAt, setDueBackAt] = useState("");
  const [fuelOut, setFuelOut] = useState(8);
  const [odometerOut, setOdometerOut] = useState("");
  const [shareCode, setShareCode] = useState("");
  const [condition, setCondition] = useState("");
  const [damage, setDamage] = useState<DamageMarker[]>([]);
  const [photos, setPhotos] = useState<File[]>([]);
  const [agreementName, setAgreementName] = useState("");
  // The picker owns its own search state; remounting it on each open is the
  // only way to clear a previously chosen customer.
  const [wizNonce, setWizNonce] = useState(0);
  // Drawn check-out signature: the canvas lives in SignaturePad; we read it on
  // submit. sigInk gates the upload so an untouched pad is skipped.
  const sigCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [sigInk, setSigInk] = useState(false);
  // Set once the loan is saved, so trying again only sends what's missing.
  const [savedLoanId, setSavedLoanId] = useState<string | null>(null);
  const confirm = useConfirm();
  const closing = useRef(false);

  // Photo gallery, keyed by car — every photo ever taken for that plate.
  const [galleryCarId, setGalleryCarId] = useState<string | null>(null);

  const onLoan = useMemo(() => new Set(openLoanCarIds), [openLoanCarIds]);

  const dayCells = useMemo(() => {
    return Array.from({ length: WINDOW_DAYS }, (_, i) => {
      if (!clock) return { weekday: "", day: "\u00A0", today: false };
      // Midday sample keeps the label on the right day across a DST shift.
      const d = new Date(clock.windowStart + i * DAY_MS + 12 * 36e5);
      const today = i === TODAY_INDEX;
      return {
        weekday: d.toLocaleDateString("en-GB", { weekday: "short" }),
        day: String(d.getDate()),
        today,
      };
    });
  }, [clock]);

  const lanes = useMemo(() => {
    if (!clock) return cars.map((car) => ({ car, bars: [] as Bar[] }));
    const span = WINDOW_DAYS * DAY_MS;
    const pct = (t: number) => Math.max(0, Math.min(100, ((t - clock.windowStart) / span) * 100));
    return cars.map((car) => {
      const bars: Bar[] = [];
      for (const loan of loans) {
        if (loan.carId !== car.id) continue;
        const start = pct(new Date(loan.loanedAt).getTime());
        const label = surname(loan.customerName);
        const title = `${loan.customerName} — out ${new Date(loan.loanedAt).toLocaleString("en-GB")}`;
        if (loan.returnedAt) {
          const end = pct(new Date(loan.returnedAt).getTime());
          // A loan that finished before the window opened collapses onto 0%.
          if (end > 0.5) {
            bars.push({
              key: loan.id,
              left: start,
              width: Math.max(2, end - start),
              tone: "green",
              label,
              title,
            });
          }
          continue;
        }
        const due = loan.dueBackAt ? new Date(loan.dueBackAt).getTime() : clock.now;
        const duePct = pct(due);
        bars.push({
          key: loan.id,
          left: start,
          width: Math.max(2, duePct - start),
          tone: "amber",
          label,
          title,
        });
        if (due < clock.now) {
          bars.push({
            key: `${loan.id}-overdue`,
            left: duePct,
            width: Math.max(1.5, pct(clock.now) - duePct),
            tone: "red",
            label: "Overdue",
            title: `${loan.customerName} — overdue since ${new Date(due).toLocaleString("en-GB")}`,
          });
        }
      }
      return { car, bars };
    });
  }, [cars, loans, clock]);

  const nowLeft = clock
    ? Math.max(0, Math.min(100, ((clock.now - clock.windowStart) / (WINDOW_DAYS * DAY_MS)) * 100))
    : 0;

  const availableCars = cars.filter((c) => c.active && !onLoan.has(c.id));
  const wizCar = cars.find((c) => c.id === wizCarId) ?? null;
  // Picking a car collapses the list to that one; clicking it again reopens it.
  const wizCars = wizCar ? [wizCar] : availableCars;
  const customerJobs = picked ? openJobs.filter((j) => j.customerId === picked.id) : [];

  const galleryCar = cars.find((c) => c.id === galleryCarId) ?? null;
  // Derived from the loans already on the page — a car's evidence is scattered
  // across closed loans that no longer appear anywhere else in the UI.
  const galleryLoans = useMemo(() => {
    if (!galleryCarId) return [];
    return loans
      .filter(
        (l) =>
          l.carId === galleryCarId &&
          (l.photoUrlsOut.length > 0 ||
            l.photoUrlsIn.length > 0 ||
            !!l.signatureUrl ||
            l.damageOut.length > 0 ||
            l.damageIn.length > 0),
      )
      .sort((a, b) => Date.parse(b.loanedAt) - Date.parse(a.loanedAt));
  }, [loans, galleryCarId]);

  async function closeWizard() {
    // A check-out in flight owns the footer error line — don't close over it.
    if (pending || closing.current) return;
    const typed =
      picked || dueBackAt || shareCode || odometerOut || condition || damage.length || photos.length || agreementName || sigInk;
    if (typed) {
      closing.current = true;
      const ok = await confirm(
        savedLoanId
          ? {
              title: "Close without the photos or signature?",
              description: "The loan is saved, but they didn't upload and will be lost.",
              confirmLabel: "Close",
              cancelLabel: "Go back",
              destructive: true,
            }
          : {
              title: "Discard this loan?",
              description: "What you've filled in will be lost.",
              confirmLabel: "Discard loan",
              cancelLabel: "Keep going",
              destructive: true,
            },
      );
      closing.current = false;
      if (!ok) return;
    }
    setWizOpen(false);
  }

  function openGallery(carId: string) {
    // Both surfaces are full-screen modals — never stack them.
    setWizOpen(false);
    setGalleryCarId(carId);
  }

  function openWizard(carId: string | null) {
    setGalleryCarId(null);
    setWizOpen(true);
    setWizStep(1);
    setWizCarId(carId);
    setWizError(null);
    setPicked(null);
    setJobId("");
    setDueBackAt("");
    setFuelOut(8);
    setOdometerOut("");
    setShareCode("");
    setCondition("");
    setDamage([]);
    setPhotos([]);
    setAgreementName("");
    setSigInk(false);
    setSavedLoanId(null);
    setWizNonce((n) => n + 1);
  }

  function handleAdd(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const form = e.currentTarget;
    const formData = new FormData(form);
    startTransition(async () => {
      const result = await addCourtesyCar(formData);
      if ("error" in result) setError(result.error);
      else {
        form.reset();
        setAddReg("");
        setAddMake("");
        setAddModel("");
        setLookupHint(null);
        setLookupError(null);
      }
    });
  }

  // Prefill make/model from the DVLA lookup by registration (same wrapper the
  // customer vehicle form uses). Road tax isn't relevant for a courtesy car,
  // so we skip the VED call.
  function handleAddLookup() {
    const reg = addReg.trim();
    if (!reg) return;
    setLookupError(null);
    setLookupHint(null);
    startLookup(async () => {
      const result = await dvlaLookup(reg);
      if ("error" in result) {
        setLookupError(result.error);
        return;
      }
      const v = result.vehicle;
      if (v.make) setAddMake(v.make);
      if (v.model) setAddModel(v.model);
      const filled = [v.make, v.model, v.year].filter(Boolean);
      setLookupHint(`Found: ${filled.join(", ") || "vehicle exists"}.`);
    });
  }

  function handleToggleActive(carId: string, active: boolean) {
    setError(null);
    startTransition(async () => {
      const result = await setCourtesyCarActive(carId, active);
      if ("error" in result) setError(result.error);
    });
  }

  function handleCheckout() {
    setWizError(null);
    const formData = new FormData();
    formData.set("carId", wizCarId ?? "");
    formData.set("customerId", picked?.id ?? "");
    formData.set("jobId", jobId);
    formData.set("dueBackAt", dueBackAt);
    formData.set("fuelOut", String(fuelOut));
    formData.set("odometerOut", odometerOut);
    formData.set("conditionOut", condition);
    formData.set("damageOut", JSON.stringify(damage));
    formData.set("licenceShareCode", shareCode);
    formData.set("agreementName", agreementName);
    startTransition(async () => {
      let loanId = savedLoanId;
      if (!loanId) {
        const result = await checkOutCourtesyCar(formData);
        if ("error" in result) {
          setWizError(result.error);
          return;
        }
        loanId = result.loanId;
        setSavedLoanId(loanId);
      }
      if (photos.length > 0) {
        const photoError = await uploadLoanPhotos(loanId, "out", photos);
        if (photoError) {
          setWizError(`The car is checked out. ${photoError}`);
          return;
        }
        setPhotos([]);
      }
      if (sigInk && sigCanvasRef.current) {
        const sigError = await uploadLoanSignature(loanId, sigCanvasRef.current);
        if (sigError) {
          setWizError(`The car is checked out. ${sigError}`);
          return;
        }
      }
      setWizOpen(false);
      setWizCarId(null);
      setPicked(null);
      setDamage([]);
      setPhotos([]);
      setAgreementName("");
      setSigInk(false);
    });
  }

  function handleNext() {
    if (wizStep === 1) {
      if (!wizCar || !picked) {
        setWizError("Pick a car and a customer.");
        return;
      }
      setWizStep(2);
      setWizError(null);
      return;
    }
    if (wizStep === 2) {
      setWizStep(3);
      setWizError(null);
      return;
    }
    if (!agreementName.trim()) {
      setWizError("The customer must sign by typing their full name.");
      return;
    }
    handleCheckout();
  }

  return (
    <div
      ref={setRoot}
      style={
        { "--brand": brandColor } as React.CSSProperties
      }
    >
      <PageHeader
        title="Courtesy cars"
        description="One diary for the whole fleet — who has what, when it's due back, and the paper trail for every loan."
        action={
          <Button type="button" onClick={() => openWizard(null)}>
            <Plus className="h-[14px] w-[14px]" strokeWidth={2.5} />
            New loan
          </Button>
        }
      />

      <section className="rounded-[12px] border border-ws-border bg-ws-card px-[18px] py-4">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <div className="flex flex-wrap items-baseline gap-3">
            <h2 className={SECTION_LABEL_CLASS}>Loan diary — this week</h2>
            {/* Adding a car and taking one off the fleet live here — this is
                the only route to them, so it has to read as a button. */}
            <button
              type="button"
              onClick={() => setManageOpen((v) => !v)}
              className="inline-flex items-center gap-1 self-center rounded-md border border-ws-border px-2 py-[3px] text-xs font-medium text-ws-text-2 transition-colors hover:border-ws-text-3 hover:text-ws-text"
            >
              {manageOpen ? (
                "Hide fleet"
              ) : (
                <>
                  <Plus className="h-3 w-3" strokeWidth={2.5} />
                  Add or edit cars
                </>
              )}
            </button>
          </div>
          <div className="flex gap-3 text-xs tracking-[0.04em] text-ws-text-3">
            <span className="inline-flex items-center gap-[5px]">
              <span className="h-2 w-2 rounded-[2px] border border-ws-amber-border bg-ws-amber-bg" />
              On loan
            </span>
            <span className="inline-flex items-center gap-[5px]">
              <span className="h-2 w-2 rounded-[2px] border border-ws-red-border bg-ws-red-bg" />
              Overdue
            </span>
            <span className="inline-flex items-center gap-[5px]">
              <span className="h-2 w-2 rounded-[2px] border border-ws-green-border bg-ws-green-bg" />
              Returned
            </span>
          </div>
        </div>

        {error && <p role="alert" className="mt-3 text-xs text-ws-red">{error}</p>}

        {manageOpen && (
          <div className="mt-3 flex flex-col gap-3 rounded-[10px] border border-ws-border bg-ws-page p-3">
            <form onSubmit={handleAdd} className="grid gap-3 sm:grid-cols-4">
              <label className="text-xs text-ws-text-2 sm:col-span-2">
                Registration *
                <div className="mt-1 flex gap-2">
                  <input
                    name="registration"
                    className={`${INPUT_CLASS} font-mono uppercase`}
                    required
                    disabled={pending}
                    placeholder="AB12 CDE"
                    autoComplete="off"
                    value={addReg}
                    onChange={(e) => {
                      setAddReg(e.target.value.toUpperCase());
                      setLookupHint(null);
                      setLookupError(null);
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!addReg.trim() || pending}
                    loading={lookupPending}
                    onClick={handleAddLookup}
                  >
                    Look up
                  </Button>
                </div>
                {lookupHint && <span className="mt-1 block text-xs text-ws-green">{lookupHint}</span>}
                {lookupError && <span role="alert" className="mt-1 block text-xs text-ws-red">{lookupError}</span>}
              </label>
              <label className="text-xs text-ws-text-2">
                Make
                <input
                  name="make"
                  className={`${INPUT_CLASS} mt-1`}
                  disabled={pending}
                  value={addMake}
                  onChange={(e) => setAddMake(e.target.value)}
                />
              </label>
              <label className="text-xs text-ws-text-2">
                Model
                <input
                  name="model"
                  className={`${INPUT_CLASS} mt-1`}
                  disabled={pending}
                  value={addModel}
                  onChange={(e) => setAddModel(e.target.value)}
                />
              </label>
              <label className="text-xs text-ws-text-2 sm:col-span-4">
                Notes
                <input name="notes" className={`${INPUT_CLASS} mt-1`} disabled={pending} />
              </label>
              <div className="sm:col-span-4">
                <Button type="submit" variant="outline" size="sm" disabled={pending}>
                  {pending ? "Saving…" : "Add courtesy car"}
                </Button>
              </div>
            </form>

            {cars.length > 0 && (
              <div className="flex flex-col gap-1 border-t border-ws-border pt-3">
                {cars.map((car) => (
                  <div key={car.id} className="flex items-center gap-2 py-[3px]">
                    <PlateChip reg={car.registration} size="sm" />
                    <span className="min-w-0 flex-1 truncate text-xs text-ws-text-3">
                      {[car.make, car.model].filter(Boolean).join(" ") || "—"}
                      {/* The board lane has no room for notes, so this is the
                          only place the field staff type is read back. */}
                      {car.notes && <span className="text-ws-text-2"> · {car.notes}</span>}
                    </span>
                    {onLoan.has(car.id) && (
                      <span className="text-xs tracking-[0.04em] text-ws-amber">On loan</span>
                    )}
                    <button
                      type="button"
                      onClick={() => handleToggleActive(car.id, !car.active)}
                      disabled={pending || onLoan.has(car.id)}
                      className={`${GHOST_BUTTON_CLASS} h-6 px-2 text-xs font-medium`}
                    >
                      {car.active ? "Deactivate" : "Reactivate"}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {cars.length === 0 ? (
          <div className="my-2 rounded-[10px] border border-dashed border-ws-border p-5 text-center">
            <p className="text-sm text-ws-text-2">
              No courtesy cars yet — add your first one to start the loan diary.
            </p>
            {!manageOpen && (
              <Button size="sm" variant="outline" className="mt-3" onClick={() => setManageOpen(true)}>
                <Plus className="h-3.5 w-3.5" strokeWidth={2.5} />
                Add a courtesy car
              </Button>
            )}
          </div>
        ) : (
          <>
            <div className="mt-3 grid items-center gap-x-3 gap-y-1 sm:grid-cols-[168px_minmax(0,1fr)]">
              <div className="hidden sm:block" />
              <div className="flex">
                {dayCells.map((d, i) => (
                  <div
                    key={i}
                    aria-current={d.today ? "date" : undefined}
                    className={`flex min-w-0 flex-1 flex-col pb-1.5 sm:flex-row sm:gap-1 text-xs tracking-[0.04em] ${
                      d.today ? "font-bold text-ws-text" : "font-medium text-ws-text-3"
                    }`}
                  >
                    {/* Labels arrive only after the client clock is read; the
                        NBSP keeps the header row's height stable until then. */}
                    <span>{d.weekday}</span>
                    <span>{d.day}</span>
                    {d.today && <span className="hidden lg:inline">· Today</span>}
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-[6px]">
              {lanes.map(({ car, bars }) => (
                <div
                  key={car.id}
                  className="grid items-center gap-x-3 gap-y-1 sm:grid-cols-[168px_minmax(0,1fr)]"
                  style={car.active ? undefined : { opacity: 0.45 }}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {/* The plate is the only handle on a car that survives a
                        loan closing, so it's what opens the photo history. */}
                    <button
                      type="button"
                      title={`Photos for ${car.registration}`}
                      aria-label={`Photos for ${car.registration}`}
                      onClick={() => openGallery(car.id)}
                      className="flex-none rounded pointer-coarse:py-2.5"
                    >
                      <PlateChip reg={car.registration} size="sm" />
                    </button>
                    <span className="min-w-0 truncate text-xs text-ws-text-3">
                      {[car.make, car.model].filter(Boolean).join(" ") || "—"}
                    </span>
                    {car.active && !onLoan.has(car.id) && (
                      <button
                        type="button"
                        title="Check out this car"
                        aria-label={`Check out ${car.registration}`}
                        onClick={() => openWizard(car.id)}
                        className="grid h-6 w-6 flex-none pointer-coarse:ml-auto pointer-coarse:h-11 pointer-coarse:w-11 place-items-center rounded-[6px] border border-ws-border text-ws-text-3 transition-colors hover:border-[var(--brand)] hover:text-[var(--brand)]"
                      >
                        <Plus className="h-[11px] w-[11px]" strokeWidth={2.5} />
                      </button>
                    )}
                    {!car.active && (
                      <span className="flex-none rounded border border-ws-border px-[5px] py-px text-xs tracking-[0.04em] text-ws-text-3">
                        Off fleet
                      </span>
                    )}
                  </div>
                  <div
                    className="relative h-[34px] overflow-hidden rounded-[6px] bg-ws-page"
                    style={{
                      backgroundImage: "linear-gradient(90deg,var(--color-ws-hover) 1px,transparent 1px)",
                      backgroundSize: "calc(100%/7) 100%",
                    }}
                  >
                    <div
                      className="absolute inset-y-0"
                      style={{
                        left: "calc(2 / 7 * 100%)",
                        width: "calc(100% / 7)",
                        background: "color-mix(in srgb, var(--brand) 7%, transparent)",
                      }}
                    />
                    {bars.map((bar) => (
                      <div
                        key={bar.key}
                        title={bar.title}
                        className={`absolute bottom-[5px] top-[5px] flex items-center overflow-hidden whitespace-nowrap rounded-[4px] border px-[6px] text-xs font-semibold tracking-[0.04em] ${BAR_TONES[bar.tone]}`}
                        style={{ left: `${bar.left}%`, width: `${bar.width}%` }}
                      >
                        {bar.label}
                      </div>
                    ))}
                    {clock && (
                      <div
                        className="absolute inset-y-0 w-[2px]"
                        style={{ left: `${nowLeft}%`, background: "var(--brand)" }}
                      />
                    )}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </section>

      {wizOpen && (
        <CourtesyDialog
          eyebrow="New loan"
          title={wizCar ? `Check out ${wizCar.registration}` : "Check out a courtesy car"}
          width="w-[640px]"
          onClose={closeWizard}
          container={root}
        >
              <div className="flex gap-1.5 px-5 pt-3">
                {STEPS.map(({ n, label }) => {
                  const active = wizStep === n;
                  const done = wizStep > n;
                  return (
                    <div key={n} className="flex-1">
                      <div
                        className={`text-xs font-bold tracking-[0.04em] ${
                          active ? "text-ws-text" : done ? "text-ws-green" : "text-ws-text-3"
                        }`}
                      >
                        {n}. {label}
                      </div>
                      <div
                        className={`mt-[5px] h-[2px] rounded-[1px] ${
                          active ? "" : done ? "bg-ws-green-border" : "bg-ws-border"
                        }`}
                        style={active ? { background: "var(--brand)" } : undefined}
                      />
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-1 flex-col gap-3.5 overflow-y-auto px-5 py-[18px]">
                {/* Every step stays on the page, so going back loses nothing. */}
                <div hidden={wizStep !== 1} className="flex flex-col gap-3.5">
                    <div>
                      <div className="mb-1.5 text-xs text-ws-text-2">Which car is going out?</div>
                      <div className="flex flex-wrap gap-2">
                        {wizCars.map((car) => {
                          const selected = wizCarId === car.id;
                          return (
                            <button
                              key={car.id}
                              type="button"
                              onClick={() => setWizCarId(selected ? null : car.id)}
                              className={`inline-flex flex-col items-start gap-[3px] rounded-[8px] border px-2.5 py-2 text-left transition-colors ${
                                selected ? "" : "border-ws-border bg-ws-page hover:border-ws-text-3"
                              }`}
                              style={
                                selected
                                  ? {
                                      borderColor: "var(--brand)",
                                      background: "color-mix(in srgb, var(--brand) 12%, transparent)",
                                    }
                                  : undefined
                              }
                            >
                              <PlateChip reg={car.registration} />
                              <span className="text-xs text-ws-text-2">
                                {[car.make, car.model].filter(Boolean).join(" ") || "—"}
                              </span>
                            </button>
                          );
                        })}
                        {wizCars.length === 0 && (
                          <p className="text-xs text-ws-text-2">
                            Every active car is already out on loan.
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <span className="text-xs text-ws-text-2">Who is taking it?</span>
                      <CustomerVehiclePicker
                        key={wizNonce}
                        hideVehicleUntilCustomer
                        customerLabel=""
                        vehicleLabel=""
                        disabled={pending}
                        onCustomerChange={(c) => {
                          setPicked(c ? { id: c.id, name: c.full_name ?? "Customer" } : null);
                          // Jobs are the previous customer's — never post a stale link.
                          setJobId("");
                        }}
                      />
                    </div>

                    {customerJobs.length > 0 && (
                      <label className="block text-xs text-ws-text-2">
                        Linked job (optional)
                        <select
                          className={`${INPUT_CLASS} mt-1`}
                          value={jobId}
                          onChange={(e) => setJobId(e.target.value)}
                          disabled={pending}
                        >
                          <option value="">No linked job</option>
                          {customerJobs.map((j) => (
                            <option key={j.id} value={j.id}>
                              {j.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}

                    <div className="grid gap-2.5 sm:grid-cols-2">
                      <label className="block text-xs text-ws-text-2">
                        Due back
                        <input
                          type="datetime-local"
                          className={`${INPUT_CLASS} mt-1`}
                          value={dueBackAt}
                          onChange={(e) => setDueBackAt(e.target.value)}
                          disabled={pending}
                        />
                      </label>
                      <label className="block text-xs text-ws-text-2">
                        DVLA licence share code
                        <input
                          className={`${INPUT_CLASS} mt-1 font-mono uppercase`}
                          placeholder="From gov.uk/view-driving-licence"
                          value={shareCode}
                          onChange={(e) => setShareCode(e.target.value)}
                          disabled={pending}
                        />
                      </label>
                    </div>
                </div>

                <div hidden={wizStep !== 2} className="flex flex-col gap-3.5">
                    <div>
                      <div className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">
                        Fuel out · {fuelLabel(fuelOut)}
                      </div>
                      <div className="mt-1.5">
                        <FuelChipPicker
                          value={fuelOut}
                          onChange={setFuelOut}
                          brandColor={brandColor}
                          onBrand={onBrand}
                          size="md"
                          disabled={pending}
                        />
                      </div>
                    </div>
                    <label className="block text-xs text-ws-text-2">
                      Odometer out
                      <input
                        type="number"
                        min={0}
                        className={`${INPUT_CLASS} mt-1 w-[180px]`}
                        value={odometerOut}
                        onChange={(e) => setOdometerOut(e.target.value)}
                        disabled={pending}
                      />
                    </label>
                    <label className="block text-xs text-ws-text-2">
                      Condition / existing damage
                      <textarea
                        rows={3}
                        className={`${INPUT_CLASS} mt-1 resize-none`}
                        placeholder="e.g. scuff on rear bumper, nearside"
                        value={condition}
                        onChange={(e) => setCondition(e.target.value)}
                        disabled={pending}
                      />
                    </label>
                    <div>
                      <div className={MICRO_LABEL_CLASS}>Existing damage</div>
                      <p className="mt-[3px] text-xs text-ws-text-2">
                        Mark anything already on the car — this is what the return check compares
                        against.
                      </p>
                      <div className="mt-1.5">
                        <DamageMap
                          markers={damage}
                          onChange={setDamage}
                          brandColor={brandColor}
                          onBrand={onBrand}
                          disabled={pending}
                        />
                      </div>
                    </div>
                    <label className="block text-xs text-ws-text-2">
                      Condition photos (up to 6)
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        multiple
                        className="mt-1 block w-full text-sm text-ws-text file:mr-3 file:rounded-md file:border-0 file:bg-ws-hover file:px-3 file:py-1.5 file:text-xs file:text-ws-text-2"
                        onChange={(e) => setPhotos(Array.from(e.target.files ?? []).slice(0, 6))}
                        disabled={pending}
                      />
                      {photos.length > 0 && (
                        <span className="mt-1 block text-xs text-ws-green">
                          {photos.length} photo{photos.length === 1 ? "" : "s"} ready to attach
                        </span>
                      )}
                    </label>
                </div>

                {/* The signature box can only be drawn at its real size, so it waits
                    for step 3, then stays once signed. */}
                {(wizStep === 3 || sigInk) && (
                  <div hidden={wizStep !== 3} className="flex flex-col gap-3.5">
                    <div className="rounded-[8px] border border-ws-border bg-ws-page p-3">
                      <p className="text-xs leading-[1.55] text-ws-text-2">{agreement}</p>
                    </div>
                    <label className="block text-xs text-ws-text-2">
                      Customer signs by typing their full name *
                      <input
                        className={`${INPUT_CLASS} mt-1`}
                        value={agreementName}
                        onChange={(e) => setAgreementName(e.target.value)}
                        disabled={pending}
                      />
                    </label>
                    <div className="text-xs text-ws-text-2">
                      Signature (sign with finger or stylus)
                      <SignaturePad canvasRef={sigCanvasRef} onInkChange={setSigInk} disabled={pending} />
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-col gap-2 border-t border-ws-border px-5 py-3.5">
                {wizError && <p role="alert" className="text-xs text-ws-red">{wizError}</p>}
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-xs text-ws-text-3">
                    {(wizCar?.registration ?? "Pick a car") + " → " + (picked?.name ?? "Pick a customer")}
                  </span>
                  <div className="flex flex-none gap-2">
                    {wizStep > 1 && !savedLoanId && (
                      <button
                        type="button"
                        onClick={() => {
                          setWizStep(wizStep - 1);
                          setWizError(null);
                        }}
                        disabled={pending}
                        className={`${GHOST_BUTTON_CLASS} h-8 px-3 text-sm font-medium`}
                      >
                        Back
                      </button>
                    )}
                    <Button type="button" onClick={handleNext} disabled={pending}>
                      {pending ? "Saving…" : savedLoanId ? "Send again" : wizStep === 3 ? "Complete check-out" : "Next"}
                    </Button>
                  </div>
                </div>
              </div>
        </CourtesyDialog>
      )}

      {galleryCar && (
        <CourtesyDialog
          eyebrow="Photo history"
          title={`Photos of ${galleryCar.registration}`}
          width="w-[720px]"
          onClose={() => setGalleryCarId(null)}
          container={root}
        >
              <div className="flex flex-1 flex-col overflow-y-auto px-5 py-[18px]">
                {galleryLoans.length === 0 ? (
                  <p className="text-center text-sm text-ws-text-2">
                    No photos recorded for this car yet.
                  </p>
                ) : (
                  galleryLoans.map((loan) => (
                    <div
                      key={loan.id}
                      className="mt-4 border-t border-ws-border pt-4 first:mt-0 first:border-t-0 first:pt-0"
                    >
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <span className="text-sm font-semibold text-ws-text">
                          {loan.customerName}
                        </span>
                        <span className="text-xs text-ws-text-3">
                          {fmtDateTime(loan.loanedAt)}
                          {loan.returnedAt && ` · returned ${fmtDateTime(loan.returnedAt)}`}
                        </span>
                      </div>
                      <PhotoStrip caption="At check-out" urls={loan.photoUrlsOut} />
                      <PhotoStrip caption="At return" urls={loan.photoUrlsIn} />
                      <PhotoStrip
                        caption="Signed agreement"
                        urls={loan.signatureUrl ? [loan.signatureUrl] : []}
                      />
                      {(loan.damageOut.length > 0 || loan.damageIn.length > 0) && (
                        <div className="mt-2">
                          <div className={MICRO_LABEL_CLASS}>Condition diagram</div>
                          {/* The return markers where they exist, otherwise the
                              check-out set — with check-out always the dimmed
                              baseline, so new damage reads at a glance. */}
                          <div className="mt-1.5 w-[280px] max-w-full">
                            <DamageMap
                              markers={loan.damageIn.length > 0 ? loan.damageIn : loan.damageOut}
                              baseline={loan.damageOut}
                              readOnly
                              brandColor={brandColor}
                              onBrand={onBrand}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
        </CourtesyDialog>
      )}
    </div>
  );
}
