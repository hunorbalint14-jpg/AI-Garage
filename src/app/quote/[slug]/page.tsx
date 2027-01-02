import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { verifyQuoteAccess, type QuoteVerifyReason, type QuoteSource } from "@/lib/quote-links";
import { createSignedReadUrl } from "@/lib/quote-storage";
import { getActiveFinanceConfig } from "@/lib/finance";
import { logAudit } from "@/lib/audit";
import { readDepositMinTotal } from "@/lib/settings-writes";
import { findingNote, noVatLabel } from "@/lib/quote-service-shared";
import { QuoteQuestion } from "@/components/quote-question";
import { askQuoteQuestion } from "./actions";
import { QuoteResponse } from "./quote-response";
import { SpreadTheCost } from "./spread-the-cost";
import { unpaidDeposit, type UnpaidDeposit } from "@/lib/quote-deposit-pay";
import { AnimatedBackground } from "@/components/animated-background";
import { LinkMessage } from "@/components/link-message";
import { PhoneLink } from "@/components/phone-link";

export const metadata = { title: "Your quote" };

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Org = { id: string; name: string; logo_url: string | null; primary_color: string | null; phone: string | null; quote_deposit_pct?: number | null };
type Customer = { full_name: string | null };
type Vehicle = { registration: string | null; make: string | null; model: string | null; year: number | null };

// Normalised shape — both job and standalone quote_type rows are reduced to
// this before the render so the JSX doesn't have to branch on source.
type NormalisedQuote = {
  id: string;
  source: QuoteSource;
  status: string;
  title: string | null;
  description: string | null;
  customer_message: string | null;
  video_path: string | null;
  subtotal: number;
  vat_rate: number;
  vat_amount: number;
  total: number;
  expires_at: string;
  revision_number: number;
  revision_note: string | null;
  customer: Customer | null;
  vehicle: Vehicle | null;
  org: Org | null;
  location_name: string | null;
  items: {
    id: string;
    description: string;
    type: string;
    quantity: number;
    unit_price: number;
    no_vat: boolean;
    finding: { customer_summary: string | null } | null;
  }[];
};

function formatGBP(n: number): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);
}

const REASON_COPY: Record<QuoteVerifyReason, { title: string; body: string }> = {
  not_found: { title: "Quote not found", body: "This link doesn't open a quote. Check you have the whole link, or contact the garage." },
  bad_token: { title: "Link not valid", body: "Check you have the whole link, or ask the garage for a new one." },
  expired: { title: "This quote has expired", body: "Contact the garage if you'd still like to go ahead." },
  wrong_status: { title: "Quote closed", body: "This quote can't be answered any more. Contact the garage with any questions." },
};

// A quote that is no longer waiting: say what happened to it.
const ANSWERED_COPY: Record<string, { title: string; body: string }> = {
  approved: { title: "You approved this quote", body: "The garage has your answer, so there's nothing more to do here." },
  approved_after_close: { title: "You approved this quote", body: "The garage will contact you to arrange the work." },
  declined: { title: "You declined this quote", body: "Contact the garage if you change your mind." },
  rebooked: { title: "You chose to book this separately", body: "Contact the garage if you still need a time." },
  cancelled: { title: "The garage withdrew this quote", body: "Contact them if you were expecting it." },
  expired: REASON_COPY.expired,
};

export default async function QuotePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ t?: string; finance?: string; deposit?: string }>;
}) {
  const { slug } = await params;
  const { t: token, finance: financeOutcome, deposit: depositOutcome } = await searchParams;

  const verify = await verifyQuoteAccess(slug, token ?? null, ["pending"]);
  if (!verify.ok) {
    console.log("[quote-page] verify failed", {
      slug,
      reason: verify.reason,
      tokenPresent: !!token,
      tokenLen: token?.length ?? 0,
      tokenHead: token?.slice(0, 6) ?? null,
    });
    if (verify.reason === "wrong_status") {
      const approved = await verifyQuoteAccess(slug, token ?? null, ["approved"]);
      const deposit = approved.ok ? await unpaidDeposit(approved.quote.id) : null;
      if (deposit) return renderDepositDue(deposit, slug, token ?? "", depositOutcome === "failed");
    }
    const { title, body } = ANSWERED_COPY[verify.status ?? ""] ?? REASON_COPY[verify.reason];
    return <LinkMessage title={title}>{body}</LinkMessage>;
  }

  const admin = createAdminClient();
  const quote = verify.quote.source === "standalone"
    ? await loadStandalone(admin, verify.quote.id)
    : await loadJobQuote(admin, verify.quote.id);

  if (!quote) return <LinkMessage title={REASON_COPY.not_found.title}>{REASON_COPY.not_found.body}</LinkMessage>;

  // View counter + audit log. NB: supabase-js builders are
  // lazy — they only execute once .then() is called, so a bare `rpc(...)`
  // silently never runs (this counter was dead until #497 Phase 5 found it).
  after(Promise.resolve(admin.rpc("quotes_increment_view", { p_id: quote.id })).then(
    () => undefined,
    (err) => console.error("[quote] view counter failed", err),
  ));
  after(logAudit({
    organizationId: quote.org?.id ?? null,
    action: "quote.view",
    entityType: verify.quote.source === "standalone" ? "standalone_quote" : "job_quote",
    entityId: quote.id,
    metadata: {},
  }));

  const videoUrl = quote.video_path ? await createSignedReadUrl(quote.video_path, 1800) : null;

  // "Spread the cost" shows when the org has a finance provider enabled and
  // the quote clears the configured minimum.
  const financeConfig = quote.org ? await getActiveFinanceConfig(quote.org.id) : null;
  const financeAvailable = !!financeConfig && Number(quote.total) >= financeConfig.minAmount;

  const org = quote.org;
  const depositMinTotal = org && Number(org.quote_deposit_pct ?? 0) > 0 ? await readDepositMinTotal(createAdminClient(), org.id) : null;
  const garageName = org?.name ?? quote.location_name ?? "Your garage";
  const customerName = quote.customer?.full_name?.split(" ")[0] ?? "there";
  const vehicle = quote.vehicle;
  const vehicleDesc = vehicle
    ? [vehicle.year, vehicle.make, vehicle.model].filter(Boolean).join(" ") || vehicle.registration || "your vehicle"
    : null;
  const primary = org?.primary_color || "#22c55e";

  const isStandalone = quote.source === "standalone";
  const eyebrow = isStandalone ? "Quote" : "Additional work found";
  const lede = isStandalone
    ? `Hi ${customerName}, here's the quote ${vehicleDesc ? `for ${vehicleDesc}` : ""} from ${garageName}. Review the items, then approve or decline below.`
    : `Hi ${customerName}, while working on ${vehicleDesc ?? "your vehicle"} we found extra work that needs your approval before we continue.`;

  return (
    <main className="dark relative min-h-screen w-full overflow-x-hidden bg-[#050c1a] text-white print:bg-white print:text-black">
      <AnimatedBackground brandColor={primary} />
      <header className="relative z-10 border-b border-white/10">
        <div className="max-w-2xl mx-auto px-4 py-4 flex items-center gap-3">
          {org?.logo_url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={org.logo_url} alt={garageName} className="h-10 w-auto" />
          )}
          <div>
            <div className="text-sm font-semibold">{garageName}</div>
            {org?.phone && (
              <PhoneLink phone={org.phone} className="inline-block py-1 text-sm text-gray-300 underline" />
            )}
          </div>
        </div>
      </header>

      <div className="relative z-10 max-w-2xl mx-auto px-4 py-6 flex flex-col gap-6">
        {financeOutcome === "success" && (
          <div className="rounded-lg border border-green-500/30 bg-green-500/10 px-4 py-3 text-sm text-green-400">
            Finance application complete — the garage has been notified.
          </div>
        )}
        {financeOutcome === "failed" && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-300">
            The finance application didn&apos;t complete. You can try again below or contact the garage.
          </div>
        )}
        <section>
          <div className="text-xs uppercase tracking-wide text-gray-400 mb-1">{eyebrow}</div>
          <h1 className="text-2xl font-bold">{quote.title ?? (isStandalone ? "Quote" : "Quote for extra work")}</h1>
          <p className="text-sm text-gray-300 mt-1">{lede}</p>
        </section>

        {quote.revision_number > 1 && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4">
            <p className="text-sm font-medium text-amber-300">
              Revised quote (version {quote.revision_number})
            </p>
            {quote.revision_note && (
              <p className="text-sm text-amber-300 mt-1 whitespace-pre-wrap">{quote.revision_note}</p>
            )}
          </div>
        )}

        {videoUrl ? (
          <video
            controls
            preload="metadata"
            playsInline
            src={videoUrl}
            className="w-full rounded-lg border bg-black"
          />
        ) : isStandalone ? null : (
          <div className="rounded-lg border bg-white/5 p-8 text-center text-sm text-gray-400">
            Video unavailable. Contact the garage if you need to see what was found.
          </div>
        )}

        {(isStandalone ? quote.customer_message : quote.description) && (
          <section className="rounded-lg border border-white/10 bg-white/[0.03] p-4">
            <div className="text-xs font-medium uppercase tracking-wide text-gray-400 mb-1">
              {isStandalone ? "Note from the garage" : "What we found"}
            </div>
            <p className="text-sm whitespace-pre-wrap">{isStandalone ? quote.customer_message : quote.description}</p>
          </section>
        )}

        {/* Single-item quotes render a static summary here; multi-item quotes
            let QuoteResponse own the per-item checkbox UI + recalculating total. */}
        {quote.items.length === 1 && (
          <section className="rounded-lg border border-white/10 bg-white/[0.03] overflow-hidden">
            <div className="px-4 py-2 bg-white/[0.03] border-b text-xs font-medium uppercase tracking-wide text-gray-400">Quote</div>
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-gray-400">
                <tr>
                  <th className="px-4 py-2 font-medium">Item</th>
                  <th className="px-4 py-2 font-medium text-right">Qty</th>
                  <th className="px-4 py-2 font-medium text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {quote.items.map((it) => (
                  <tr key={it.id} className="border-t">
                    <td className="px-4 py-2">
                      <div>{it.description}{noVatLabel(it)}</div>
                      {findingNote(it) && <p className="mt-0.5 whitespace-pre-wrap text-gray-300">{findingNote(it)}</p>}
                      <div className="text-xs text-gray-400 capitalize">{it.type}</div>
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">{it.quantity}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{formatGBP(it.quantity * it.unit_price)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-white/[0.03] text-sm">
                <tr className="border-t">
                  <td colSpan={2} className="px-4 py-1.5 text-right text-gray-400">Subtotal</td>
                  <td className="px-4 py-1.5 text-right tabular-nums">{formatGBP(quote.subtotal)}</td>
                </tr>
                <tr>
                  <td colSpan={2} className="px-4 py-1.5 text-right text-gray-400">VAT ({quote.vat_rate}%)</td>
                  <td className="px-4 py-1.5 text-right tabular-nums">{formatGBP(quote.vat_amount)}</td>
                </tr>
                <tr className="border-t-2 font-bold">
                  <td colSpan={2} className="px-4 py-2 text-right">Total</td>
                  <td className="px-4 py-2 text-right tabular-nums">{formatGBP(quote.total)}</td>
                </tr>
              </tfoot>
            </table>
          </section>
        )}

        {financeAvailable && financeOutcome !== "success" && (
          <SpreadTheCost
            slug={slug}
            token={token ?? ""}
            primaryColor={primary}
            totalFormatted={formatGBP(quote.total)}
          />
        )}

        <QuoteResponse
          slug={slug}
          token={token ?? ""}
          primaryColor={primary}
          items={quote.items}
          depositPct={Number(org?.quote_deposit_pct ?? 0)}
          depositMinTotal={depositMinTotal}
          vatRate={Number(quote.vat_rate)}
          beforeWork={isStandalone}
        />

        <QuoteQuestion garageName={garageName} phone={org?.phone ?? null} send={askQuoteQuestion.bind(null, slug, token ?? "")} />

        <p className="text-center text-xs text-gray-400">
          Quote expires {new Date(quote.expires_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}.{" "}
          <a
            href={`/quote/${slug}/print?t=${encodeURIComponent(token ?? "")}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-block py-1 underline"
          >
            Download PDF
          </a>
        </p>
      </div>
    </main>
  );
}

async function loadJobQuote(admin: ReturnType<typeof createAdminClient>, id: string): Promise<NormalisedQuote | null> {
  // Try the v2 select first (includes quote_deposit_pct), fall back to v1.
  const fullSelect =
    "id, location_id, status, title, description, video_path, subtotal, vat_rate, vat_amount, total, expires_at, revision_number, revision_note, job:jobs(customer:customers(full_name), vehicle:vehicles(registration, make, model, year)), location:locations(name, organization:organizations!organization_id(id, name, logo_url, primary_color, phone, quote_deposit_pct))";
  const v1Select =
    "id, location_id, status, title, description, video_path, subtotal, vat_rate, vat_amount, total, expires_at, revision_number, revision_note, job:jobs(customer:customers(full_name), vehicle:vehicles(registration, make, model, year)), location:locations(name, organization:organizations!organization_id(id, name, logo_url, primary_color, phone))";

  let raw: unknown = null;
  const first = await admin.from("quotes").select(fullSelect).eq("id", id).maybeSingle();
  if (first.error) {
    console.warn("[quote] job full select failed, retrying", first.error.message);
    const second = await admin.from("quotes").select(v1Select).eq("id", id).maybeSingle();
    raw = second.data;
  } else {
    raw = first.data;
  }
  type RawRow = {
    id: string;
    location_id: string;
    status: string;
    title: string | null;
    description: string | null;
    video_path: string;
    subtotal: number;
    vat_rate: number;
    vat_amount: number;
    total: number;
    expires_at: string;
    revision_number: number;
    revision_note: string | null;
    job: { customer: Customer | null; vehicle: Vehicle | null } | null;
    location: { name: string; organization: Org | null } | null;
  };
  const r = raw as RawRow | null;
  if (!r) return null;

  const { data: itemRows } = await admin
    .from("quote_items")
    .select("id, description, type, quantity, unit_price, no_vat, finding:inspection_items(customer_summary)")
    .eq("quote_id", id)
    .order("sort_order");

  return {
    id: r.id,
    source: "job",
    status: r.status,
    title: r.title,
    description: r.description,
    customer_message: null,
    video_path: r.video_path,
    subtotal: r.subtotal,
    vat_rate: r.vat_rate,
    vat_amount: r.vat_amount,
    total: r.total,
    expires_at: r.expires_at,
    revision_number: r.revision_number ?? 1,
    revision_note: r.revision_note,
    customer: r.job?.customer ?? null,
    vehicle: r.job?.vehicle ?? null,
    org: r.location?.organization ?? null,
    location_name: r.location?.name ?? null,
    items: (itemRows ?? []) as unknown as NormalisedQuote["items"],
  };
}

async function loadStandalone(admin: ReturnType<typeof createAdminClient>, id: string): Promise<NormalisedQuote | null> {
  const { data, error } = await admin
    .from("quotes")
    .select(
      "id, location_id, status, title, description, customer_message, video_path, subtotal, vat_rate, vat_amount, total, expires_at, revision_number, revision_note, customer:customers(full_name), vehicle:vehicles(registration, make, model, year), location:locations(name, organization:organizations!organization_id(id, name, logo_url, primary_color, phone, quote_deposit_pct))",
    )
    .eq("id", id)
    .maybeSingle();
  if (error) {
    console.error("[quote] standalone select failed", error.message);
    return null;
  }
  type RawRow = {
    id: string;
    location_id: string;
    status: string;
    title: string | null;
    description: string | null;
    customer_message: string | null;
    video_path: string | null;
    subtotal: number;
    vat_rate: number;
    vat_amount: number;
    total: number;
    expires_at: string;
    revision_number: number;
    revision_note: string | null;
    customer: Customer | null;
    vehicle: Vehicle | null;
    location: { name: string; organization: Org | null } | null;
  };
  const r = data as RawRow | null;
  if (!r) return null;

  const { data: itemRows } = await admin
    .from("quote_items")
    .select("id, description, type, quantity, unit_price, no_vat, finding:inspection_items(customer_summary)")
    .eq("quote_id", id)
    .order("sort_order");

  return {
    id: r.id,
    source: "standalone",
    status: r.status,
    title: r.title,
    description: r.description,
    customer_message: r.customer_message,
    video_path: r.video_path,
    subtotal: r.subtotal,
    vat_rate: r.vat_rate,
    vat_amount: r.vat_amount,
    total: r.total,
    expires_at: r.expires_at,
    revision_number: r.revision_number ?? 1,
    revision_note: r.revision_note,
    customer: r.customer,
    vehicle: r.vehicle,
    org: r.location?.organization ?? null,
    location_name: r.location?.name ?? null,
    items: (itemRows ?? []) as unknown as NormalisedQuote["items"],
  };
}

function renderDepositDue(deposit: UnpaidDeposit, slug: string, token: string, failed: boolean) {
  return (
    <main className="dark min-h-screen w-full grid place-items-center bg-[#0b0d11] px-4 text-white">
      <div className="max-w-md w-full rounded-lg border border-white/10 bg-white/[0.03] p-8 text-center">
        <h1 className="text-2xl font-bold mb-2">Pay your deposit</h1>
        <p className="text-sm text-gray-300 mb-6">
          You&apos;ve approved this quote. {deposit.org.name} will go ahead once your {formatGBP(deposit.amount)} deposit is paid.
        </p>
        {failed && (
          <p role="alert" className="mb-4 text-sm text-red-400">We couldn&apos;t open the payment page. Please try again.</p>
        )}
        <a
          href={`/quote/${slug}/pay-deposit?t=${encodeURIComponent(token)}`}
          className="block w-full rounded-lg bg-white px-4 py-3 text-sm font-semibold text-black hover:bg-white/90"
        >
          Pay {formatGBP(deposit.amount)} deposit
        </a>
        {deposit.org.phone && (
          <p className="mt-4 text-xs text-gray-400">
            Any questions? <PhoneLink phone={deposit.org.phone} />
          </p>
        )}
      </div>
    </main>
  );
}
