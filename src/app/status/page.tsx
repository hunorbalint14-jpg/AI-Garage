import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveTenantFromHost } from "@/lib/tenant";
import { PLATFORM_COMPONENTS } from "@/lib/platform/components";
import {
  PAST_INCIDENT_DAYS,
  PAST_INCIDENT_LIMIT,
  groupByUkDay,
  incidentDuration,
  incidentWindow,
  pastIncidentsSince,
  severityTone,
  summariseStatus,
  ukDateTime,
  ukDayTime,
  ukTime,
  ukTimeWithZone,
  type StatusTone,
} from "@/lib/platform/status-summary";

// Public system-status page. Shows ONLY incidents the ops team has published
// (and only their public updates). No auth. Component statuses are derived from
// published, unresolved incidents until per-service synthetic checks land; the
// headline follows every published incident (see status-summary.ts).
// Root-domain only — not served on tenant subdomains or the admin host.
export const dynamic = "force-dynamic";

// Explicit AI Garage favicon + title (the root metadata icons weren't coming
// through on this standalone page). Title template makes it "System status ·
// AI Garage".
export const metadata: Metadata = {
  title: "System status",
  icons: {
    icon: [
      { url: "/brand/icon/aigarage-favicon.svg", type: "image/svg+xml" },
      { url: "/brand/icon/png/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/brand/icon/png/favicon-192.png", sizes: "192x192", type: "image/png" },
    ],
    shortcut: "/favicon.ico",
    apple: [{ url: "/brand/icon/png/apple-touch-icon.png", sizes: "180x180" }],
  },
};

type PubUpdate = { status: string; body: string; created_at: string; public: boolean };
type PubIncident = {
  id: string;
  title: string;
  severity: string;
  status: string;
  components: string[];
  started_at: string;
  incident_updates: PubUpdate[];
};
type PastIncident = PubIncident & { resolved_at: string };

type Tone = StatusTone;

const publicUpdatesNewestFirst = (updates: PubUpdate[] | null) =>
  (updates ?? [])
    .filter((u) => u.public)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

const UPDATE_TONE: Record<string, string> = {
  Investigating: "text-[#ff7b7b]",
  Identified: "text-[#f5c451]",
  Monitoring: "text-[#c7ccd4]",
  Resolved: "text-[#5fdd9d]",
};

export default async function StatusPage() {
  // Root domain only — tenant subdomains and the admin host 404.
  const h = await headers();
  const host = h.get("host") ?? h.get("x-forwarded-host") ?? "";
  if (!resolveTenantFromHost(host).isRootDomain) notFound();

  const admin = createAdminClient();
  const pastSince = pastIncidentsSince(new Date());
  const [{ data, error }, { data: pastData, error: pastError }] = await Promise.all([
    admin
      .from("incidents")
      .select("id, title, severity, status, components, started_at, incident_updates(status, body, created_at, public)")
      .eq("published", true)
      .is("resolved_at", null)
      .order("started_at", { ascending: false }),
    admin
      .from("incidents")
      .select("id, title, severity, status, components, started_at, resolved_at, incident_updates(status, body, created_at, public)")
      .eq("published", true)
      .gte("resolved_at", pastSince)
      .order("started_at", { ascending: false })
      .limit(PAST_INCIDENT_LIMIT),
  ]);
  // A failed read must never render as "All systems operational" — that is
  // the one message a status page can't get wrong, and a database problem is
  // exactly when this query is most likely to fail.
  const unavailable = !!error;
  if (error) console.error("[status] incidents query failed", error.message);
  if (pastError) console.error("[status] past incidents query failed", pastError.message);

  const incidents = ((data ?? []) as PubIncident[]).map((i) => ({
    ...i,
    components: i.components ?? [],
    updates: publicUpdatesNewestFirst(i.incident_updates),
  }));
  const pastDays = groupByUkDay(
    ((pastData ?? []) as PastIncident[]).map((i) => ({
      ...i,
      components: i.components ?? [],
      updates: publicUpdatesNewestFirst(i.incident_updates),
    })),
  );

  const summary = summariseStatus(incidents);
  const compTone = summary.components;
  const worst = summary.overall;

  const overall = unavailable
    ? { icon: "?", title: "Status temporarily unavailable", sub: "We couldn't load the latest status. Please try again in a few minutes.", border: "border-[#2a2f37]", from: "from-[#1b1f26]", color: "text-[#9aa1ad]" }
    : worst === "ok"
      ? { icon: "✓", title: "All systems operational", sub: "All AI Garage services are running normally.", border: "border-[#2a5a3a]", from: "from-[#13301f]", color: "text-[#5fdd9d]" }
      : worst === "warn"
        ? { icon: "!", title: "Some systems degraded", sub: "We're investigating an issue affecting some services.", border: "border-[#5a4a1f]", from: "from-[#2e2410]", color: "text-[#f5c451]" }
        : { icon: "✕", title: "Major service outage", sub: "We're working to restore affected services.", border: "border-[#5a2424]", from: "from-[#3a1a1a]", color: "text-[#ff7b7b]" };

  const dotFor = (t: Tone) => (t === "ok" ? "bg-[#5fdd9d]" : t === "warn" ? "bg-[#f5c451]" : "bg-[#ff7b7b]");
  const labelFor = (t: Tone) => (t === "ok" ? "Operational" : t === "warn" ? "Degraded performance" : "Major outage");
  const textFor = (t: Tone) => (t === "ok" ? "text-[#5fdd9d]" : t === "warn" ? "text-[#f5c451]" : "text-[#ff7b7b]");

  return (
    <div className="min-h-screen bg-[#0f1115] text-[#e6e8eb]">
      <main className="mx-auto max-w-[760px] px-6 pb-20 pt-8 sm:pt-12">
        <div className="mb-8 flex items-center justify-between">
          <Link href="/">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/logo/aigarage-logo-horizontal-on-dark.svg" alt="AI Garage" className="h-8 w-auto" />
          </Link>
          <Link href="/" className="py-2 text-sm text-[#c7ccd4] hover:text-white">
            Home page
          </Link>
        </div>
        <h1 className="mb-6 text-3xl font-bold tracking-tight">System status</h1>

        <div className={`mb-8 flex items-center gap-4 rounded-2xl border bg-gradient-to-r to-[#15181d] px-5 py-5 ${overall.border} ${overall.from}`}>
          <div className={`grid h-9 w-9 place-items-center rounded-full text-lg ${overall.color}`} aria-hidden>{overall.icon}</div>
          <div>
            <div className="text-lg font-semibold">{overall.title}</div>
            <div className="mt-0.5 text-sm text-[#9aa1ad]">{overall.sub}</div>
          </div>
        </div>

        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-[#9aa1ad]">Active incidents</h2>
        {unavailable ? (
          <div className="mb-9 flex items-center gap-2.5 rounded-xl border border-[#23272f] bg-[#15181d] px-4 py-4 text-sm text-[#9aa1ad]">
            <span className="h-2 w-2 rounded-full bg-[#9aa1ad]" />
            Incident details couldn&apos;t be loaded right now.
          </div>
        ) : incidents.length === 0 ? (
          <div className="mb-9 flex items-center gap-2.5 rounded-xl border border-[#23272f] bg-[#15181d] px-4 py-4 text-sm text-[#9aa1ad]">
            <span className="h-2 w-2 rounded-full bg-[#5fdd9d]" />
            No incidents reported. All systems have been stable.
          </div>
        ) : (
          <div className="mb-9 flex flex-col gap-4">
            {incidents.map((inc) => {
              const tone = severityTone(inc.severity);
              return (
                <div
                  key={inc.id}
                  className={`rounded-xl border border-l-[3px] border-[#23272f] bg-[#15181d] px-5 py-4 ${tone === "bad" ? "border-l-[#ff7b7b]" : "border-l-[#f5c451]"}`}
                >
                  <div className="mb-1 flex items-center gap-2.5">
                    <span className="text-base font-semibold">{inc.title}</span>
                    <span className={`rounded border px-2 py-0.5 font-mono text-xs font-bold ${tone === "bad" ? "border-[#5a2424] bg-[#3a1a1a] text-[#ff7b7b]" : "border-[#5a4a1f] bg-[#2e2410] text-[#f5c451]"}`}>
                      {tone === "bad" ? "Major" : "Minor"}
                    </span>
                  </div>
                  <div className="mb-3 font-mono text-xs text-[#9aa1ad]">
                    Started {ukDateTime(inc.started_at)}
                    {inc.components.length > 0 && <> · Affects {inc.components.join(", ")}</>}
                  </div>
                  {inc.updates.map((u, i) => (
                    <div key={i} className="grid grid-cols-[108px_1fr] gap-3.5 border-t border-[#23272f] py-2.5">
                      <div>
                        <div className={`text-xs font-bold uppercase tracking-wide ${UPDATE_TONE[u.status] ?? "text-[#c7ccd4]"}`}>{u.status}</div>
                        <div className="mt-0.5 font-mono text-xs text-[#9aa1ad]">{ukTime(u.created_at)}</div>
                      </div>
                      <div className="text-sm leading-relaxed text-[#c7ccd4]">{u.body}</div>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        )}

        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-[#9aa1ad]">Current status</h2>
        {!unavailable && summary.unmapped && (
          <p className="mb-3 text-sm text-[#9aa1ad]">
            We&apos;re still confirming which services an active incident affects — see Active incidents above.
          </p>
        )}
        <div className="overflow-hidden rounded-xl border border-[#23272f] bg-[#15181d]">
          {PLATFORM_COMPONENTS.map((c) => {
            const t = compTone.get(c)!;
            return (
              <div key={c} className="flex items-center gap-3 border-t border-[#23272f] px-[18px] py-3.5 first:border-t-0">
                <span className="text-sm font-medium">{c}</span>
                {unavailable ? (
                  <span className="ml-auto text-sm font-semibold text-[#9aa1ad]">Unknown</span>
                ) : (
                  <span className={`ml-auto flex items-center gap-2 text-sm font-semibold ${textFor(t)}`}>
                    <span className={`h-2.5 w-2.5 rounded-full ${dotFor(t)}`} />
                    {labelFor(t)}
                  </span>
                )}
              </div>
            );
          })}
        </div>

        <h2 className="mb-3 mt-10 text-sm font-semibold uppercase tracking-wide text-[#9aa1ad]">
          Past incidents <span className="font-normal normal-case tracking-normal">· last {PAST_INCIDENT_DAYS} days</span>
        </h2>
        {pastError ? (
          <div className="rounded-xl border border-[#23272f] bg-[#15181d] px-4 py-4 text-sm text-[#9aa1ad]">
            Past incidents couldn&apos;t be loaded right now.
          </div>
        ) : pastDays.length === 0 ? (
          <div className="rounded-xl border border-[#23272f] bg-[#15181d] px-4 py-4 text-sm text-[#9aa1ad]">
            No incidents in the last {PAST_INCIDENT_DAYS} days.
          </div>
        ) : (
          <div className="flex flex-col gap-6">
            {pastDays.map((day) => (
              <div key={day.label}>
                <div className="mb-2 border-b border-[#23272f] pb-1.5 text-sm font-semibold text-[#c7ccd4]">{day.label}</div>
                <div className="flex flex-col gap-2.5">
                  {day.items.map((inc) => {
                    const tone = severityTone(inc.severity);
                    return (
                      <details key={inc.id} className="group rounded-xl border border-[#23272f] bg-[#15181d] px-4 py-3">
                        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-2.5 gap-y-1 [&::-webkit-details-marker]:hidden">
                          <span className="text-[14.5px] font-semibold">{inc.title}</span>
                          <span
                            className={`rounded border px-1.5 py-0.5 font-mono text-xs font-bold ${tone === "bad" ? "border-[#5a2424] bg-[#3a1a1a] text-[#ff7b7b]" : "border-[#5a4a1f] bg-[#2e2410] text-[#f5c451]"}`}
                          >
                            {tone === "bad" ? "Major" : "Minor"}
                          </span>
                          <span className="rounded border border-[#2a5a3a] bg-[#13301f] px-1.5 py-0.5 font-mono text-xs font-bold text-[#5fdd9d]">
                            Resolved
                          </span>
                          <span className="ml-auto font-mono text-xs text-[#9aa1ad] group-open:hidden">
                            {inc.updates.length > 0 ? `${inc.updates.length} update${inc.updates.length === 1 ? "" : "s"} ▾` : ""}
                          </span>
                          <span className="basis-full font-mono text-xs text-[#9aa1ad]">
                            {incidentWindow(inc.started_at, inc.resolved_at)} · lasted {incidentDuration(inc.started_at, inc.resolved_at)}
                            {inc.components.length > 0 && <> · Affected {inc.components.join(", ")}</>}
                          </span>
                        </summary>
                        {inc.updates.length > 0 && (
                          <div className="mt-2">
                            {inc.updates.map((u, i) => (
                              <div key={i} className="grid grid-cols-[108px_1fr] gap-3.5 border-t border-[#23272f] py-2.5">
                                <div>
                                  <div className={`text-xs font-bold uppercase tracking-wide ${UPDATE_TONE[u.status] ?? "text-[#c7ccd4]"}`}>{u.status}</div>
                                  <div className="mt-0.5 font-mono text-xs text-[#9aa1ad]">{ukDayTime(u.created_at)}</div>
                                </div>
                                <div className="text-sm leading-relaxed text-[#c7ccd4]">{u.body}</div>
                              </div>
                            ))}
                          </div>
                        )}
                      </details>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="mt-12 border-t border-[#23272f] pt-6 text-xs text-[#9aa1ad]">
          Updated <span className="font-mono">{ukTimeWithZone(new Date())}</span> · all times UK time
        </div>
      </main>
    </div>
  );
}
