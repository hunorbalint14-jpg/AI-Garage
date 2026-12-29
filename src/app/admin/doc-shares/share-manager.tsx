"use client";

import { useState, useTransition } from "react";
import { createShareAction, revokeShareAction } from "./actions";
import type { DocShare } from "@/lib/doc-shares";
import { useConfirm } from "@/components/confirm-provider";

const DOC_OPTIONS = [
  { value: "technical", label: "Technical reference" },
  { value: "userguide", label: "User manual (full)" },
  { value: "userguide-customer", label: "User manual (customer-only)" },
  // Add more entries here as DOC_MAP in src/app/docs/[slug]/route.ts grows.
];

const EXPIRY_OPTIONS = [
  { value: "1", label: "24 hours" },
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
  { value: "never", label: "Never (not recommended)" },
];

const inputCls =
  "w-full rounded-lg border border-[#2a2f37] bg-[#0f1115] px-3 py-2 text-sm text-[#e6e8eb] placeholder:text-[#8b93a1] focus:border-[#22c55e] focus:outline-none";

export function ShareManager({ shares }: { shares: DocShare[] }) {
  const confirm = useConfirm();
  const [issued, setIssued] = useState<{ url: string; slug: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [isPending, startTransition] = useTransition();

  const onSubmit = (formData: FormData) => {
    setError(null);
    setIssued(null);
    setCopied(false);
    startTransition(async () => {
      const res = await createShareAction(formData);
      if (res.ok) {
        setIssued({ url: res.url, slug: res.slug });
      } else {
        setError(res.error);
      }
    });
  };

  const onRevoke = async (id: string) => {
    const ok = await confirm({
      title: "Revoke this share link?",
      description: "Anyone who opens it will see a page saying the link no longer works.",
      confirmLabel: "Revoke link",
      destructive: true,
    });
    if (!ok) return;
    startTransition(async () => {
      const res = await revokeShareAction(id);
      if (!res.ok) setError(res.error);
    });
  };

  return (
    <div className="flex flex-col gap-6">
      {/* MINT FORM */}
      <section className="rounded-xl border border-[#23272f] bg-[#15181d] p-5">
        <h2 className="mb-4 text-sm font-semibold">Make a new link</h2>
        <form action={onSubmit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Document">
            <select name="doc_key" required className={inputCls} defaultValue="technical">
              {DOC_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </Field>
          <Field label="Expires after">
            <select name="expires_in_days" className={inputCls} defaultValue="7">
              {EXPIRY_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </Field>
          <Field label="Note (only admins see this)">
            <input
              name="label"
              type="text"
              maxLength={120}
              placeholder="e.g. Sent to John at Acme for review"
              className={inputCls}
            />
          </Field>
          <Field label="Most views allowed (optional)">
            <input
              name="max_views"
              type="number"
              min={1}
              placeholder="No limit"
              className={inputCls}
            />
          </Field>
          <div className="flex items-center gap-4 sm:col-span-2">
            <button
              type="submit"
              disabled={isPending}
              className="rounded-lg border border-[#2a5a3a] bg-[#13301f] px-3.5 py-2 text-sm font-semibold text-[#5fdd9d] transition-colors hover:bg-[#17402a] disabled:opacity-50"
            >
              {isPending ? "Making the link…" : "Make link"}
            </button>
            {error ? <span role="alert" className="text-sm text-[#ff7b7b]">{error}</span> : null}
          </div>
        </form>

        {/* ONE-TIME REVEAL */}
        {issued ? (
          <div className="mt-5 rounded-lg border border-[#2a5a3a] bg-[#13301f] p-4">
            <div className="mb-2 text-[11px] text-[#5fdd9d]">
              Shown once. Copy it now.
            </div>
            <div className="flex items-center gap-3">
              <code className="flex-1 overflow-x-auto rounded-lg border border-[#23272f] bg-[#0f1115] p-2 font-mono text-xs text-[#e6e8eb]">
                {issued.url}
              </code>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(issued.url);
                  } catch {
                    setError("The browser didn't allow copying. Select the link and copy it by hand.");
                    return;
                  }
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                }}
                className="rounded-lg border border-[#2a2f37] px-2.5 py-1.5 text-xs font-semibold text-[#c7ccd4] transition-colors hover:bg-white/[0.04] hover:text-white"
              >
                {copied ? "Copied ✓" : "Copy"}
              </button>
            </div>
            <p className="mt-2 text-xs text-[#9aa1ad]">
              If you lose this link, revoke it and make a new one.
            </p>
          </div>
        ) : null}
      </section>

      {/* TABLE */}
      <section className="overflow-hidden rounded-xl border border-[#23272f] bg-[#15181d]">
        <header className="border-b border-[#23272f] px-5 py-4">
          <h2 className="text-sm font-semibold">All links</h2>
          <p className="mt-0.5 text-xs text-[#8b93a1]">{shares.length} total</p>
        </header>
        {shares.length === 0 ? (
          <div className="px-5 py-10 text-sm text-[#8b93a1]">
            No links yet.
          </div>
        ) : (
          <div className="overflow-x-auto @container/list">
            <table className="phone-cards w-full text-sm">
              <thead>
                <tr className="bg-[#171b21] text-left text-[11px] text-[#8b93a1]">
                  <th className="px-5 py-2 font-medium">Document</th>
                  <th className="px-2 py-2 font-medium">Note</th>
                  <th className="px-2 py-2 font-medium">Made by</th>
                  <th className="px-2 py-2 font-medium">Status</th>
                  <th className="px-2 py-2 font-medium">Views</th>
                  <th className="px-2 py-2 font-medium">Expires</th>
                  <th className="px-2 py-2 font-medium">Last viewed</th>
                  <th className="px-5 py-2 font-medium"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {shares.map((s) => {
                  const status = shareStatus(s);
                  return (
                    <tr key={s.id} className="border-t border-[#23272f]">
                      <td className="px-5 py-3 align-top font-medium text-[#e6e8eb]">{DOC_OPTIONS.find((o) => o.value === s.doc_key)?.label ?? s.doc_key}</td>
                      <td className="px-2 py-3 align-top text-[#c7ccd4]">
                        {s.label ?? <span className="text-[#8b93a1]">No note</span>}
                      </td>
                      <td className="px-2 py-3 align-top text-xs text-[#9aa1ad]" data-label="Made by">
                        {/* Legacy rows made by garage owners before management moved here. */}
                        {s.organization_id ? "a garage" : "AI Garage"}
                      </td>
                      <td className="px-2 py-3 align-top narrow:order-1">
                        <StatusPill status={status} />
                      </td>
                      <td data-label="Views" className="px-2 py-3 align-top text-xs text-[#c7ccd4]">
                        {s.view_count}{s.max_views ? ` of ${s.max_views}` : ""}
                      </td>
                      <td data-label="Expires" className="px-2 py-3 align-top text-xs text-[#9aa1ad]">
                        {s.expires_at ? fmtWhen(s.expires_at) : "never"}
                      </td>
                      <td data-label="Last viewed" className="px-2 py-3 align-top text-xs text-[#9aa1ad]">
                        {s.last_viewed_at ? fmtWhen(s.last_viewed_at) : "never"}
                      </td>
                      <td className="px-5 py-3 align-top text-right">
                        {status === "active" ? (
                          <button
                            type="button"
                            onClick={() => onRevoke(s.id)}
                            className="rounded-lg border border-[#2a2f37] px-2.5 py-1 text-xs text-[#9aa1ad] transition-colors hover:border-[#5a2424] hover:bg-[#3a1a1a]/40 hover:text-[#ff7b7b]"
                          >
                            Revoke
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

const fmtWhen = (d: string) =>
  new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

// --- small ui helpers ------------------------------------------------------

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] text-[#8b93a1]">
        {label}
      </span>
      {children}
    </label>
  );
}

type ShareStatus = "active" | "expired" | "revoked" | "exhausted";

function shareStatus(s: DocShare): ShareStatus {
  if (s.revoked_at) return "revoked";
  if (s.expires_at && new Date(s.expires_at) <= new Date()) return "expired";
  if (s.max_views !== null && s.view_count >= s.max_views) return "exhausted";
  return "active";
}

function StatusPill({ status }: { status: ShareStatus }) {
  const tone: Record<ShareStatus, string> = {
    active: "border-[#2a5a3a] bg-[#13301f] text-[#5fdd9d]",
    expired: "border-[#2a2f37] bg-[#171b21] text-[#9aa1ad]",
    revoked: "border-[#5a2424] bg-[#3a1a1a] text-[#ff7b7b]",
    exhausted: "border-[#5a4a1f] bg-[#2e2410] text-[#f5c451]",
  };
  return (
    <span className={`inline-block rounded-full border px-2 py-0.5 text-[11px] ${tone[status]}`}>
      {{ active: "Active", expired: "Expired", revoked: "Revoked", exhausted: "View limit reached" }[status]}
    </span>
  );
}
