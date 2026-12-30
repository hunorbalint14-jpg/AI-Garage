import Link from "next/link";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  fetchTrafficStats,
  RANGE_DAYS,
  type SurfaceFilter,
  type TrafficRange,
  type OrgTrafficRow,
} from "@/lib/platform/traffic-stats";
import { TrafficChart } from "@/components/admin/traffic-chart";
import { RankPanel, Sparkline } from "@/components/admin/traffic-panels";

export const metadata = { title: "Traffic" };

export const dynamic = "force-dynamic";

// /admin/traffic (#admin/traffic PR 2): who visits, per org and overall —
// devices, regions, referrers, pages. Server-rendered from page_view_daily
// rollups + live raw for today; only the KPI/chart block is a client island.

const RANGES: TrafficRange[] = ["24h", "7d", "30d", "90d"];
const SURFACES: { key: SurfaceFilter; label: string }[] = [
  { key: "all", label: "All pages" },
  { key: "booking", label: "Booking" },
  { key: "portal", label: "Portal" },
  { key: "docs", label: "Documents" },
  { key: "marketing", label: "Marketing" },
  { key: "staff", label: "Staff" },
];
const TAB_LABEL: Record<string, string> = { device: "Device", browser: "Browser", os: "System", city: "City", country: "Country" };
const rangeLabel = (r: TrafficRange) => (r === "24h" ? "24 hours" : `${RANGE_DAYS[r]} days`);
const DEVICE_TABS = ["device", "browser", "os"] as const;
const GEO_TABS = ["city", "country"] as const;

// Chart palette — validated against #15181d (dataviz six-checks).
const CAT = ["#3987e5", "#199e70", "#c98500", "#9085e9"];

function fmt(n: number): string {
  return n.toLocaleString("en-GB");
}

function qs(over: Record<string, string>, base: Record<string, string>): string {
  const p = new URLSearchParams({ ...base, ...over });
  return `/admin/traffic?${p.toString()}`;
}

function Seg({ items }: { items: { href: string; label: string; on: boolean }[] }) {
  return (
    <div className="inline-flex max-w-full flex-wrap overflow-hidden rounded-lg border border-[#23272f] bg-[#15181d]">
      {items.map((it) => (
        <Link
          key={it.label}
          href={it.href}
          aria-current={it.on ? "true" : undefined}
          className={`px-3 py-1.5 text-xs font-semibold pointer-coarse:py-2.5 ${
            it.on ? "bg-[#22c55e]/10 text-[#5fdd9d]" : "text-[#9aa1ad] hover:text-white"
          }`}
        >
          {it.label}
        </Link>
      ))}
    </div>
  );
}


function DeviceDonut({ rows }: { rows: [string, number][] }) {
  const total = rows.reduce((s, [, v]) => s + v, 0);
  if (total === 0) return null;
  const cx = 60, cy = 60, r = 42, sw = 18;
  const shown = rows.slice(0, 4);
  const starts = shown.reduce<number[]>((acc, [, v]) => [...acc, acc[acc.length - 1] + (v / total) * Math.PI * 2], [-Math.PI / 2]);
  const segs = shown.map(([name, v], i) => {
    const frac = v / total;
    const gap = shown.length > 1 ? 0.04 : 0;
    const b0 = starts[i] + gap / 2;
    const b1 = Math.max(b0 + 0.01, starts[i + 1] - gap / 2);
    const large = b1 - b0 > Math.PI ? 1 : 0;
    const d = `M${(cx + r * Math.cos(b0)).toFixed(2)} ${(cy + r * Math.sin(b0)).toFixed(2)} A${r} ${r} 0 ${large} 1 ${(cx + r * Math.cos(b1)).toFixed(2)} ${(cy + r * Math.sin(b1)).toFixed(2)}`;
    return { name, v, d, color: CAT[i % CAT.length], pct: Math.round(frac * 100) };
  });
  const top = segs[0];
  return (
    <div className="flex items-center gap-4">
      <svg width={120} height={120} role="img" aria-label={segs.map((s) => `${s.name} ${s.pct}%`).join(", ")}>
        {segs.map((s) => (
          <path key={s.name} d={s.d} fill="none" stroke={s.color} strokeWidth={sw}>
            <title>{`${s.name}: ${fmt(s.v)} · ${s.pct}%`}</title>
          </path>
        ))}
        <text x={cx} y={cy - 1} textAnchor="middle" fill="#fff" fontSize={16} fontWeight={650}>
          {top.pct}%
        </text>
        <text x={cx} y={cy + 13} textAnchor="middle" fill="#8b93a1" fontSize={11}>
          {top.name}
        </text>
      </svg>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 text-[12px]">
        {segs.map((s) => (
          <div key={s.name} className="flex items-center gap-2">
            <span className="h-2 w-2 flex-none rounded-[3px]" style={{ background: s.color }} />
            <span className="truncate">{s.name}</span>
            <span className="ml-auto text-[11px] tabular-nums text-[#9aa1ad]">
              {fmt(s.v)} · {s.pct}%
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function OrgTable({ rows, base }: { rows: OrgTrafficRow[]; base: Record<string, string> }) {
  return (
    <div className="overflow-x-auto @container">
      <table className="phone-cards w-full border-collapse text-[12.5px]">
        <thead>
          <tr className="text-[11px] text-[#8b93a1]">
            <th className="border-b border-[#23272f] px-2.5 py-1.5 text-left font-semibold">Garage</th>
            <th className="border-b border-[#23272f] px-2.5 py-1.5 text-right font-semibold">Visitors</th>
            <th className="border-b border-[#23272f] px-2.5 py-1.5 text-right font-semibold">Views</th>
            <th className="border-b border-[#23272f] px-2.5 py-1.5 text-right font-semibold">Bookings</th>
            <th className="border-b border-[#23272f] px-2.5 py-1.5 text-right font-semibold">Visits that book</th>
            <th className="border-b border-[#23272f] px-2.5 py-1.5 text-center font-semibold">Trend</th>
            <th className="border-b border-[#23272f] px-2.5 py-1.5 text-right font-semibold">Change</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((o) => (
            <tr key={o.id} className="border-t border-[#1e2228] first:border-t-0 hover:bg-white/[0.02]">
              <td className="px-2.5 py-2">
                <Link href={`/admin/orgs/${o.id}`} className="font-semibold text-white hover:underline">
                  {o.name}
                </Link>
                <div className="flex items-center gap-2 font-mono text-[11px] text-[#8b93a1]">
                  {o.slug}
                  <Link href={qs({ org: o.id }, base)} className="inline-block font-sans text-[#6aa9f0] pointer-coarse:py-2 hover:underline">
                    Only this garage
                  </Link>
                </div>
              </td>
              <td data-label="Visitors" className="px-2.5 py-2 text-right tabular-nums">{fmt(o.visitors)}</td>
              <td data-label="Views" className="px-2.5 py-2 text-right tabular-nums">{fmt(o.pageviews)}</td>
              <td data-label="Bookings" className="px-2.5 py-2 text-right tabular-nums">{fmt(o.bookings)}</td>
              <td data-label="Visits that book" className="px-2.5 py-2 text-right tabular-nums">
                {o.convPct !== null ? `${o.convPct}%` : <span className="text-[#8b93a1]">—</span>}
              </td>
              <td className="px-2.5 py-2 text-center">
                <Sparkline points={o.spark} />
              </td>
              <td
                data-label="Change"
                className={`px-2.5 py-2 text-right text-[11.5px] tabular-nums ${
                  o.deltaPct === null ? "text-[#8b93a1]" : o.deltaPct >= 0 ? "text-[#5fdd9d]" : "text-[#ff7b7b]"
                }`}
              >
                {o.deltaPct === null ? "new" : `${o.deltaPct >= 0 ? "▲" : "▼"} ${Math.abs(o.deltaPct)}%`}
              </td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={7} className="px-3 py-6 text-center text-sm text-[#8b93a1]">
                No visits to garage pages in this time yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export default async function AdminTrafficPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string; surface?: string; dev?: string; geo?: string; org?: string }>;
}) {
  const sp = await searchParams;
  const range: TrafficRange = RANGES.includes(sp.range as TrafficRange) ? (sp.range as TrafficRange) : "30d";
  const surface: SurfaceFilter = SURFACES.some((s) => s.key === sp.surface) ? (sp.surface as SurfaceFilter) : "all";
  const devTab = DEVICE_TABS.includes(sp.dev as (typeof DEVICE_TABS)[number]) ? (sp.dev as (typeof DEVICE_TABS)[number]) : "device";
  const geoTab = GEO_TABS.includes(sp.geo as (typeof GEO_TABS)[number]) ? (sp.geo as (typeof GEO_TABS)[number]) : "city";
  const orgId = sp.org && /^[0-9a-f-]{36}$/i.test(sp.org) ? sp.org : null;

  const admin = createAdminClient();
  const [stats, focusedOrg] = await Promise.all([
    fetchTrafficStats(admin, range, surface, orgId),
    orgId
      ? admin
          .from("organizations")
          .select("id, name")
          .eq("id", orgId)
          .maybeSingle()
          .then((r) => (r.data as { id: string; name: string } | null) ?? null)
      : Promise.resolve(null),
  ]);
  const base: Record<string, string> = { range, surface, dev: devTab, geo: geoTab, ...(orgId ? { org: orgId } : {}) };

  const deviceRows = devTab === "device" ? stats.devices : devTab === "browser" ? stats.browsers : stats.oses;
  const geoRows = geoTab === "city" ? stats.cities : stats.countries;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2.5">
        <Seg items={RANGES.map((r) => ({ href: qs({ range: r }, base), label: rangeLabel(r), on: r === range }))} />
        <Seg items={SURFACES.map((s) => ({ href: qs({ surface: s.key }, base), label: s.label, on: s.key === surface }))} />
        {orgId && (
          <Link
            href={qs({}, { range, surface, dev: devTab, geo: geoTab })}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#2a5a3a] bg-[#13301f] px-2.5 py-1.5 text-xs font-semibold text-[#5fdd9d] hover:bg-[#163a26]"
          >
            {focusedOrg?.name ?? "Unknown garage"} <span aria-hidden>×</span>
            <span className="sr-only">Show all garages again</span>
          </Link>
        )}
        <span className="text-xs text-[#8b93a1] lg:ml-auto">
          Last {rangeLabel(range)}, by {range === "24h" ? "hour" : "day"}, compared with the {rangeLabel(range)} before
        </span>
      </div>

      <TrafficChart
        buckets={stats.buckets}
        visitors={stats.series.visitors}
        pageviews={stats.series.pageviews}
        tiles={{
          visitors: { value: fmt(stats.kpis.visitors), delta: stats.kpis.visitorsDelta },
          pageviews: { value: fmt(stats.kpis.pageviews), delta: stats.kpis.pageviewsDelta },
          viewsPerVisit: { value: String(stats.kpis.viewsPerVisit), prev: String(stats.kpis.viewsPerVisitPrev) },
          tenants: { value: String(stats.kpis.activeTenants), total: String(stats.kpis.tenantsTotal) },
          conv: {
            value: stats.kpis.convPct !== null ? `${stats.kpis.convPct}%` : "—",
            prev: stats.kpis.convPctPrev !== null ? `${stats.kpis.convPctPrev}%` : null,
          },
        }}
      />

      <div className="grid gap-4 lg:grid-cols-[1.9fr_1fr] [&>*]:min-w-0">
        <div className="rounded-xl border border-[#23272f] bg-[#15181d] p-4">
          <h2 className="text-[13px] font-semibold">Visits by garage</h2>
          <p className="mt-0.5 mb-3 text-xs text-[#8b93a1]">
            People who visited each garage&apos;s own pages. &quot;Visits that book&quot; is bookings out of booking page visitors, whichever pages you pick above.
          </p>
          <OrgTable rows={stats.orgs} base={base} />
        </div>

        <div className="rounded-xl border border-[#23272f] bg-[#15181d] p-4">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-[13px] font-semibold">Devices</h2>
            <div className="flex gap-1">
              {DEVICE_TABS.map((t) => (
                <Link
                  key={t}
                  href={qs({ dev: t }, base)}
                  aria-current={t === devTab ? "true" : undefined}
                  className={`rounded px-2 py-1 text-xs pointer-coarse:py-2.5 ${
                    t === devTab ? "bg-white/[0.06] text-white" : "text-[#8b93a1] hover:text-white"
                  }`}
                >
                  {TAB_LABEL[t]}
                </Link>
              ))}
            </div>
          </div>
          <p className="mt-0.5 mb-3 text-xs text-[#8b93a1]">
            {devTab === "os" ? "Counted from single visits, so 90 days at most." : "All visits in this time."}
          </p>
          {devTab === "device" && <DeviceDonut rows={deviceRows} />}
          <div className={devTab === "device" ? "mt-3 border-t border-[#1e2228] pt-3" : ""}>
            {(devTab === "device" ? stats.browsers.slice(0, 6) : deviceRows).map(([label, v]) => (
              <div key={label} className="flex items-center justify-between gap-3 py-1 text-[12.5px]">
                <span className="min-w-0 truncate">{label}</span>
                <span className="text-[11.5px] tabular-nums text-[#9aa1ad]">{fmt(v)}</span>
              </div>
            ))}
            {deviceRows.length === 0 && <div className="py-5 text-center text-xs text-[#8b93a1]">Nothing in this time yet.</div>}
          </div>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3 [&>*]:min-w-0">
        <RankPanel title="Top pages" sub="Private parts of links are removed before we store them." rows={stats.paths} />
        <RankPanel
          title="Where from"
          sub="A rough guess from the connection. We never store IP addresses."
          rows={geoRows}
          tabs={
            <div className="flex gap-1">
              {GEO_TABS.map((t) => (
                <Link
                  key={t}
                  href={qs({ geo: t }, base)}
                  aria-current={t === geoTab ? "true" : undefined}
                  className={`rounded px-2 py-1 text-xs pointer-coarse:py-2.5 ${
                    t === geoTab ? "bg-white/[0.06] text-white" : "text-[#8b93a1] hover:text-white"
                  }`}
                >
                  {TAB_LABEL[t]}
                </Link>
              ))}
            </div>
          }
        />
        <RankPanel title="Came from" sub="Other websites that sent people here." rows={stats.referrers} />
      </div>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-1.5 rounded-xl border border-[#23272f] bg-[#171b21] px-4 py-2.5 text-[11.5px] text-[#9aa1ad]">
        {[
          ["No cookies", "we set nothing on visitors"],
          ["New code every day", "so the same person counts again the next day"],
          ["No IP addresses kept", "used once to guess the town, then dropped"],
          ["Single visits kept 90 days", "then only daily totals"],
        ].map(([b, rest]) => (
          <span key={b} className="flex items-center gap-1.5">
            <span aria-hidden className="font-bold text-[#5fdd9d]">✓</span>
            <span>
              <b className="font-semibold text-[#e6e8eb]">{b}</b>: {rest}
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}
