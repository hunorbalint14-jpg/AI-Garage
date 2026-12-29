import { createAdminClient } from "@/lib/supabase/admin";

// Incident reads for /admin/health. Service-role, server-only.

export type IncidentSeverity = "SEV-1" | "SEV-2" | "SEV-3" | "SEV-4";
export type IncidentStatus = "Investigating" | "Identified" | "Monitoring" | "Resolved";

export type IncidentUpdate = {
  id: number;
  status: string;
  body: string;
  actor_email: string | null;
  public: boolean;
  created_at: string;
};

export type Incident = {
  id: string;
  ref: string;
  title: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  components: string[];
  published: boolean;
  acked_at: string | null;
  auto_declared: boolean;
  started_at: string;
  resolved_at: string | null;
  updates: IncidentUpdate[];
};

const COLUMNS =
  "id, ref, title, severity, status, components, published, acked_at, auto_declared, started_at, resolved_at, incident_updates(id, status, body, actor_email, public, created_at)";

// Active incidents, and the last ten resolved ones.
export async function fetchIncidents(): Promise<{ active: Incident[]; resolved: Incident[] }> {
  const admin = createAdminClient();
  const [active, resolved] = await Promise.all([
    admin.from("incidents").select(COLUMNS).is("resolved_at", null).order("started_at", { ascending: false }),
    admin.from("incidents").select(COLUMNS).not("resolved_at", "is", null).order("resolved_at", { ascending: false }).limit(10),
  ]);
  const error = active.error ?? resolved.error;
  if (error) throw new Error(`Incidents could not be read: ${error.message}`);
  return { active: toIncidents(active.data), resolved: toIncidents(resolved.data) };
}

function toIncidents(data: unknown): Incident[] {

  const rows = (data ?? []) as unknown as (Omit<Incident, "updates"> & { incident_updates: IncidentUpdate[] })[];
  return rows.map(({ incident_updates, ...rest }) => ({
    ...rest,
    components: rest.components ?? [],
    updates: [...(incident_updates ?? [])].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
    ),
  }));
}
