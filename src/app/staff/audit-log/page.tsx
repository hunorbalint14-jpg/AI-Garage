import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaffContext } from "@/lib/staff-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { PageHeader } from "@/components/staff/page-header";
import { AUDIT_GROUPS, auditActionsIn } from "@/lib/audit-labels";
import { AuditSearch } from "./audit-search";
import { AuditTable, type AuditRow } from "./audit-table";

export const metadata = { title: "Audit log" };

export const dynamic = "force-dynamic";

export default async function AuditLogPage({
  searchParams,
}: {
  searchParams: Promise<{ action?: string; actor?: string; group?: string; cursor?: string }>;
}) {
  const ctx = await requireStaffContext();
  // Defence in depth — RLS already filters but we also block the page.
  if (ctx.orgRole !== "owner" && ctx.orgRole !== "admin") notFound();

  const sp = await searchParams;
  const actionFilter = sp.action?.trim();
  const actorFilter = sp.actor?.trim();
  const groupFilter = sp.group?.trim();
  const cursor = sp.cursor;

  const admin = createAdminClient();
  let query = admin
    .from("audit_log")
    .select("id, organization_id, actor_user_id, actor_email, action, entity_type, entity_id, metadata, ip_address, user_agent, created_at")
    .eq("organization_id", ctx.organization.id)
    .order("created_at", { ascending: false })
    .limit(100);

  if (cursor) query = query.lt("created_at", cursor);
  if (actionFilter) query = query.eq("action", actionFilter);
  if (actorFilter) query = query.ilike("actor_email", `%${actorFilter}%`);
  const group = AUDIT_GROUPS.find((g) => g.toLowerCase() === groupFilter?.toLowerCase());
  if (group) query = query.in("action", auditActionsIn(group));

  const { data, error } = await query;
  if (error) throw new Error(`Audit log: ${error.message}`);
  const rows = (data ?? []) as AuditRow[];

  const lastCreatedAt = rows.length === 100 ? rows[rows.length - 1].created_at : null;

  return (
    <div className="flex flex-col gap-6 max-w-6xl">
      <PageHeader
        title="Audit log"
        description="Who did what, and when. Only owners and admins can see it, and nobody can change it."
      />

      <div className="rounded-lg border p-4 flex flex-col gap-3">
        <h2 className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">Show</h2>
        <div className="flex flex-wrap gap-1">
          <Link
            aria-current={!group && !actionFilter ? "page" : undefined}
            href={`/staff/audit-log${actorFilter ? `?actor=${encodeURIComponent(actorFilter)}` : ""}`}
            className={
              "rounded-full px-3 py-1.5 text-xs font-medium " +
              (!group && !actionFilter ? "bg-foreground text-background" : "bg-muted text-muted-foreground hover:bg-muted/70")
            }
          >
            All
          </Link>
          {AUDIT_GROUPS.map((g) => {
            const params = new URLSearchParams();
            params.set("group", g);
            if (actorFilter) params.set("actor", actorFilter);
            const active = g === group;
            return (
              <Link
                key={g}
                aria-current={active ? "page" : undefined}
                href={`/staff/audit-log?${params.toString()}`}
                className={
                  "rounded-full px-3 py-1.5 text-xs font-medium " +
                  (active ? "bg-foreground text-background" : "bg-muted text-muted-foreground hover:bg-muted/70")
                }
              >
                {g}
              </Link>
            );
          })}
        </div>
      </div>

      <AuditSearch key={actorFilter} initialActor={actorFilter ?? ""} />

      {rows.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center">
          <p className="text-sm text-muted-foreground">Nothing matches.</p>
        </div>
      ) : (
        <AuditTable rows={rows} />
      )}

      {lastCreatedAt && (
        <div className="flex justify-center">
          <Link
            href={`/staff/audit-log?cursor=${encodeURIComponent(lastCreatedAt)}${groupFilter ? `&group=${encodeURIComponent(groupFilter)}` : ""}${actionFilter ? `&action=${encodeURIComponent(actionFilter)}` : ""}${actorFilter ? `&actor=${encodeURIComponent(actorFilter)}` : ""}`}
            className="text-sm underline text-muted-foreground hover:text-foreground"
          >
            Older entries
          </Link>
        </div>
      )}
    </div>
  );
}
