"use client";

import { useState } from "react";
import { Check, ExternalLink, Send, Undo2, Upload, X } from "lucide-react";
import {
  ACCOUNTING_PROVIDERS,
  TEAM_ROLES,
  TEAM_ROLE_IDS,
  UNDOABLE_KINDS,
  formatDuration,
  parsePrice,
  type HandoffPayload,
  type InviteDraft,
  type Proposal,
  type ServiceDraft,
  type TeamRole,
} from "@/lib/setup-copilot-shared";

// The change cards the copilot shows, in the setup chat and under a support
// answer. They only draw a proposal and report the owner's clicks.

// Text colour that stays readable on the org's brand colour (the default brand
// colour is a dark grey, where black text disappears).
export function onBrand(hex: string): string {
  const m = hex.replace("#", "").match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return "#000";
  const [r, g, b] = m.slice(1).map((h) => parseInt(h, 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.5 ? "#000" : "#fff";
}

export function ProposalCardView({
  proposal: p,
  brandColor,
  disabled,
  onApply,
  onDismiss,
  onUndo,
  onStartHandoff,
  onUploadLogo,
  onSendInvite,
  onSkipInvite,
  onSetUpBranch,
}: {
  proposal: Proposal;
  brandColor: string;
  disabled: boolean;
  onApply: (edits?: unknown) => void;
  onDismiss: () => void;
  onUndo: () => void;
  onStartHandoff?: () => void;
  onUploadLogo?: (fd: FormData) => void;
  onSendInvite?: (index: number, edits: { name: string; email: string; role: TeamRole }) => void;
  onSkipInvite?: (index: number) => void;
  /** Offer the guided setup on a branch this card added. Left out during first-login setup. */
  onSetUpBranch?: (locationId: string) => void;
}) {
  const btn = "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium disabled:opacity-40";
  const addedBranchIds = p.kind === "branches" && p.status === "applied" ? ((p.before as { addedIds?: string[] } | undefined)?.addedIds ?? []) : [];
  if (p.payload.kind === "handoff" && onStartHandoff && onUploadLogo) {
    return (
      <HandoffCard
        proposal={p}
        handoff={p.payload}
        brandColor={brandColor}
        disabled={disabled}
        onStart={onStartHandoff}
        onUpload={onUploadLogo}
        onLater={onDismiss}
      />
    );
  }
  if (p.payload.kind === "team_invites" && onSendInvite && onSkipInvite) {
    return (
      <InvitesCard
        title={p.card.title}
        status={p.status}
        invites={p.payload.invites}
        brandColor={brandColor}
        disabled={disabled}
        onSend={onSendInvite}
        onSkip={onSkipInvite}
        onDismiss={onDismiss}
      />
    );
  }
  if (p.payload.kind === "services" && p.status === "pending") {
    return (
      <PriceListCard
        title={p.card.title}
        items={p.payload.items}
        pricesIncludeVat={p.payload.pricesIncludeVat}
        brandColor={brandColor}
        disabled={disabled}
        error={p.error}
        onApply={onApply}
        onDismiss={onDismiss}
      />
    );
  }
  return (
    <div className="self-start w-full max-w-[90%] rounded-xl border border-white/12 bg-white/[0.02] p-3.5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-sm font-semibold">{p.card.title}</span>
        <span className="flex-none whitespace-nowrap font-mono text-[10px] uppercase tracking-[0.14em] text-[#5a6170]">
          {p.status === "applied" ? "Saved" : p.status === "undone" ? "Undone" : p.status === "dismissed" ? "Dismissed" : "Check and apply"}
        </span>
      </div>
      <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-3 gap-y-1 text-[13px]">
        {p.card.lines.map((l) => (
          <div key={l.label} className="contents">
            <dt className="text-[#9aa1ad]">{l.label}</dt>
            <dd className="text-[#e6e8eb]">
              {l.value}
              {l.was !== undefined && <span className="block text-xs text-[#9aa1ad]">was {l.was}</span>}
            </dd>
          </div>
        ))}
      </dl>
      {p.error && <p className="mt-2 text-xs text-red-400">Couldn&apos;t save automatically: {p.error}</p>}
      <div className="mt-3 flex gap-2">
        {p.status === "pending" && (
          <>
            <button type="button" onClick={() => onApply()} disabled={disabled} className={btn} style={{ backgroundColor: brandColor, color: onBrand(brandColor) }}>
              <Check className="h-3.5 w-3.5" /> Apply
            </button>
            <button type="button" onClick={onDismiss} disabled={disabled} className={`${btn} border border-white/15 text-[#c2c7cf]`}>
              <X className="h-3.5 w-3.5" /> Dismiss
            </button>
          </>
        )}
        {p.status === "applied" && !UNDOABLE_KINDS.has(p.kind) && (
          <p className="text-xs text-[#9aa1ad]">
            {onSetUpBranch
              ? "Added. It stays prelive until you press Go live for it."
              : "Once this setup is done, set up each new branch from Settings > Locations."}
          </p>
        )}
        {p.status === "applied" && UNDOABLE_KINDS.has(p.kind) && (
          <button type="button" onClick={onUndo} disabled={disabled} className={`${btn} border border-white/15 text-[#c2c7cf]`}>
            <Undo2 className="h-3.5 w-3.5" /> Undo
          </button>
        )}
      </div>
      {onSetUpBranch && p.payload.kind === "branches" && addedBranchIds.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {addedBranchIds.map((id, i) => (
            <button
              key={id}
              type="button"
              onClick={() => onSetUpBranch(id)}
              disabled={disabled}
              className={btn}
              style={{ backgroundColor: brandColor, color: onBrand(brandColor) }}
            >
              Set up {p.payload.kind === "branches" ? (p.payload.branches[i]?.name ?? "this branch") : "this branch"}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// A proposed price list the owner fills in before Apply: a price box per row
// (blank = quoted per job) and a tick to keep or drop it. The copilot never
// fills a price the owner didn't give, so most boxes start empty.
function PriceListCard({
  title,
  items,
  pricesIncludeVat,
  brandColor,
  disabled,
  error,
  onApply,
  onDismiss,
}: {
  title: string;
  items: ServiceDraft[];
  pricesIncludeVat: boolean | null;
  brandColor: string;
  disabled: boolean;
  error?: string;
  onApply: (edits: { rows: { price: string; include: boolean }[] }) => void;
  onDismiss: () => void;
}) {
  const [rows, setRows] = useState(() => items.map((it) => ({ price: it.price === null ? "" : it.price.toFixed(2), include: true })));
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows((r) => r.map((row, j) => (j === i ? { ...row, ...patch } : row)));
  const bad = rows.map((r) => r.include && "error" in parsePrice(r.price));
  const kept = rows.filter((r) => r.include).length;
  const btn = "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium disabled:opacity-40";

  return (
    <div className="self-start w-full max-w-[90%] rounded-xl border border-white/12 bg-white/[0.02] p-3.5">
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="text-sm font-semibold">{title}</span>
        <span className="flex-none whitespace-nowrap font-mono text-[10px] uppercase tracking-[0.14em] text-[#5a6170]">Add prices and apply</span>
      </div>
      <p className="mb-3 text-xs text-[#9aa1ad]">
        Type what you charge{pricesIncludeVat === null ? "" : pricesIncludeVat ? ", including VAT" : ", before VAT"}. Leave a
        price blank for work you quote per job. You can change times and prices later on the Services page.
      </p>
      <ul className="flex flex-col gap-2">
        {items.map((it, i) => (
          <li key={it.name} className={`flex flex-wrap items-center gap-x-3 gap-y-1 ${rows[i].include ? "" : "opacity-45"}`}>
            <label className="flex min-w-0 flex-1 items-center gap-2 text-[13px]">
              <input
                type="checkbox"
                checked={rows[i].include}
                onChange={(e) => set(i, { include: e.target.checked })}
                disabled={disabled}
                className="h-3.5 w-3.5 accent-white"
              />
              <span className="truncate text-[#e6e8eb]">{it.name}</span>
              <span className="shrink-0 text-xs text-[#5a6170]">{formatDuration(it.durationMinutes)}</span>
            </label>
            <div className="flex items-center gap-1">
              <span className="text-sm text-[#9aa1ad]">£</span>
              <input
                inputMode="decimal"
                value={rows[i].price}
                onChange={(e) => set(i, { price: e.target.value })}
                disabled={disabled || !rows[i].include}
                placeholder="Quote"
                aria-label={`Price for ${it.name}`}
                aria-invalid={bad[i] || undefined}
                className={`w-24 rounded-md border bg-white/[0.04] px-2 py-1 text-right text-sm placeholder:text-[#5a6170] focus:outline-none ${bad[i] ? "border-red-400" : "border-white/12 focus:border-white/30"}`}
              />
            </div>
            {it.hint && <p className="w-full pl-5 text-[11px] text-[#5a6170]">{it.hint}</p>}
          </li>
        ))}
      </ul>
      {error && <p className="mt-2 text-xs text-red-400">{error}</p>}
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          onClick={() => onApply({ rows })}
          disabled={disabled || kept === 0 || bad.some(Boolean)}
          className={btn}
          style={{ backgroundColor: brandColor, color: onBrand(brandColor) }}
        >
          <Check className="h-3.5 w-3.5" /> Apply{kept > 0 && kept < items.length ? ` (${kept})` : ""}
        </button>
        <button type="button" onClick={onDismiss} disabled={disabled} className={`${btn} border border-white/15 text-[#c2c7cf]`}>
          <X className="h-3.5 w-3.5" /> Dismiss
        </button>
      </div>
    </div>
  );
}

const cardBox = "self-start w-full max-w-[90%] rounded-xl border border-white/12 bg-white/[0.02] p-3.5";
const smallBtn = "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium disabled:opacity-40";

function CardHeader({ title, tag }: { title: string; tag: string }) {
  return (
    <div className="mb-2 flex items-center justify-between gap-2">
      <span className="text-sm font-semibold">{title}</span>
      <span className="flex-none whitespace-nowrap font-mono text-[10px] uppercase tracking-[0.14em] text-[#5a6170]">{tag}</span>
    </div>
  );
}

// A step only the owner can do. Stripe, accounting and the import leave the
// chat and come back to it; the logo uploads right here.
function HandoffCard({
  proposal: p,
  handoff: h,
  brandColor,
  disabled,
  onStart,
  onUpload,
  onLater,
}: {
  proposal: Proposal;
  handoff: HandoffPayload;
  brandColor: string;
  disabled: boolean;
  onStart: () => void;
  onUpload: (fd: FormData) => void;
  onLater: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const pending = p.status === "pending";
  const tag = p.status === "applied" ? "Done" : p.status === "dismissed" ? "Later" : "Your step";
  const label =
    h.target === "stripe"
      ? "Connect Stripe"
      : h.target === "accounting"
        ? `Connect ${ACCOUNTING_PROVIDERS[h.provider ?? "xero"]}`
        : h.target === "import"
          ? "Open the import"
          : "Upload logo";
  return (
    <div className={cardBox}>
      <CardHeader title={p.card.title} tag={tag} />
      {p.card.lines.map((l) => (
        <p key={l.label} className="text-[13px] text-[#c2c7cf]">
          {l.value}
        </p>
      ))}
      {pending && h.target === "logo" && (
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp,image/svg+xml"
          aria-label="Logo file"
          disabled={disabled}
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className="mt-3 block w-full text-xs text-[#9aa1ad] file:mr-3 file:rounded-md file:border file:border-white/15 file:bg-transparent file:px-2.5 file:py-1 file:text-xs file:text-[#e6e8eb]"
        />
      )}
      {pending && (
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            disabled={disabled || (h.target === "logo" && !file)}
            onClick={() => {
              if (h.target !== "logo") return onStart();
              if (!file) return;
              const fd = new FormData();
              fd.set("logo", file);
              onUpload(fd);
            }}
            className={smallBtn}
            style={{ backgroundColor: brandColor, color: onBrand(brandColor) }}
          >
            {h.target === "logo" ? <Upload className="h-3.5 w-3.5" /> : <ExternalLink className="h-3.5 w-3.5" />} {label}
          </button>
          <button type="button" onClick={onLater} disabled={disabled} className={`${smallBtn} border border-white/15 text-[#c2c7cf]`}>
            Later
          </button>
        </div>
      )}
    </div>
  );
}

// Drafted team invites. Nothing is emailed until the owner presses a row's
// Send; they can fix the name, address or role first.
function InvitesCard({
  title,
  status,
  invites,
  brandColor,
  disabled,
  onSend,
  onSkip,
  onDismiss,
}: {
  title: string;
  status: Proposal["status"];
  invites: InviteDraft[];
  brandColor: string;
  disabled: boolean;
  onSend: (index: number, edits: { name: string; email: string; role: TeamRole }) => void;
  onSkip: (index: number) => void;
  onDismiss: () => void;
}) {
  const [rows, setRows] = useState(() => invites.map((d) => ({ name: d.name ?? "", email: d.email, role: d.role })));
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows((r) => r.map((row, j) => (j === i ? { ...row, ...patch } : row)));
  const open = status === "pending";
  const input = "rounded-md border border-white/12 bg-white/[0.04] px-2 py-1 text-[13px] placeholder:text-[#5a6170] focus:border-white/30 focus:outline-none";
  return (
    <div className={cardBox}>
      <CardHeader title={title} tag={status === "applied" ? "Done" : status === "dismissed" ? "Dismissed" : "Send each one"} />
      <p className="mb-3 text-xs text-[#9aa1ad]">Nothing is emailed until you press Send. Each person gets a link to set their own password.</p>
      <ul className="flex flex-col gap-3">
        {invites.map((d, i) => {
          const editable = open && d.status === "draft";
          return (
            <li key={`${d.email}-${i}`} className={`flex flex-col gap-1.5 ${d.status === "skipped" ? "opacity-45" : ""}`}>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={rows[i].name}
                  onChange={(e) => set(i, { name: e.target.value })}
                  disabled={!editable || disabled}
                  placeholder="Name"
                  aria-label={`Name for invite ${i + 1}`}
                  className={`${input} w-32`}
                />
                <input
                  value={rows[i].email}
                  onChange={(e) => set(i, { email: e.target.value })}
                  disabled={!editable || disabled}
                  type="email"
                  aria-label={`Email for invite ${i + 1}`}
                  className={`${input} min-w-0 flex-1`}
                />
                <select
                  value={rows[i].role}
                  onChange={(e) => set(i, { role: e.target.value as TeamRole })}
                  disabled={!editable || disabled}
                  aria-label={`Role for invite ${i + 1}`}
                  className={`${input} bg-[#14171c]`}
                >
                  {TEAM_ROLE_IDS.map((r) => (
                    <option key={r} value={r}>
                      {TEAM_ROLES[r]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-2">
                {editable ? (
                  <>
                    <button
                      type="button"
                      onClick={() => onSend(i, rows[i])}
                      disabled={disabled || !rows[i].email.trim()}
                      className={smallBtn}
                      style={{ backgroundColor: brandColor, color: onBrand(brandColor) }}
                    >
                      <Send className="h-3.5 w-3.5" /> Send invite
                    </button>
                    <button type="button" onClick={() => onSkip(i)} disabled={disabled} className={`${smallBtn} border border-white/15 text-[#c2c7cf]`}>
                      Skip
                    </button>
                  </>
                ) : (
                  <span className="text-xs text-[#9aa1ad]">{d.status === "sent" ? "Invite sent" : d.status === "skipped" ? "Skipped" : "Not sent"}</span>
                )}
                {d.error && <span className="text-xs text-red-400">{d.error}</span>}
              </div>
            </li>
          );
        })}
      </ul>
      {open && invites.every((d) => d.status === "draft") && (
        <button type="button" onClick={onDismiss} disabled={disabled} className={`${smallBtn} mt-3 border border-white/15 text-[#c2c7cf]`}>
          <X className="h-3.5 w-3.5" /> Dismiss all
        </button>
      )}
    </div>
  );
}
