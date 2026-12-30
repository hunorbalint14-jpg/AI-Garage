"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  PERMISSION_GROUPS,
  PERMISSION_LABELS,
  HARD_OWNER_ADMIN_PERMS,
  type Permissions,
  type PermissionKey,
} from "@/app/staff/staff-members/constants";
import { createRoleTemplate, updateRoleTemplate, deleteRoleTemplate, cloneRoleTemplate } from "./actions";
import { useConfirm } from "@/components/confirm-provider";
import { NameDialog } from "@/components/staff/name-dialog";
import { trySave } from "@/lib/try-save";
import { SaveResult } from "../settings-card";

export type RoleTemplateView = {
  id: string;
  organization_id: string | null;
  key: string;
  label: string;
  description: string | null;
  permissions: Permissions;
  is_system: boolean;
  sort_order: number;
  updated_at: string;
};

const emptyPerms: Permissions = PERMISSION_GROUPS.flatMap((g) => g.keys).reduce((acc, k) => {
  acc[k] = false;
  return acc;
}, {} as Permissions);

export function TemplateEditor({
  system,
  custom,
}: {
  system: RoleTemplateView[];
  custom: RoleTemplateView[];
}) {
  const confirm = useConfirm();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [copying, setCopying] = useState<RoleTemplateView | null>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState<{ label: string; description: string; permissions: Permissions }>({
    label: "",
    description: "",
    permissions: emptyPerms,
  });

  function startCreate() {
    setError(null);
    setSuccess(null);
    setEditingId(null);
    setCreating(true);
    setDraft({ label: "", description: "", permissions: emptyPerms });
  }

  function startEdit(t: RoleTemplateView) {
    setError(null);
    setSuccess(null);
    setCreating(false);
    setEditingId(t.id);
    setDraft({
      label: t.label,
      description: t.description ?? "",
      permissions: t.permissions,
    });
  }

  function cancel() {
    setEditingId(null);
    setCreating(false);
    setError(null);
  }

  function copy(t: RoleTemplateView, name: string) {
    setCopying(null);
    setError(null);
    setSuccess(null);
    startTransition(async () => {
      const res = await trySave(() => cloneRoleTemplate(t.id, name));
      if ("error" in res) setError(res.error);
      else setSuccess(`"${name}" added.`);
    });
  }

  async function remove(t: RoleTemplateView) {
    const ok = await confirm({
      title: `Delete the role "${t.label}"?`,
      description: "People who have it keep what they can do now.",
      confirmLabel: "Delete role",
      destructive: true,
    });
    if (!ok) return;
    setError(null);
    startTransition(async () => {
      const res = await trySave(() => deleteRoleTemplate(t.id));
      if ("error" in res) setError(res.error);
      else setSuccess(`"${t.label}" deleted.`);
    });
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const fd = new FormData();
    fd.set("label", draft.label);
    fd.set("description", draft.description);
    for (const [k, v] of Object.entries(draft.permissions)) {
      if (v) fd.set(`perm_${k}`, "on");
    }
    startTransition(async () => {
      const res = creating
        ? await trySave(() => createRoleTemplate(fd))
        : editingId
        ? await trySave(() => updateRoleTemplate(editingId, fd))
        : null;
      if (!res) return;
      if ("error" in res) setError(res.error);
      else {
        setSuccess(creating ? "Role added." : "Role saved.");
        cancel();
      }
    });
  }

  const togglePerm = (k: PermissionKey) =>
    setDraft((d) => ({ ...d, permissions: { ...d.permissions, [k]: !d.permissions[k] } }));

  return (
    <div className="flex flex-col gap-6">
      {/* An open form shows its own error, beside its buttons. */}
      <SaveResult info={success} error={creating || editingId ? null : error} />
      {copying && (
        <NameDialog
          title={`Copy "${copying.label}"`}
          label="Name of the new role"
          initial={`${copying.label} (copy)`}
          confirmLabel="Copy role"
          onSubmit={(name) => copy(copying, name)}
          onClose={() => setCopying(null)}
        />
      )}

      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold">Your own roles</h2>
          {!creating && !editingId && (
            <Button size="sm" onClick={startCreate}>+ New role</Button>
          )}
        </div>

        {custom.length === 0 && !creating && (
          <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
            None yet. Copy a ready-made role below, or start a new one.
          </p>
        )}

        <ul className="flex flex-col gap-2">
          {custom.map((t) => (
            <li key={t.id} className="rounded-lg border bg-card p-3">
              {editingId === t.id ? (
                <form onSubmit={submit}>
                  <DraftFields
                    draft={draft}
                    setDraft={setDraft}
                    togglePerm={togglePerm}
                    pending={pending}
                  />
                  {error && <p role="alert" className="mt-3 text-sm text-ws-red">{error}</p>}
                  <div className="mt-3 flex gap-2">
                    <Button type="submit" size="sm" loading={pending}>Save</Button>
                    <Button type="button" variant="outline" size="sm" onClick={cancel} disabled={pending}>Cancel</Button>
                  </div>
                </form>
              ) : (
                <RowSummary template={t}>
                  <Button variant="outline" size="xs" disabled={pending} onClick={() => startEdit(t)}>Edit<span className="sr-only"> {t.label}</span></Button>
                  <Button variant="outline" size="xs" disabled={pending} onClick={() => setCopying(t)}>Copy<span className="sr-only"> {t.label}</span></Button>
                  <Button variant="destructive" size="xs" disabled={pending} onClick={() => remove(t)}>Delete<span className="sr-only"> {t.label}</span></Button>
                </RowSummary>
              )}
            </li>
          ))}

          {creating && (
            <li className="rounded-lg border border-primary/40 bg-card p-3">
              <form onSubmit={submit}>
                <DraftFields draft={draft} setDraft={setDraft} togglePerm={togglePerm} pending={pending} />
                {error && <p role="alert" className="mt-3 text-sm text-ws-red">{error}</p>}
                <div className="mt-3 flex gap-2">
                  <Button type="submit" size="sm" disabled={!draft.label.trim()} loading={pending}>
                    Add role
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={cancel} disabled={pending}>Cancel</Button>
                </div>
              </form>
            </li>
          )}
        </ul>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-base font-semibold">Ready-made roles</h2>
        <p className="text-xs text-muted-foreground">
          You can&apos;t change these. Copy one to make your own.
        </p>
        <ul className="flex flex-col gap-2">
          {system.map((t) => (
            <li key={t.id} className="rounded-lg border bg-muted/20 p-3">
              <RowSummary template={t}>
                <Button variant="outline" size="xs" disabled={pending} onClick={() => setCopying(t)}>Copy<span className="sr-only"> {t.label}</span></Button>
              </RowSummary>
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-lg border p-4 text-xs text-muted-foreground space-y-2">
        <p className="font-medium text-foreground">When you change a role</p>
        <p>
          People who already have the role keep what they could do before. Give them the role again on the Team page to
          pass on the change. This stops anyone getting more access by accident.
        </p>
        <p>
          Only owners and admins can use these, whatever the role says:{" "}
          {HARD_OWNER_ADMIN_PERMS.map((k) => PERMISSION_LABELS[k].label).join(", ")}.
        </p>
      </section>
    </div>
  );
}

function RowSummary({ template, children }: { template: RoleTemplateView; children?: React.ReactNode }) {
  const enabledCount = Object.values(template.permissions).filter(Boolean).length;
  const total = Object.values(template.permissions).length;
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap">
          <h3 className="text-sm font-medium">{template.label}</h3>
          <span className="text-xs text-muted-foreground">{enabledCount} of {total} permissions</span>
        </div>
        {template.description && (
          <p className="mt-0.5 text-xs text-muted-foreground">{template.description}</p>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

function DraftFields({
  draft,
  setDraft,
  togglePerm,
  pending,
}: {
  draft: { label: string; description: string; permissions: Permissions };
  setDraft: (d: { label: string; description: string; permissions: Permissions }) => void;
  togglePerm: (k: PermissionKey) => void;
  pending: boolean;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-1 sm:grid-cols-[1fr_2fr] gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="tpl-label">Name</Label>
          <Input
            id="tpl-label"
            value={draft.label}
            onChange={(e) => setDraft({ ...draft, label: e.target.value })}
            placeholder="e.g. Lead Tech"
            disabled={pending}
            required
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="tpl-desc">Description (optional)</Label>
          <Input
            id="tpl-desc"
            value={draft.description}
            onChange={(e) => setDraft({ ...draft, description: e.target.value })}
            placeholder="Who this role is for"
            disabled={pending}
          />
        </div>
      </div>
      <div className="flex flex-col gap-3">
        {PERMISSION_GROUPS.map((g) => (
          <div key={g.label} className="rounded-md border p-3">
            <p className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3 mb-2">{g.label}</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
              {g.keys.map((k) => {
                const meta = PERMISSION_LABELS[k];
                const locked = HARD_OWNER_ADMIN_PERMS.includes(k);
                return (
                  <label
                    key={k}
                    className={`flex items-start gap-2 rounded-md border p-2 ${locked ? "opacity-60" : "cursor-pointer hover:bg-muted/40"} transition-colors`}
                    title={locked ? "Only owners and admins can do this" : meta.desc}
                  >
                    <input
                      type="checkbox"
                      checked={!locked && draft.permissions[k]}
                      onChange={() => togglePerm(k)}
                      disabled={pending || locked}
                      className="mt-0.5 shrink-0"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-medium leading-tight">
                        {meta.label}
                        {locked && <span className="ml-1 text-xs text-muted-foreground">(owners and admins only)</span>}
                      </p>
                      <p className="text-xs text-muted-foreground mt-0.5">{meta.desc}</p>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
