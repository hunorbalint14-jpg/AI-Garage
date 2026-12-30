"use client";

import { useState, useTransition } from "react";
import { renameLocation, setPrimaryLocation } from "./actions";
import { openBranchSetup } from "@/components/staff/setup-copilot/open-branch-setup";
import { isPrelive } from "@/lib/prelive";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trySave } from "@/lib/try-save";
import { SaveResult } from "./settings-card";

type Loc = { id: string; slug: string; name: string; address: string | null; reply_email: string | null; live_at: string | null };

// Settings → Branches: edit a branch's name, postal address and reply email, and choose the
// org's primary branch. The address prints on every client-facing comm, so a
// customer knows which site to attend. Slug/subdomain edits are intentionally
// absent (platform-admin-only).
export function LocationsManager({
  locations,
  primaryLocationId,
  canManage,
  guidedSetup = false,
}: {
  locations: Loc[];
  primaryLocationId: string | null;
  canManage: boolean;
  /** The owner can open the copilot on a branch that isn't live yet. */
  guidedSetup?: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [draftAddress, setDraftAddress] = useState("");
  const [draftReplyEmail, setDraftReplyEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  function startEdit(l: Loc) {
    setError(null);
    setInfo(null);
    setEditingId(l.id);
    setDraftName(l.name);
    setDraftAddress(l.address ?? "");
    setDraftReplyEmail(l.reply_email ?? "");
  }

  function saveRename(id: string) {
    const name = draftName.trim();
    if (!name) {
      setError("Enter a name for the branch.");
      return;
    }
    setError(null);
    const fd = new FormData();
    fd.set("locationId", id);
    fd.set("name", name);
    fd.set("address", draftAddress.trim());
    fd.set("replyEmail", draftReplyEmail.trim());
    startTransition(async () => {
      const res = await trySave(() => renameLocation(fd));
      if ("error" in res) setError(res.error);
      else {
        setEditingId(null);
        setInfo("Saved.");
      }
    });
  }

  function setUp(id: string) {
    setError(null);
    startTransition(async () => {
      const res = await openBranchSetup(id);
      if (res.error) setError(res.error);
    });
  }

  function makePrimary(id: string) {
    setError(null);
    const fd = new FormData();
    fd.set("locationId", id);
    startTransition(async () => {
      const res = await trySave(() => setPrimaryLocation(fd));
      if ("error" in res) setError(res.error);
      else setInfo("Saved.");
    });
  }

  return (
    <div className="flex flex-col gap-1.5">
            {locations.map((l) => {
        const isPrimary = l.id === primaryLocationId;
        const editing = editingId === l.id;
        return (
          <div
            key={l.id}
            className="flex flex-col gap-2 rounded-md border px-3 py-2 text-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-[1_1_12rem] items-center gap-2">
                {editing ? (
                  <Input
                    aria-label="Branch name"
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    disabled={pending}
                    className="h-8 max-w-xs"
                    autoFocus
                  />
                ) : (
                  <span className="truncate font-medium">{l.name}</span>
                )}
                {isPrimary && (
                  <span className="shrink-0 rounded bg-ws-amber-bg px-1.5 py-0.5 text-xs font-medium text-ws-amber dark:bg-amber-950/40 dark:text-amber-300">
                    Main branch
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {canManage &&
                  (editing ? (
                    <>
                      <Button type="button" size="sm" variant="outline" loading={pending} onClick={() => saveRename(l.id)}>
                        Save
                      </Button>
                      <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => setEditingId(null)}>
                        Cancel
                      </Button>
                    </>
                  ) : (
                    <>
                      {guidedSetup && locations.length > 1 && isPrelive(l) && (
                        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => setUp(l.id)}>
                          Guided setup
                        </Button>
                      )}
                      <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => startEdit(l)}>
                        Edit<span className="sr-only"> {l.name}</span>
                      </Button>
                      {!isPrimary && (
                        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => makePrimary(l.id)}>
                          Make main branch<span className="sr-only">: {l.name}</span>
                        </Button>
                      )}
                    </>
                  ))}
              </div>
            </div>

            {editing ? (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`addr-${l.id}`} className="text-xs text-muted-foreground">
                  Address (shown in emails, texts and WhatsApp messages to customers)
                </Label>
                <textarea
                  id={`addr-${l.id}`}
                  value={draftAddress}
                  onChange={(e) => setDraftAddress(e.target.value)}
                  disabled={pending}
                  rows={3}
                  placeholder={"12 High Street\nCamden\nNW1 0AB"}
                  className="w-full resize-none rounded-md border border-black/20 bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50 dark:border-white/25"
                />
                <Label htmlFor={`reply-${l.id}`} className="mt-1.5 text-xs text-muted-foreground">
                  Email for customers&apos; replies
                </Label>
                <Input
                  id={`reply-${l.id}`}
                  type="email"
                  value={draftReplyEmail}
                  onChange={(e) => setDraftReplyEmail(e.target.value)}
                  disabled={pending}
                  placeholder="bookings@yourgarage.co.uk"
                  aria-describedby={`reply-hint-${l.id}`}
                  className="max-w-sm"
                />
                <p id={`reply-hint-${l.id}`} className="text-xs text-muted-foreground">
                  When a customer replies to an email from this branch, it goes here. If you leave it empty, emails ask
                  them to call you instead.
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-1 text-xs text-muted-foreground">
                <p className="whitespace-pre-line">
                  {l.address?.trim() ? l.address : "No address yet. Add one so customers see it when they book."}
                </p>
                <p className="break-words">
                  {l.reply_email
                    ? `Customers' replies go to ${l.reply_email}`
                    : "No reply email set. Customers' replies to your emails reach nobody."}
                </p>
              </div>
            )}
          </div>
        );
      })}
      <SaveResult info={info} error={error} />
    </div>
  );
}
