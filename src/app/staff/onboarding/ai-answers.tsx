"use client";

import { useEffect, useEffectEvent, useId, useRef, useState, useTransition } from "react";
import { AigSpinner } from "@/components/ui/aig-spinner";
import { onBrand } from "@/components/staff/setup-copilot/proposal-card";
import { loadAiAnswers, saveOnboarding } from "./actions";
import {
  type AiProfileAnswers,
  SPECIALISM_OPTIONS,
  TONE_OPTIONS,
  SERVICE_OPTIONS,
  AMENITY_OPTIONS,
  DIAGNOSTIC_OPTIONS,
  BOOKING_PREFERENCE_OPTIONS,
} from "@/lib/ai-profile-shared";
import { trySave } from "@/lib/try-save";

const inputCls =
  "w-full rounded-lg border border-white/12 bg-white/[0.04] px-3 py-2 text-base text-ws-text placeholder:text-ws-text-3 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white/70 disabled:opacity-50 md:text-sm";

/** The keys whose value differs, so a save never overwrites what the chat has recorded since. */
function changedAnswers(before: AiProfileAnswers, after: AiProfileAnswers): Partial<AiProfileAnswers> {
  return Object.fromEntries(
    Object.entries(after).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(before[k as keyof AiProfileAnswers])),
  );
}

// "Your answers" in the setup copilot: everything the AI has been told about the
// garage on one page, to change one thing quickly or when the chat isn't available.
export function AiAnswers({
  brandColor,
  visible,
  saveLabel = "Save",
  savedText = "Saved.",
  onSaved,
}: {
  brandColor: string;
  /** Kept mounted while the chat shows, so half-typed answers survive. */
  visible: boolean;
  saveLabel?: string;
  savedText?: string;
  onSaved?: () => void;
}) {
  const [saving, startSave] = useTransition();
  const [loading, startLoad] = useTransition();
  const pending = saving || loading;
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ answers: AiProfileAnswers; brief: string | null } | null>(null);
  const [draft, setDraft] = useState<AiProfileAnswers | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  const unsaved = !!saved && !!draft && Object.keys(changedAnswers(saved.answers, draft)).length > 0;
  const leaving = useRef(false);

  function load() {
    // Unsaved edits stay; otherwise pick up what the chat has recorded.
    if (unsaved) return;
    startLoad(async () => {
      const res = await trySave(() => loadAiAnswers());
      if ("error" in res) return setError(res.error);
      setError(null);
      setSaved(res);
      setDraft(res.answers);
    });
  }
  const loadOnShow = useEffectEvent(load);
  useEffect(() => {
    if (visible) loadOnShow();
  }, [visible]);

  useEffect(() => {
    if (!unsaved) return;
    const ask = (e: BeforeUnloadEvent) => {
      if (!leaving.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [unsaved]);

  if (!visible) return null;
  if (!saved || !draft) {
    return error ? (
      <div className="mt-6 flex flex-col items-start gap-3">
        <p role="alert" className="text-sm text-red-400">{error}</p>
        <button type="button" onClick={() => { setError(null); load(); }} className="min-h-11 rounded-md border border-white/15 px-4 text-sm font-medium hover:border-white/40">
          Try again
        </button>
      </div>
    ) : (
      <div className="mt-6 flex items-center gap-2 text-xs text-ws-text-3">
        <AigSpinner className="h-3.5 w-3.5" /> Loading your answers…
      </div>
    );
  }

  const a = draft;
  const brief = saved.brief;
  const set = <K extends keyof AiProfileAnswers>(k: K, v: AiProfileAnswers[K]) => {
    setJustSaved(false);
    setDraft((p) => p && { ...p, [k]: v });
  };

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!saved || !draft) return;
    setError(null);
    startSave(async () => {
      const res = await trySave(() => saveOnboarding(changedAnswers(saved.answers, draft)));
      if ("error" in res) return setError(res.error);
      setSaved(res);
      setDraft(res.answers);
      setJustSaved(true);
      if (onSaved) {
        leaving.current = true;
        onSaved();
      }
    });
  }

  return (
    <>
        {brief && brief.trim() && (
          <div className="mt-6 rounded-xl border border-white/10 bg-white/[0.03] p-4">
            <p className="mb-2 text-sm font-medium">How your AI describes you</p>
            <p className="whitespace-pre-line text-sm leading-relaxed text-ws-text">{brief.trim()}</p>
            <p className="mt-3 text-xs text-ws-text-3">
              Written from your answers below and used by every AI feature. It&apos;s rewritten when you save.
            </p>
          </div>
        )}

        <form onSubmit={submit} className="mt-7 flex flex-col gap-7">
          <CheckGroup label="What does your garage specialise in?" options={SPECIALISM_OPTIONS}
            selected={a.specialisms} onChange={(arr) => set("specialisms", arr)} disabled={pending} />
          {a.specialisms.includes("Marque specialist") && (
            <Field label="Which marques?">
              <input className={inputCls} value={a.marques} disabled={pending}
                placeholder="e.g. BMW, Mini, Audi" onChange={(e) => set("marques", e.target.value)} />
            </Field>
          )}

          <CheckGroup label="Services you offer" options={SERVICE_OPTIONS}
            selected={a.services} onChange={(arr) => set("services", arr)} disabled={pending} />

          <Field label="What do you NOT do? (so the AI never promises it)">
            <textarea className={inputCls} rows={2} value={a.doesNotDo} disabled={pending}
              placeholder="e.g. no bodywork, no HGV, no tyres under 16″" onChange={(e) => set("doesNotDo", e.target.value)} />
          </Field>

          <Field label="Tone of voice for customer messages">
            <select className={inputCls} value={a.tone} disabled={pending} onChange={(e) => set("tone", e.target.value)}>
              {withCurrent(TONE_OPTIONS, a.tone).map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </Field>

          <details className="rounded-xl border border-white/10 px-4 py-3">
            <summary className="cursor-pointer py-1.5 text-sm font-medium">
              More about your garage (optional, 12 questions)
            </summary>
            <div className="mt-5 flex flex-col gap-7 pb-2">
              <Field label="Signature / upsell services to promote (optional)">
                <input className={inputCls} value={a.signatureServices} disabled={pending}
                  placeholder="e.g. winter health check, AC regas" onChange={(e) => set("signatureServices", e.target.value)} />
              </Field>
              <CheckGroup label="Amenities" options={AMENITY_OPTIONS}
                selected={a.amenities} onChange={(arr) => set("amenities", arr)} disabled={pending} />
              <Field label="Typical lead time for a booking (optional)">
                <input className={inputCls} value={a.leadTime} disabled={pending}
                  placeholder="e.g. usually within 3–5 days" onChange={(e) => set("leadTime", e.target.value)} />
              </Field>
              <CheckGroup label="Diagnostic & specialist capabilities" options={DIAGNOSTIC_OPTIONS}
                selected={a.diagnostics} onChange={(arr) => set("diagnostics", arr)} disabled={pending} />
              <Field label="Parts policy (optional)">
                <input className={inputCls} value={a.partsPolicy} disabled={pending}
                  placeholder="e.g. OEM where possible; customer-supplied parts not fitted" onChange={(e) => set("partsPolicy", e.target.value)} />
              </Field>
              <Field label="Tyres you sell (optional)">
                <input className={inputCls} value={a.tyres} disabled={pending}
                  placeholder="e.g. budget to premium — Michelin, Continental, Avon" onChange={(e) => set("tyres", e.target.value)} />
              </Field>
              <Field label="How should customers book?">
                <select className={inputCls} value={a.bookingPreference} disabled={pending} onChange={(e) => set("bookingPreference", e.target.value)}>
                  {withCurrent(BOOKING_PREFERENCE_OPTIONS, a.bookingPreference).map((b) => <option key={b} value={b}>{b}</option>)}
                </select>
              </Field>
              <Field label="What do you like to promote? (optional)">
                <textarea className={inputCls} rows={2} value={a.promotions} disabled={pending}
                  placeholder="e.g. seasonal MOT offers, winter checks, AC regas in spring" onChange={(e) => set("promotions", e.target.value)} />
              </Field>
              <Field label="Receptionist greeting / persona (optional)">
                <input className={inputCls} value={a.receptionistStyle} disabled={pending}
                  placeholder='e.g. "Hi, you’re through to Alex at …" — warm, helpful' onChange={(e) => set("receptionistStyle", e.target.value)} />
              </Field>
              <Field label="When should the receptionist hand off to a human? (optional)">
                <input className={inputCls} value={a.escalation} disabled={pending}
                  placeholder="e.g. complaints, breakdowns, anything urgent" onChange={(e) => set("escalation", e.target.value)} />
              </Field>
              <Field label="Anything the AI should NEVER say? (optional)">
                <textarea className={inputCls} rows={2} value={a.neverSay} disabled={pending}
                  placeholder="e.g. never guarantee a pass, never quote firm prices over chat" onChange={(e) => set("neverSay", e.target.value)} />
              </Field>
              <Field label="Anything else worth knowing? (optional)">
                <textarea className={inputCls} rows={2} value={a.extraNotes} disabled={pending}
                  onChange={(e) => set("extraNotes", e.target.value)} />
              </Field>
            </div>
          </details>

          {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
          {justSaved && <p role="status" className="text-sm text-ws-text">{savedText}</p>}

          <div className="sticky bottom-0 -mx-5 border-t border-ws-border bg-ws-page/95 px-5 py-4 backdrop-blur">
            <button
              type="submit"
              disabled={pending}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg py-3 text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-60"
              style={{ backgroundColor: brandColor, color: onBrand(brandColor) }}
            >
              {saving && <AigSpinner />}
              {saving ? "Saving…" : saveLabel}
            </button>
          </div>
        </form>
    </>
  );
}

// The chat can record an answer in the owner's own words, which isn't in the list.
const withCurrent = (options: string[], value: string) => (options.includes(value) ? options : [value, ...options]);

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-ws-text">{label}</span>
      {children}
    </label>
  );
}

function CheckGroup({
  label,
  options,
  selected,
  onChange,
  disabled,
}: {
  label: string;
  options: string[];
  selected: string[];
  // Receives the full next array (preset selections + any custom "Other" items).
  onChange: (next: string[]) => void;
  disabled: boolean;
}) {
  const labelId = useId();
  // Split the stored array into known presets and free-text "Other" entries.
  const presetSel = selected.filter((v) => options.includes(v));
  const customs = selected.filter((v) => !options.includes(v));
  const [otherOpen, setOtherOpen] = useState(customs.length > 0);
  const [otherText, setOtherText] = useState(customs.join(", "));

  const parse = (text: string) =>
    text
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  const emit = (presets: string[], text: string) => onChange([...presets, ...parse(text)]);

  const togglePreset = (o: string) => {
    const next = presetSel.includes(o) ? presetSel.filter((x) => x !== o) : [...presetSel, o];
    emit(next, otherText);
  };
  const toggleOther = () => {
    if (otherOpen) {
      setOtherOpen(false);
      setOtherText("");
      emit(presetSel, ""); // drop custom entries when "Other" is switched off
    } else {
      setOtherOpen(true);
    }
  };

  const chipCls = (on: boolean) =>
    "min-h-11 rounded-full border px-4 text-sm transition-colors disabled:opacity-50 md:min-h-8 md:px-3 " +
    (on
      ? "border-white/20 bg-white/[0.12] text-white font-medium"
      : "border-white/10 bg-white/[0.03] text-ws-text-2 hover:bg-white/[0.07]");

  return (
    <div role="group" aria-labelledby={labelId} className="flex flex-col gap-2">
      <span id={labelId} className="text-sm font-medium text-ws-text">{label}</span>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <button key={o} type="button" disabled={disabled} onClick={() => togglePreset(o)} aria-pressed={presetSel.includes(o)} className={chipCls(presetSel.includes(o))}>
            {o}
          </button>
        ))}
        <button type="button" disabled={disabled} onClick={toggleOther} aria-pressed={otherOpen} className={chipCls(otherOpen)}>
          + Other
        </button>
      </div>
      {otherOpen && (
        <input
          className={inputCls}
          value={otherText}
          aria-label={`${label}: other`}
          disabled={disabled}
          placeholder="Add your own, separated by commas"
          onChange={(e) => {
            setOtherText(e.target.value);
            emit(presetSel, e.target.value);
          }}
        />
      )}
    </div>
  );
}
