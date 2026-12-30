"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { PhoneLink } from "@/components/phone-link";
import { ukDateTime } from "@/lib/business-hours";
import { returnCourtesyCar, setLoanDueBack } from "./actions";
import { uploadLoanPhotos } from "./fleet-section";
import { newDamage, summariseDamage, type DamageMarker } from "@/lib/courtesy-damage";
import { trySave } from "@/lib/try-save";
import { DamageMap } from "./damage-map";
import {
  EvidenceChip,
  FuelChipPicker,
  INPUT_CLASS,
  PlateChip,
  SECTION_LABEL_CLASS,
  StatusChip,
  agoLabel,
  fmtDateTime,
  fuelLabel,
  useClientNow,
} from "./courtesy-ui";

export type LoanView = {
  id: string;
  carId: string;
  jobId: string | null;
  jobLabel: string | null;
  carReg: string;
  carLabel: string;
  customerName: string;
  customerPhone: string | null;
  loanedAt: string;
  dueBackAt: string | null;
  returnedAt: string | null;
  fuelOut: number | null;
  fuelIn: number | null;
  odometerOut: number | null;
  odometerIn: number | null;
  conditionOut: string | null;
  conditionIn: string | null;
  damageOut: DamageMarker[];
  damageIn: DamageMarker[];
  licenceShareCode: string | null;
  agreementName: string | null;
  photoUrlsOut: string[];
  photoUrlsIn: string[];
  signatureUrl: string | null;
};

const DAY_MS = 864e5;

type DiaryEvent = {
  at: number;
  tone: "amber" | "green";
  text: string;
  photos: string[];
  signatureUrl: string | null;
};

type DiaryDay = { key: string; label: string; today: boolean; events: DiaryEvent[] };

/** Check-out + return events off the loans the page already fetched, newest first. */
function buildDiary(loans: LoanView[], now: number): DiaryDay[] {
  const events: DiaryEvent[] = [];
  for (const loan of loans) {
    events.push({
      at: Date.parse(loan.loanedAt),
      tone: "amber",
      text: `${loan.carReg} → ${loan.customerName}${
        loan.dueBackAt ? `, due ${fmtDateTime(loan.dueBackAt)}` : ""
      }`,
      photos: [],
      signatureUrl: null,
    });
    if (!loan.returnedAt) continue;
    // Only the markers that weren't already on the car at check-out — the
    // carried-over ones are the customer's to hand back, not to answer for.
    const added = newDamage(loan.damageOut, loan.damageIn);
    // A closed loan drops off the out-now cards, so its evidence — photos, the
    // signed agreement — would be unreachable without the links carried here.
    events.push({
      at: Date.parse(loan.returnedAt),
      tone: "green",
      // Both ends of the fuel reading: the differential is what gets recharged,
      // and an unrecorded fuel_in must read "—" rather than echo fuel_out.
      text: `${loan.carReg} returned by ${loan.customerName} — fuel ${fuelLabel(
        loan.fuelOut,
      )} → ${fuelLabel(loan.fuelIn)}${loan.conditionIn ? `, ${loan.conditionIn}` : ""}${
        added.length > 0 ? `, new damage: ${summariseDamage(added)}` : ""
      }`,
      photos: [...loan.photoUrlsIn, ...loan.photoUrlsOut],
      signatureUrl: loan.signatureUrl,
    });
  }
  events.sort((a, b) => b.at - a.at);

  const dayKey = (t: number) => new Date(t).toDateString();
  const todayKey = dayKey(now);
  const yesterdayKey = dayKey(now - DAY_MS);

  const days: DiaryDay[] = [];
  for (const event of events) {
    const key = dayKey(event.at);
    let day = days.find((d) => d.key === key);
    if (!day) {
      day = {
        key,
        today: key === todayKey,
        label:
          key === todayKey
            ? "Today"
            : key === yesterdayKey
              ? "Yesterday"
              : new Date(event.at).toLocaleDateString("en-GB", { day: "numeric", month: "short" }),
        events: [],
      };
      days.push(day);
    }
    day.events.push(event);
  }
  return days;
}

export function LoansSection({
  loans,
  brandColor,
  onBrand,
}: {
  loans: LoanView[];
  brandColor: string;
  onBrand: string;
}) {
  const [returningId, setReturningId] = useState<string | null>(null);
  const [dueEditId, setDueEditId] = useState<string | null>(null);
  const [photosOpenId, setPhotosOpenId] = useState<string | null>(null);
  const [fuelIn, setFuelIn] = useState(8);
  const [damageIn, setDamageIn] = useState<DamageMarker[]>([]);
  const [returnPhotos, setReturnPhotos] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const now = useClientNow(loans);

  const open = loans.filter((l) => !l.returnedAt);
  const diary = useMemo(() => (now == null ? [] : buildDiary(loans, now)), [loans, now]);

  function openReturn(loan: LoanView) {
    setError(null);
    setDueEditId(null);
    setReturnPhotos([]);
    setFuelIn(loan.fuelOut ?? 8);
    // Seeded with the check-out markers so the return diagram starts from the
    // car as it left: new damage is what gets added on top, and damage_in stays
    // the full picture of the car rather than a fragment.
    setDamageIn(loan.damageOut);
    setReturningId(loan.id);
  }

  function closeReturn() {
    setError(null);
    setReturnPhotos([]);
    setDamageIn([]);
    setReturningId(null);
  }

  function handleDueBack(e: React.FormEvent<HTMLFormElement>, loanId: string) {
    e.preventDefault();
    setError(null);
    const dueBackAt = String(new FormData(e.currentTarget).get("dueBackAt"));
    startTransition(async () => {
      const result = await trySave(() => setLoanDueBack(loanId, dueBackAt));
      if ("error" in result) setError(result.error);
      else setDueEditId(null);
    });
  }

  function handleReturn(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const formData = new FormData(e.currentTarget);
    const loanId = String(formData.get("loanId") ?? "");
    // The diagram is React state, not a form control, so it has to be added by hand.
    formData.set("damageIn", JSON.stringify(damageIn));
    startTransition(async () => {
      // Photos first — the loan row still exists either way, and uploading
      // before the return means the evidence is attached before sign-off.
      if (returnPhotos.length > 0) {
        const photoError = await uploadLoanPhotos(loanId, "in", returnPhotos);
        if (photoError) {
          setError(photoError);
          return;
        }
      }
      const result = await trySave(() => returnCourtesyCar(formData));
      if ("error" in result) setError(result.error);
      else {
        setReturningId(null);
        setReturnPhotos([]);
        setDamageIn([]);
      }
    });
  }

  return (
    <div
      className="grid items-start gap-5 xl:grid-cols-[1.15fr_1fr]"
      style={{ "--brand": brandColor } as React.CSSProperties}
    >
      <section className="flex min-w-0 flex-col gap-2.5">
        <h2 className={SECTION_LABEL_CLASS}>Out now — {open.length}</h2>
        {open.length === 0 ? (
          <div className="rounded-[10px] border border-dashed border-ws-border bg-ws-card p-6 text-center text-sm text-ws-text-2">
            No cars out on loan — every key is on the board.
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {open.map((loan) => {
              const loanedAt = Date.parse(loan.loanedAt);
              const due = loan.dueBackAt ? Date.parse(loan.dueBackAt) : null;
              const overdue = now != null && due != null && due < now;
              const progress =
                now == null
                  ? 0
                  : due == null
                    ? 30
                    : overdue
                      ? 100
                      : Math.min(100, Math.max(4, ((now - loanedAt) / (due - loanedAt)) * 100));
              const meta = [
                `fuel ${fuelLabel(loan.fuelOut)}`,
                ...(loan.odometerOut != null
                  ? [`${loan.odometerOut.toLocaleString("en-GB")} mi out`]
                  : []),
                ...(loan.jobLabel ? [loan.jobLabel] : []),
              ].join(" · ");
              const isReturning = returningId === loan.id;
              const photosOpen = photosOpenId === loan.id;

              return (
                <div
                  key={loan.id}
                  className={`rounded-[10px] border bg-ws-card p-[14px] ${
                    overdue ? "border-ws-red-border" : "border-ws-border"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <PlateChip reg={loan.carReg} size="md" />
                        <span className="text-sm font-semibold text-ws-text">
                          {loan.customerName}
                        </span>
                        {loan.customerPhone && (
                          <PhoneLink phone={loan.customerPhone} className="text-xs text-ws-text-2 underline pointer-coarse:py-2.5" />
                        )}
                      </div>
                      <p className="mt-1.5 text-xs text-ws-text-2">
                        {meta}
                        {loan.jobId && (
                          <>
                            {" · "}
                            <Link
                              href={`/staff/jobs/${loan.jobId}`}
                              className="underline hover:text-ws-text"
                            >
                              Linked job →
                            </Link>
                          </>
                        )}
                      </p>
                      {loan.conditionOut && (
                        // The damage recorded on the way out is the only thing
                        // the return check has to compare against.
                        <p className="mt-1 text-xs text-ws-text-2">
                          <span className="text-ws-text-3">Out:</span> {loan.conditionOut}
                        </p>
                      )}
                      {loan.damageOut.length > 0 && (
                        <p className="mt-1 text-xs text-ws-text-2">
                          <span className="text-ws-text-3">Marked at check-out:</span>{" "}
                          {summariseDamage(loan.damageOut)}
                        </p>
                      )}
                    </div>
                    {now != null &&
                      (due == null ? (
                        <StatusChip tone="neutral">No return date</StatusChip>
                      ) : overdue ? (
                        <StatusChip tone="red">Overdue {agoLabel(now - due)}</StatusChip>
                      ) : (
                        <StatusChip tone="amber">Due in {agoLabel(due - now)}</StatusChip>
                      ))}
                  </div>

                  <div className="mt-2.5 h-1.5 overflow-hidden rounded-[3px] bg-ws-hover">
                    <div
                      className={`h-1.5 rounded-[3px] ${overdue ? "bg-ws-red" : "bg-ws-amber"}`}
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                  <div className="mt-[5px] flex justify-between text-xs tracking-[0.04em] text-ws-text-3">
                    <span>Out {now == null ? "" : fmtDateTime(loan.loanedAt)}</span>
                    <span>Due {now == null ? "" : fmtDateTime(loan.dueBackAt)}</span>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    {loan.signatureUrl && (
                      <EvidenceChip tone="green" href={loan.signatureUrl}>
                        Signed ✓
                      </EvidenceChip>
                    )}
                    {loan.photoUrlsOut.length > 0 && (
                      // A chip linking only to the first photo would strand the
                      // rest, so it expands the full strip instead.
                      <EvidenceChip
                        tone="neutral"
                        onClick={() => setPhotosOpenId(photosOpen ? null : loan.id)}
                        pressed={photosOpen}
                      >
                        {loan.photoUrlsOut.length} photos
                      </EvidenceChip>
                    )}
                    {loan.licenceShareCode && (
                      <EvidenceChip tone="blue">
                        Share {loan.licenceShareCode.toUpperCase()}
                      </EvidenceChip>
                    )}
                    <span className="flex-1" />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={pending}
                      aria-expanded={dueEditId === loan.id}
                      onClick={() => {
                        closeReturn();
                        setDueEditId(dueEditId === loan.id ? null : loan.id);
                      }}
                    >
                      Change return date
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => (isReturning ? closeReturn() : openReturn(loan))}
                    >
                      {isReturning ? "Close" : "Return car"}
                    </Button>
                  </div>

                  {photosOpen && (
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {loan.photoUrlsOut.map((url, i) => (
                        <a key={url} href={url} target="_blank" rel="noreferrer">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={url}
                            alt={`Condition photo ${i + 1}`}
                            className="h-14 w-14 rounded-md border border-ws-border object-cover"
                          />
                        </a>
                      ))}
                    </div>
                  )}

                  {dueEditId === loan.id && (
                    <form
                      onSubmit={(e) => handleDueBack(e, loan.id)}
                      className="mt-3 flex flex-wrap items-end gap-2.5 border-t border-ws-border pt-3"
                    >
                      <label className="block text-xs text-ws-text-2">
                        Due back
                        <input
                          type="datetime-local"
                          name="dueBackAt"
                          required
                          defaultValue={loan.dueBackAt ? ukDateTime(new Date(loan.dueBackAt)) : ""}
                          className={`${INPUT_CLASS} mt-1`}
                          disabled={pending}
                        />
                      </label>
                      <Button type="submit" variant="outline" size="sm" loading={pending}>
                        Save date
                      </Button>
                      {error && <p role="alert" className="w-full text-xs text-ws-red">{error}</p>}
                    </form>
                  )}

                  {isReturning && (
                    <form
                      onSubmit={handleReturn}
                      className="mt-3 flex flex-col gap-2.5 border-t border-ws-border pt-3"
                    >
                      <input type="hidden" name="loanId" value={loan.id} />
                      <input type="hidden" name="fuelIn" value={fuelIn} />
                      {loan.conditionOut && (
                        <p className="text-xs text-ws-text-2">
                          <span className="uppercase tracking-[0.12em] text-ws-text-3">
                            At check-out
                          </span>{" "}
                          {loan.conditionOut}
                        </p>
                      )}
                      <div>
                        <div className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">
                          Fuel in · {fuelLabel(fuelIn)}
                        </div>
                        <div className="mt-[5px]">
                          <FuelChipPicker
                            value={fuelIn}
                            onChange={setFuelIn}
                            brandColor={brandColor}
                            onBrand={onBrand}
                            size="sm"
                            disabled={pending}
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-[1fr_1.6fr] gap-2.5">
                        <label className="block text-xs text-ws-text-2">
                          Odometer in
                          <input
                            type="number"
                            name="odometerIn"
                            min={0}
                            className={`${INPUT_CLASS} mt-1`}
                            disabled={pending}
                          />
                        </label>
                        <label className="block text-xs text-ws-text-2">
                          Condition / new damage
                          <input
                            name="conditionIn"
                            placeholder="e.g. none — as checked out"
                            className={`${INPUT_CLASS} mt-1`}
                            disabled={pending}
                          />
                        </label>
                      </div>

                      <div>
                        <div className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">
                          Damage at return
                        </div>
                        <p className="mt-[3px] text-xs text-ws-text-2">
                          Check-out markers are carried over and dimmed — add anything new.
                        </p>
                        <div className="mt-1.5">
                          <DamageMap
                            markers={damageIn}
                            onChange={setDamageIn}
                            baseline={loan.damageOut}
                            brandColor={brandColor}
                            onBrand={onBrand}
                            disabled={pending}
                          />
                        </div>
                      </div>

                      <label className="block text-xs text-ws-text-2">
                        Return photos (up to 6)
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          multiple
                          className="mt-1 block w-full text-xs text-ws-text-2 file:mr-3 file:rounded-lg file:border-0 file:bg-ws-hover file:px-3 file:py-1.5 file:text-xs file:text-ws-text"
                          onChange={(e) =>
                            setReturnPhotos(Array.from(e.target.files ?? []).slice(0, 6))
                          }
                          disabled={pending}
                        />
                        {returnPhotos.length > 0 && (
                          <span className="mt-1 block text-xs text-ws-green">
                            {returnPhotos.length} photo{returnPhotos.length === 1 ? "" : "s"} attached
                          </span>
                        )}
                      </label>

                      {error && <p role="alert" className="text-xs text-ws-red">{error}</p>}

                      <div className="flex items-center gap-2">
                        <Button type="submit" variant="outline" size="sm" disabled={pending}>
                          {pending ? "Saving…" : "Complete return"}
                        </Button>
                        <button
                          type="button"
                          onClick={closeReturn}
                          disabled={pending}
                          className="inline-flex h-7 items-center justify-center rounded-lg px-3 text-xs font-medium text-ws-text-2 hover:bg-ws-hover hover:text-ws-text disabled:opacity-60"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="flex min-w-0 flex-col gap-2.5">
        <h2 className={SECTION_LABEL_CLASS}>Diary</h2>
        <div className="rounded-[10px] border border-ws-border bg-ws-card px-4 py-[14px]">
          {/* Nothing until `now` lands: the day buckets are relative to it. */}
          {now == null ? null : diary.length === 0 ? (
            <p className="text-sm text-ws-text-2">Nothing in the diary yet.</p>
          ) : (
            diary.map((day) => (
              <div key={day.key} className="pb-0.5 pt-1.5">
                <div
                  className={`text-xs font-bold tracking-[0.04em] ${
                    day.today ? "text-ws-text" : "text-ws-text-3"
                  }`}
                >
                  {day.label}
                </div>
                <div className="mt-1.5 flex flex-col border-l border-ws-border">
                  {day.events.map((event, i) => (
                    <div
                      key={`${day.key}-${i}`}
                      className="-ml-[4.5px] flex items-start gap-2.5 py-[5px]"
                    >
                      <span
                        className={`mt-1 h-2 w-2 flex-none rounded-full border-2 border-ws-card ${
                          event.tone === "amber" ? "bg-ws-amber" : "bg-ws-green"
                        }`}
                      />
                      <span className="w-[38px] flex-none pt-px font-mono text-xs text-ws-text-3">
                        {new Date(event.at).toLocaleTimeString("en-GB", {
                          timeZone: "Europe/London",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                      <span className="min-w-0 text-sm leading-[1.45] text-ws-text">
                        {event.text}
                        {event.photos.map((url, n) => (
                          <span key={url}>
                            {" "}
                            <EvidenceChip tone="neutral" href={url}>
                              Photo {n + 1}
                            </EvidenceChip>
                          </span>
                        ))}
                        {event.signatureUrl && (
                          <>
                            {" "}
                            <EvidenceChip tone="green" href={event.signatureUrl}>
                              Signed ✓
                            </EvidenceChip>
                          </>
                        )}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
