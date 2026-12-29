import { allRows } from "@/lib/all-rows";
import { createAdminClient } from "@/lib/supabase/admin";
import { BETA_SURFACES, daysLive } from "@/lib/beta-registry";

export const metadata = { title: "Beta features" };

// Beta-surface tracker (#456): what currently wears a BETA chip, how long
// it's been out, and how much it's actually used — so the beta-drop gate
// comes off on evidence rather than vibes. The graduation metric is
// DISTINCT ORGS (adoption breadth — one busy garage can't inflate it);
// raw events are the volume column. Sources: audit_log actions +
// ai_usage_events features, cross-tenant.

export const dynamic = "force-dynamic";

const DAY = 86_400_000;

type UsageRow = { organization_id: string | null; created_at: string };

type SurfaceStats = {
  key: string;
  label: string;
  chipNote: string;
  launchedOn: string;
  days: number;
  orgs: number;
  orgs7d: number;
  events: number;
  events7d: number;
  /** Events per week, oldest → newest (4 weeks). */
  trend: number[];
  lastUsedAt: string | null;
};

const fmtDate = (d: string) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const fmtWhen = (d: string | null) =>
  d ? new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "never";

// Pure rollup so the maths stays testable at a glance: 7d splits, distinct
// orgs, and a 4-week trend from raw {org, created_at} rows.
function rollup(rows: UsageRow[], now: Date): Omit<SurfaceStats, "key" | "label" | "chipNote" | "launchedOn" | "days"> {
  const nowMs = now.getTime();
  const weekAgo = nowMs - 7 * DAY;
  const orgs = new Set<string>();
  const orgs7dSet = new Set<string>();
  const trend = [0, 0, 0, 0];
  let events7d = 0;
  let lastUsedAt: string | null = null;

  for (const r of rows) {
    const t = new Date(r.created_at).getTime();
    if (r.organization_id) {
      orgs.add(r.organization_id);
      if (t >= weekAgo) orgs7dSet.add(r.organization_id);
    }
    if (t >= weekAgo) events7d++;
    const weeksAgo = Math.floor((nowMs - t) / (7 * DAY));
    if (weeksAgo >= 0 && weeksAgo < 4) trend[3 - weeksAgo]++;
    if (!lastUsedAt || r.created_at > lastUsedAt) lastUsedAt = r.created_at;
  }

  return { orgs: orgs.size, orgs7d: orgs7dSet.size, events: rows.length, events7d, trend, lastUsedAt };
}

async function surfaceStats(): Promise<SurfaceStats[]> {
  const admin = createAdminClient();
  const now = new Date();

  return Promise.all(
    BETA_SURFACES.map(async (s) => {
      const [audit, ai] = await Promise.all([
        s.auditActions.length
          ? allRows<UsageRow>((from, to) =>
              admin.from("audit_log").select("organization_id, created_at").in("action", s.auditActions).order("id").range(from, to),
            )
          : [],
        s.aiFeatures.length
          ? allRows<UsageRow>((from, to) =>
              admin.from("ai_usage_events").select("organization_id, created_at").in("feature", s.aiFeatures).order("id").range(from, to),
            )
          : [],
      ]);
      const rows = [...audit, ...ai];
      return {
        key: s.key,
        label: s.label,
        chipNote: "navKey" in s.chip ? `Beta label in the menu: ${s.chip.navKey}` : s.chip.note,
        launchedOn: s.launchedOn,
        days: daysLive(s.launchedOn, now),
        ...rollup(rows, now),
      };
    }),
  );
}

function Trend({ weeks }: { weeks: number[] }) {
  const max = Math.max(...weeks, 1);
  return (
    <span className="inline-flex items-end gap-[3px]" role="img" aria-label={`Uses per week, oldest first: ${weeks.join(", ")}`} title={`Uses per week, oldest first: ${weeks.join(", ")}`}>
      {weeks.map((w, i) => (
        <span
          key={i}
          className={`w-[7px] rounded-sm ${w === 0 ? "bg-[#22262e]" : "bg-[#5fdd9d]"}`}
          style={{ height: `${4 + Math.round((w / max) * 18)}px` }}
        />
      ))}
    </span>
  );
}

export default async function AdminBetaPage() {
  const stats = await surfaceStats();

  return (
    <div className="flex flex-col gap-5">
      <p className="max-w-3xl text-[12.5px] text-[#9aa1ad]">
        Every feature that still wears a Beta label, and how much garages use it. The number of
        garages is what decides when a label can come off: one busy garage can&apos;t push it up.
        Uses are recorded staff actions plus AI calls.
      </p>

      <div className="overflow-x-auto @container/list rounded-xl border border-[#22262e]">
        <table className="phone-cards w-full min-w-[880px] text-sm">
          <thead className="bg-[#14181e] text-left text-[11px] text-[#8b93a1]">
            <tr>
              <th className="px-4 py-2.5 font-medium">Feature</th>
              <th className="px-4 py-2.5 font-medium">Launched</th>
              <th className="px-4 py-2.5 text-right font-medium">Days out</th>
              <th className="px-4 py-2.5 text-right font-medium">Garages, 7 days</th>
              <th className="px-4 py-2.5 text-right font-medium">Garages, ever</th>
              <th className="px-4 py-2.5 text-right font-medium">Uses, 7 days</th>
              <th className="px-4 py-2.5 text-right font-medium">Uses, ever</th>
              <th className="px-4 py-2.5 font-medium">Last 4 weeks</th>
              <th className="px-4 py-2.5 font-medium">Last used</th>
            </tr>
          </thead>
          <tbody>
            {stats.map((s) => (
              <tr key={s.key} className="border-t border-[#22262e]">
                <td className="px-4 py-2.5">
                  <span className="font-medium">{s.label}</span>
                  <span className="mt-0.5 block text-[11px] text-[#8b93a1]">{s.chipNote}</span>
                </td>
                <td data-label="Launched" className="whitespace-nowrap px-4 py-2.5 text-[#9aa1ad]">{fmtDate(s.launchedOn)}</td>
                <td data-label="Days out" className="px-4 py-2.5 text-right tabular-nums">{s.days}</td>
                <td data-label="Garages, 7 days" className={`px-4 py-2.5 text-right text-base tabular-nums ${s.orgs7d === 0 ? "text-[#ff7b7b]" : "text-[#5fdd9d]"}`}>
                  {s.orgs7d}
                </td>
                <td data-label="Garages, ever" className="px-4 py-2.5 text-right tabular-nums">{s.orgs}</td>
                <td data-label="Uses, 7 days" className={`px-4 py-2.5 text-right tabular-nums ${s.events7d === 0 ? "text-[#8b93a1]" : ""}`}>
                  {s.events7d.toLocaleString("en-GB")}
                </td>
                <td data-label="Uses, ever" className="px-4 py-2.5 text-right tabular-nums">{s.events.toLocaleString("en-GB")}</td>
                <td data-label="Last 4 weeks" className="px-4 py-2.5">
                  <Trend weeks={s.trend} />
                </td>
                <td data-label="Last used" className="whitespace-nowrap px-4 py-2.5 text-[#9aa1ad]">{fmtWhen(s.lastUsedAt)}</td>
              </tr>
            ))}
            {stats.length === 0 && (
              <tr>
                <td colSpan={9} className="px-4 py-8 text-center text-[#8b93a1]">
                  Nothing is in beta.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-[#8b93a1]">
        To take a feature out of beta, remove its label and its line in src/lib/beta-registry.ts together.
      </p>
    </div>
  );
}
