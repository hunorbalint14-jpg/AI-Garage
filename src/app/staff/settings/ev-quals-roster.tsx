import { EV_LEVEL_LABELS, isHvQualified } from "@/lib/ev-readiness";

// Read-only roster of technician EV qualifications. Editing lives on the Team
// page (per-member, alongside the MOT flags); this is the location compliance
// at-a-glance view.

export type StaffQualView = {
  userId: string;
  name: string;
  level: number;
  certifiedAt: string;
  expiresAt: string;
  expired: boolean;
};

export function EvQualsRoster({ rows }: { rows: StaffQualView[] }) {
  if (rows.length === 0) {
    return <p className="text-sm text-muted-foreground">No staff at this branch yet.</p>;
  }

  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="phone-cards w-full min-w-[560px] text-sm">
        <thead className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3 bg-muted/50 text-left">
          <tr>
            <th className="px-3 py-2 font-medium">Technician</th>
            <th className="px-3 py-2 font-medium">IMI TechSafe level</th>
            <th className="px-3 py-2 font-medium">Certified</th>
            <th className="px-3 py-2 font-medium">Expires</th>
            <th className="px-3 py-2 font-medium">High-voltage work</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const qualified = isHvQualified(row.level) && !row.expired;
            return (
              <tr key={row.userId} className="border-t">
                <td className="px-3 py-2">{row.name}</td>
                <td data-label="IMI TechSafe" className="px-3 py-2 text-xs">
                  {row.level > 0 ? EV_LEVEL_LABELS[row.level] : "None"}
                </td>
                <td data-label="Certified" className="px-3 py-2 text-xs tabular-nums">{row.certifiedAt || "—"}</td>
                <td data-label="Expires" className="px-3 py-2 text-xs tabular-nums">{row.expiresAt || "—"}</td>
                <td className="px-3 py-2 max-sm:order-1">
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                      qualified
                        ? "bg-ws-green-bg text-ws-green"
                        : row.expired
                          ? "bg-ws-red-bg text-ws-red"
                          : "bg-ws-hover text-ws-text-2"
                    }`}
                  >
                    {qualified ? "Qualified" : row.expired ? "Expired" : "Not qualified"}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
