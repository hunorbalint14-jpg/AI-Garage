import { Resend } from "resend";
import {
  esc,
  REPLY_NOTE_SLOT,
  renderEmail,
  paragraphsToHtml,
  type EmailCta,
  type EmailDetailRow,
  type RenderEmailOpts,
} from "./email-layout";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadSuppressed } from "./email-suppression";

// Lazily-created Resend client. The Resend constructor THROWS when no API key
// is present, so building it at module scope breaks `next build` on any
// environment without RESEND_API_KEY (page-data collection imports this file).
// Deferring it keeps a missing key what env-checklist documents it to be — a
// runtime send failure, caught by the try/catch in each send helper.
let _resend: Resend | null = null;
const resendClient = () => (_resend ??= new Resend(process.env.RESEND_API_KEY));

// Lazily-created service-role client used only to consult the email
// suppression list (populated by the Resend webhook). Lazy so importing this
// module never requires the service-role env at import time.
let _admin: ReturnType<typeof createAdminClient> | null = null;
const suppressionClient = () => (_admin ??= createAdminClient());

const SENDER_NAME = process.env.RESEND_SENDER_NAME ?? "AI Garage";
const RAW_FROM = process.env.RESEND_FROM_EMAIL ?? "onboarding@resend.dev";
// Ensure the sender display name is always set. If the env value is a bare
// email address, wrap it; otherwise trust the caller's "Name <addr>" format.
const FROM = RAW_FROM.includes("<") ? RAW_FROM : `${SENDER_NAME} <${RAW_FROM}>`;

const PUBLIC_ORIGIN =
  process.env.NEXT_PUBLIC_ROOT_DOMAIN && !process.env.NEXT_PUBLIC_ROOT_DOMAIN.includes("localtest")
    ? `https://${process.env.NEXT_PUBLIC_ROOT_DOMAIN}`
    : "https://ai-garage.co.uk";
const ROOT_HOST = PUBLIC_ORIGIN.replace(/^https?:\/\//, "");
const LOGO_URL = `${PUBLIC_ORIGIN}/brand/icon/png/sms-avatar-brand-512.png`;

export type { EmailCta, EmailDetailRow };
export { paragraphsToHtml };

// Render a tenant-branded email into the shared shell with the platform's
// public origin filled in. Bespoke templates (booking confirmation, receipts)
// build their email body with this instead of hand-rolling a document.
export function renderBrandedEmail(opts: Omit<RenderEmailOpts, "publicOrigin">): string {
  return renderEmail({ ...opts, publicOrigin: PUBLIC_ORIGIN });
}

// Render a PLATFORM (AI Garage) branded email into the shared shell — the
// platform's own name + logo prefilled. For emails we send *as* AI Garage
// (owner onboarding, platform billing) rather than on a tenant's behalf.
export function renderPlatformEmail(
  opts: Omit<RenderEmailOpts, "publicOrigin" | "brandName" | "logoUrl">,
): string {
  return renderEmail({ brandName: SENDER_NAME, logoUrl: LOGO_URL, ...opts, publicOrigin: PUBLIC_ORIGIN });
}

// Build a tenant-aware booking URL: https://{slug}.ai-garage.co.uk/book
export function tenantBookingUrl(slug: string, path = "/book"): string {
  return `https://${slug}.${ROOT_HOST}${path}`;
}

// The customer portal (authenticated) where they reschedule/cancel a booking.
// Must use the ORG slug — the portal resolves the tenant from organizations.slug.
export function tenantPortalUrl(orgSlug: string, path = "/dashboard"): string {
  return `https://${orgSlug}.${ROOT_HOST}${path}`;
}

type GarageBrand = { name: string; primary_color: string | null; logo_url: string | null; phone: string | null };

// The garages these emails are sent for. One that can't be read goes out as AI Garage rather than not at all.
async function loadBrands(ids: (string | undefined)[]): Promise<Map<string, GarageBrand>> {
  const wanted = [...new Set(ids.filter((id) => id !== undefined))];
  if (wanted.length === 0) return new Map();
  const { data, error } = await suppressionClient()
    .from("organizations")
    .select("id, name, primary_color, logo_url, phone")
    .in("id", wanted);
  if (error) console.error("[email] garage brand not loaded", error.message);
  return new Map((data ?? []).map((o) => [o.id as string, o as GarageBrand]));
}

// Where customers' replies go, for the branches that have set it (Settings, Locations).
async function loadReplyAddresses(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id) => !!id))];
  if (wanted.length === 0) return new Map();
  const { data, error } = await suppressionClient().from("locations").select("id, reply_email").in("id", wanted);
  if (error) console.error("[email] reply addresses not loaded", error.message);
  return new Map((data ?? []).flatMap((l) => (l.reply_email ? [[l.id as string, l.reply_email as string]] : [])));
}

/** "Smith Motors via AI Garage": the garage's name, from our address. */
export function fromGarage(name: string | undefined): string {
  const clean = name?.replace(/[\r\n"<>\\]/g, " ").replace(/\s+/g, " ").trim();
  if (!clean) return FROM;
  return `"${clean} via ${SENDER_NAME}" <${FROM.slice(FROM.indexOf("<") + 1, FROM.lastIndexOf(">"))}>`;
}

// Generic transactional email body: the text in the shared shell, as the
// garage when it is sent for one, else as AI Garage.
function textToHtml(bodyHtml: string, cta?: EmailCta, unsubscribeUrl?: string, garage?: GarageBrand): string {
  return renderEmail({
    brandName: garage?.name ?? SENDER_NAME,
    logoUrl: garage ? garage.logo_url : LOGO_URL,
    accentColor: garage?.primary_color ?? undefined,
    bodyHtml,
    cta,
    unsubscribeUrl,
    publicOrigin: PUBLIC_ORIGIN,
  });
}

/**
 * Marketing opt-out for one message. `pageUrl` is the human landing page
 * (a button press is required, so link scanners can't unsubscribe anyone);
 * `oneClickUrl` takes the RFC 8058 POST that Gmail and Yahoo send from their
 * own "Unsubscribe" button.
 */
export type EmailUnsubscribe = { pageUrl: string; oneClickUrl: string };

function appendCtaToText(text: string, cta?: EmailCta): string {
  if (!cta) return text;
  return `${text}\n\n${cta.label}: ${cta.url}`;
}

// What Resend needs for one email, sent alone or in a batch.
function emailContent(
  { text, cta, unsubscribe, bodyHtml, html }: Pick<BatchEmailItem, "text" | "cta" | "unsubscribe"> & { bodyHtml?: string; html?: string },
  garage?: GarageBrand,
  replyTo?: string,
) {
  // Without a reply address a customer's answer reaches nobody, so say how to reach the garage.
  const note =
    garage && !replyTo
      ? `Nobody reads replies to this email. Please ${garage.phone ? `call ${garage.name} on ${garage.phone}` : `contact ${garage.name} directly`}.`
      : "";
  const plain = appendCtaToText(text, cta) + (note && `\n\n${note}`);
  return {
    from: fromGarage(garage?.name),
    text: unsubscribe ? `${plain}\n\nUnsubscribe: ${unsubscribe.pageUrl}` : plain,
    html: (html ?? textToHtml(bodyHtml ?? paragraphsToHtml(text), cta, unsubscribe?.pageUrl, garage)).replace(
      REPLY_NOTE_SLOT,
      () => note && `${esc(note)}<br>`,
    ),
    ...(replyTo ? { replyTo } : {}),
    ...(unsubscribe
      ? {
          headers: {
            "List-Unsubscribe": `<${unsubscribe.oneClickUrl}>`,
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          },
        }
      : {}),
  };
}

export type SendEmailResult =
  | { success: true; messageId: string }
  | { success: false; error: string; suppressed?: boolean };

export type BatchEmailItem = {
  to: string;
  /** The garage this is sent for: its name, logo and colour. Leave out for AI Garage's own emails. */
  organizationId?: string;
  /** The branch it is about: customers' replies go to its reply address. Pass it with organizationId. */
  locationId?: string | null;
  subject: string;
  text: string;
  cta?: EmailCta;
  unsubscribe?: EmailUnsubscribe;
};

export type BatchEmailItemResult = {
  success: boolean;
  error: string | null;
  // Null when the chunk had partial failures: Resend's permissive batch
  // response doesn't say which created id belongs to which input then.
  messageId: string | null;
  // True when the item was skipped because the recipient is on the
  // suppression list (hard bounce / complaint) rather than actually sent.
  suppressed?: boolean;
};

const RESEND_BATCH_LIMIT = 100;

// Send many emails via Resend's batch endpoint (100 per call) instead of one
// request per recipient. Results align 1:1 with `items`. Never throws.
export async function sendEmailBatch(items: BatchEmailItem[]): Promise<BatchEmailItemResult[]> {
  const results: BatchEmailItemResult[] = items.map(() => ({
    success: false,
    error: "Not sent",
    messageId: null,
  }));

  // Skip suppressed recipients (hard bounce / complaint) — never send to them.
  const [suppressed, brands, replyAddresses] = await Promise.all([
    loadSuppressed(suppressionClient(), items.map((i) => i.to)),
    loadBrands(items.map((i) => i.organizationId)),
    loadReplyAddresses(items.map((i) => i.locationId)),
  ]);

  for (let start = 0; start < items.length; start += RESEND_BATCH_LIMIT) {
    // The indices in this chunk we will actually send — suppressed ones are
    // marked in-place and left out of the Resend call, so the response index
    // maps back through `sendIdx`.
    const sendIdx: number[] = [];
    for (let i = start; i < Math.min(start + RESEND_BATCH_LIMIT, items.length); i++) {
      if (suppressed.has(items[i].to.trim().toLowerCase())) {
        results[i] = { success: false, error: "Recipient suppressed (bounce/complaint).", messageId: null, suppressed: true };
      } else {
        sendIdx.push(i);
      }
    }
    if (sendIdx.length === 0) continue;

    const batch = sendIdx.map((i) => items[i]);
    try {
      const { data, error } = await resendClient().batch.send(
        batch.map((i) => ({
          to: [i.to],
          subject: i.subject,
          ...emailContent(i, brands.get(i.organizationId ?? ""), replyAddresses.get(i.locationId ?? "")),
        })),
        { batchValidation: "permissive" },
      );

      if (error) {
        for (const i of sendIdx) results[i] = { success: false, error: error.message, messageId: null };
        continue;
      }

      const failedByIndex = new Map<number, string>();
      for (const e of data?.errors ?? []) failedByIndex.set(e.index, e.message);
      const idsAligned = failedByIndex.size === 0 && (data?.data?.length ?? 0) === batch.length;

      for (let j = 0; j < batch.length; j++) {
        const failure = failedByIndex.get(j);
        results[sendIdx[j]] = failure
          ? { success: false, error: failure, messageId: null }
          : { success: true, error: null, messageId: idsAligned ? data!.data[j].id : null };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Unknown email error";
      for (const i of sendIdx) results[i] = { success: false, error: msg, messageId: null };
    }
  }

  return results;
}

export async function sendEmail({
  to,
  organizationId,
  locationId,
  subject,
  ...content
}: BatchEmailItem & {
  /** The body as HTML inside our design, where plain paragraphs aren't enough. */
  bodyHtml?: string;
  /** A whole document of its own. */
  html?: string;
}): Promise<SendEmailResult> {
  try {
    const [suppressed, brands, replyAddresses] = await Promise.all([
      loadSuppressed(suppressionClient(), [to]),
      loadBrands([organizationId]),
      loadReplyAddresses([locationId]),
    ]);
    if (suppressed.has(to.trim().toLowerCase())) {
      return { success: false, suppressed: true, error: "Recipient suppressed (previous hard bounce or spam complaint)." };
    }

    const { data, error } = await resendClient().emails.send({
      to: [to],
      subject,
      ...emailContent(content, brands.get(organizationId ?? ""), replyAddresses.get(locationId ?? "")),
    });

    if (error) return { success: false, error: error.message };
    return { success: true, messageId: data?.id ?? "unknown" };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Unknown email error",
    };
  }
}
