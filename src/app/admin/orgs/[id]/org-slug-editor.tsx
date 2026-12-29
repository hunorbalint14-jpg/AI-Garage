"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AigSpinner } from "@/components/ui/aig-spinner";
import { useConfirm } from "@/components/confirm-provider";
import { updateOrgSlug } from "./actions";

const ROOT = (process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "").split(":")[0];

type Branch = { id: string; name: string; slug: string };

// Edit the organisation's slug — its subdomain. Locations are shown read-only as
// internal branch identifiers (they're no longer web addresses).
export function OrgSlugEditor({
  orgId,
  slug: current,
  branches,
}: {
  orgId: string;
  slug: string;
  branches: Branch[];
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const [slug, setSlug] = useState(current);
  const [pending, setPending] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty = slug.trim().toLowerCase() !== current;

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const next = slug.trim().toLowerCase();
    const ok = await confirm({
      title: `Change the address from ${current} to ${next}?`,
      description: `Links with ${current} will go to ${next}. Nobody can use ${current} again, and this can't be undone.`,
      confirmLabel: "Change address",
      destructive: true,
    });
    if (!ok) return;
    setPending(true);
    setMsg(null);
    const fd = new FormData();
    fd.set("orgId", orgId);
    fd.set("slug", slug);
    const result = await updateOrgSlug(fd);
    setPending(false);
    if ("error" in result) {
      setMsg({ ok: false, text: result.error });
      return;
    }
    setMsg({ ok: true, text: "Updated. The new address is live." });
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="rounded-lg border border-[#4a3a13] bg-[#2a2110] px-3 py-2 text-xs text-[#e8c97a]">
        Only change this when the garage asks. The old address will send people to the new one, and
        nobody can ever use the old one again.
      </p>

      <form onSubmit={onSubmit} className="rounded-lg border border-[#23272f] bg-[#15181d] p-3">
        <label htmlFor="org-slug" className="mb-2 block text-sm font-medium text-white">Address</label>
        <div className="flex flex-wrap items-center gap-2">
          <input
            id="org-slug"
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            spellCheck={false}
            autoCapitalize="none"
            className="w-44 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-sm text-white focus:border-[#22c55e] focus:outline-none"
          />
          {ROOT && <span className="font-mono text-xs text-[#8b93a1]">.{ROOT}</span>}
          <button
            type="submit"
            disabled={!dirty || pending}
            className="inline-flex items-center gap-2 rounded-lg border border-[#2a2f37] px-3 py-1.5 text-xs font-semibold text-[#e6e8eb] transition-colors hover:bg-white/[0.04] disabled:opacity-50"
          >
            {pending && <AigSpinner />}
            Save
          </button>
          {msg && <span role={msg.ok ? "status" : "alert"} className={`text-xs ${msg.ok ? "text-[#5fdd9d]" : "text-red-400"}`}>{msg.text}</span>}
        </div>
      </form>

      {branches.length > 0 && (
        <div className="rounded-lg border border-[#23272f] bg-[#15181d] p-3">
          <div className="mb-2 text-xs font-medium text-[#9aa1ad]">Branch codes (not web addresses)</div>
          <ul className="flex flex-col gap-1">
            {branches.map((b) => (
              <li key={b.id} className="flex items-center justify-between text-sm text-white">
                <span>{b.name}</span>
                <span className="font-mono text-xs text-[#8b93a1]">{b.slug}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
