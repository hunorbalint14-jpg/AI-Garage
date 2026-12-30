import { fetchIncidents } from "@/lib/platform/incidents";
import { IncidentsPanel } from "@/components/admin/incidents-panel";

export const metadata = { title: "Incidents" };

// Incident management — its own admin section. Declare / update / publish /
// resolve platform incidents. The title lives in the topbar (AdminTopbar).
export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function IncidentsPage() {
  const { active, resolved } = await fetchIncidents();
  return (
    <div className="flex flex-col gap-6">
      <p className="text-[12.5px] text-[#9aa1ad]">
        Tell garages about a problem and keep them up to date. Published incidents show on the public status page.
      </p>
      <IncidentsPanel incidents={active} resolved={resolved} />
    </div>
  );
}
