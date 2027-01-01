"use server";

import { revalidatePath } from "next/cache";
import { requireStaffContext } from "@/lib/staff-context";
import { hasPermission } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email";
import { sendSms } from "@/lib/sms";
import { sendWhatsApp } from "@/lib/whatsapp";
import { garageLabel, garageLocationBlock, garageLocationInline } from "@/lib/garage-identity";
import { logAudit } from "@/lib/audit";
import {
  generateQuoteToken,
  generateQuoteSlug,
  generateStandaloneQuoteSlug,
  hashQuoteToken,
  tenantQuoteUrl,
} from "@/lib/quote-links";
import {
  QUOTE_VIDEO_MAX_BYTES,
  isAllowedVideoMime,
  createUploadUrl,
  videoObjectExists,
  isIssuedVideoPath,
  standaloneVideoPath,
  removeVideoObject,
} from "@/lib/quote-storage";
import { computeTotals } from "@/lib/quote-service";
import { invoicedVatRate } from "@/lib/vat";
import { decrypt } from "@/lib/encryption";
import { dispatchQuoteReminder, encryptLinkToken } from "@/lib/quote-reminders";
import { checkQuoteLineRefs } from "@/lib/quote-line-refs";
import { labourSource, type LabourSource } from "@/lib/labour-history";
import { createBooking } from "../bookings/actions";

// These quotes store only product links; findings belong to job quotes.
const productRefs = (items: StandaloneQuoteItemInput[]) => items.map((i) => ({ product_id: i.product_id }));

export type StandaloneQuoteItemInput = {
  description: string;
  type: "part" | "labour" | "other";
  quantity: number;
  unit_price: number;
  product_id?: string | null;
  /** Where a labour line's hours came from; null when typed in. */
  labour_source?: LabourSource | null;
  /** This line carries no VAT, such as an MOT test fee. */
  no_vat?: boolean;
  /** The health check finding a job quote's line came from. Kept when a draft is edited. */
  inspection_item_id?: string | null;
};


// ---------------------------------------------------------------------------
// Step 1 — mint a signed upload URL for the (optional) diagnosis video.
// Client PUTs file directly to Supabase Storage; server records the storage
// path on the quote row in createStandaloneQuote.
// ---------------------------------------------------------------------------
export type PrepareUploadResult =
  | { error: string }
  | { success: true; uploadUrl: string; path: string; quoteId: string };

export async function prepareStandaloneQuoteUpload(
  fileMime: string,
  fileSizeBytes: number,
  fileExt: string,
): Promise<PrepareUploadResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "quotes_draft")) return { error: "Permission denied." };

  if (!isAllowedVideoMime(fileMime)) {
    return { error: "Unsupported video format. Use MP4, MOV, or WebM." };
  }
  if (fileSizeBytes > QUOTE_VIDEO_MAX_BYTES) {
    return { error: "Video too large (max 80 MB)." };
  }

  // Pre-mint the quote id so the path is stable across mint + insert.
  const quoteId = crypto.randomUUID();
  const path = standaloneVideoPath(ctx.location.id, quoteId, fileExt);
  const upload = await createUploadUrl(path);
  if ("error" in upload) return { error: upload.error };
  return { success: true, uploadUrl: upload.url, path, quoteId };
}

// ---------------------------------------------------------------------------
// createStandaloneQuote — inserts a draft (or pending if sendImmediately).
// expiresInDays defaults from organizations.quote_validity_days (UK = 30).
// ---------------------------------------------------------------------------
export type CreateStandaloneQuoteResult =
  | { error: string }
  | { success: true; quoteId: string; customerUrl?: string; total: number };

export async function createStandaloneQuote(args: {
  quoteId?: string;
  customerId: string;
  vehicleId?: string | null;
  title?: string;
  description?: string;
  customerMessage?: string;
  items: StandaloneQuoteItemInput[];
  videoPath?: string | null;
  videoMime?: string | null;
  videoSizeBytes?: number | null;
  expiresInDays?: number;
  sendImmediately?: boolean;
}): Promise<CreateStandaloneQuoteResult> {
  const ctx = await requireStaffContext();
  // Send-immediately requires the send permission too; otherwise drafting is enough.
  const needed = args.sendImmediately ? "quotes_send" : "quotes_draft";
  if (!hasPermission(ctx, needed)) return { error: "Permission denied." };
  const admin = createAdminClient();

  if (!args.items.length) return { error: "Add at least one line item." };
  for (const it of args.items) {
    if (!it.description?.trim()) return { error: "Every item needs a description." };
    if (!["part", "labour", "other"].includes(it.type)) return { error: "Invalid item type." };
    if (!Number.isFinite(it.quantity) || it.quantity <= 0) return { error: "Quantity must be greater than 0." };
    if (!Number.isFinite(it.unit_price) || it.unit_price < 0) return { error: "Unit price must be 0 or greater." };
  }

  const refErr = await checkQuoteLineRefs(admin, productRefs(args.items), { locationId: ctx.location.id });
  if (refErr) return { error: refErr };

  // Verify customer + vehicle belong to this org (both are org-global now).
  const { data: customer } = await admin
    .from("customers")
    .select("id, organization_id")
    .eq("id", args.customerId)
    .maybeSingle();
  if (!customer || (customer as { organization_id: string }).organization_id !== ctx.organization.id) {
    return { error: "Customer not found." };
  }
  if (args.vehicleId) {
    const { data: vehicle } = await admin
      .from("vehicles")
      .select("id, organization_id, customer_id")
      .eq("id", args.vehicleId)
      .maybeSingle();
    type V = { id: string; organization_id: string; customer_id: string };
    const v = vehicle as V | null;
    if (!v || v.organization_id !== ctx.organization.id) {
      return { error: "Vehicle not found." };
    }
    if (v.customer_id !== args.customerId) {
      return { error: "Vehicle does not belong to the selected customer." };
    }
  }

  // If a videoPath was provided it must be the path prepareStandaloneQuoteUpload
  // issued for this branch and quote id, then sanity-check it landed in storage.
  if (args.videoPath) {
    const issued = args.quoteId
      ? isIssuedVideoPath(args.videoPath, { locationId: ctx.location.id, parent: "standalone", quoteId: args.quoteId })
      : false;
    if (!issued) return { error: "Video upload not found — please retry." };
    const exists = await videoObjectExists(args.videoPath);
    if (!exists) return { error: "Video upload not found — please retry." };
  }

  const vatRate = await invoicedVatRate(admin, ctx.organization.id, "standard");
  const { subtotal, vat, total } = computeTotals(args.items, vatRate);

  // Look up the org-level default validity if the caller didn't override.
  let validityDays = args.expiresInDays;
  if (!validityDays) {
    const { data: org } = await admin
      .from("organizations")
      .select("quote_validity_days")
      .eq("id", ctx.organization.id)
      .maybeSingle();
    validityDays = Number((org as { quote_validity_days?: number } | null)?.quote_validity_days ?? 30);
  }
  if (!Number.isFinite(validityDays) || validityDays < 1 || validityDays > 365) validityDays = 30;

  const quoteId = args.quoteId ?? crypto.randomUUID();
  const sendNow = !!args.sendImmediately;

  const insertPayload: Record<string, unknown> = {
    id: quoteId,
    quote_type: "standalone",
    location_id: ctx.location.id,
    organization_id: ctx.organization.id,
    customer_id: args.customerId,
    vehicle_id: args.vehicleId ?? null,
    created_by: ctx.user.id,
    title: args.title?.trim() || null,
    description: args.description?.trim() || null,
    customer_message: args.customerMessage?.trim() || null,
    video_path: args.videoPath ?? null,
    video_mime: args.videoMime ?? null,
    video_size_bytes: args.videoSizeBytes ?? null,
    subtotal,
    vat_rate: vatRate,
    vat_amount: vat,
    total,
    status: sendNow ? "pending" : "draft",
  };

  let customerUrl: string | undefined;
  let token: string | undefined;

  if (sendNow) {
    token = generateQuoteToken();
    const slug = generateStandaloneQuoteSlug();
    const expiresAt = new Date(Date.now() + validityDays * 24 * 60 * 60 * 1000).toISOString();
    insertPayload.token_hash = hashQuoteToken(token);
    insertPayload.link_token_encrypted = encryptLinkToken(token);
    insertPayload.slug = slug;
    insertPayload.expires_at = expiresAt;
    customerUrl = tenantQuoteUrl(ctx.organization.slug, slug, token);
  }

  const { error: insertErr } = await admin.from("quotes").insert(insertPayload);
  if (insertErr) {
    if (args.videoPath) await removeVideoObject(args.videoPath);
    return { error: `Failed to save quote: ${insertErr.message}` };
  }

  const itemRows = args.items.map((it, idx) => ({
    quote_id: quoteId,
    description: it.description.trim(),
    type: it.type,
    quantity: it.quantity,
    unit_price: it.unit_price,
    no_vat: !!it.no_vat,
    product_id: it.product_id ?? null,
    labour_source: it.type === "labour" ? labourSource(it.labour_source) : null,
    sort_order: idx,
  }));
  const { error: itemsErr } = await admin.from("quote_items").insert(itemRows);
  if (itemsErr) {
    await admin.from("quotes").delete().eq("id", quoteId);
    if (args.videoPath) await removeVideoObject(args.videoPath);
    return { error: `Failed to save items: ${itemsErr.message}` };
  }

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "quote.create",
    entityType: "standalone_quote",
    entityId: quoteId,
    metadata: { customer_id: args.customerId, vehicle_id: args.vehicleId ?? null, total, items: args.items.length, draft: !sendNow },
  });

  revalidatePath("/staff/quotes");
  revalidatePath(`/staff/quotes/${quoteId}`);

  return { success: true, quoteId, customerUrl, total };
}

// ---------------------------------------------------------------------------
// sendStandaloneQuoteWithToken — used when staff finalises a draft. Mints the
// token + slug + expires_at, dispatches email + SMS, transitions to pending.
// For sending fresh: caller uses createStandaloneQuote with sendImmediately=true
// and gets the customerUrl back directly.
// ---------------------------------------------------------------------------
export type SendStandaloneResult =
  | { error: string }
  | { success: true; channels: string[]; customerUrl: string };

export async function sendStandaloneQuoteDraft(
  quoteId: string,
): Promise<SendStandaloneResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "quotes_send")) return { error: "Permission denied." };
  const admin = createAdminClient();

  type DraftRow = {
    id: string;
    location_id: string;
    status: string;
    total: number;
    title: string | null;
    customer_message: string | null;
    customer: { full_name: string | null; email: string | null; phone: string | null } | null;
    vehicle: { registration: string | null } | null;
  };
  const { data } = await admin
    .from("quotes")
    .select("id, location_id, status, total, title, customer_message, customer:customers(full_name, email, phone), vehicle:vehicles(registration)")
    .eq("id", quoteId)
    .maybeSingle();
  const q = data as DraftRow | null;
  if (!q || q.location_id !== ctx.location.id) return { error: "Quote not found." };
  if (q.status !== "draft") return { error: "Quote can only be sent from draft." };

  const customer = q.customer;
  if (!customer?.email && !customer?.phone) {
    return { error: "This customer has no email or phone. Add one on their record first." };
  }

  // Look up validity-days default to compute expiry, plus the active branch's
  // address so the customer's quote names where it came from.
  const [{ data: org }, { data: locRow }] = await Promise.all([
    admin
      .from("organizations")
      .select("quote_validity_days, name")
      .eq("id", ctx.organization.id)
      .maybeSingle(),
    admin.from("locations").select("address").eq("id", ctx.location.id).maybeSingle(),
  ]);
  type OrgRow = { quote_validity_days: number | null; name: string };
  const orgRow = org as OrgRow | null;
  const locationAddress = (locRow as { address: string | null } | null)?.address ?? null;
  const validityDays = Number(orgRow?.quote_validity_days ?? 30);

  const token = generateQuoteToken();
  const slug = generateStandaloneQuoteSlug();
  const expiresAt = new Date(Date.now() + validityDays * 24 * 60 * 60 * 1000).toISOString();

  const { error: updateErr } = await admin
    .from("quotes")
    .update({
      status: "pending",
      token_hash: hashQuoteToken(token),
      link_token_encrypted: encryptLinkToken(token),
      slug,
      expires_at: expiresAt,
      sent_at: new Date().toISOString(),
    })
    .eq("id", quoteId)
    .eq("status", "draft");
  if (updateErr) return { error: updateErr.message };

  const url = tenantQuoteUrl(ctx.organization.slug, slug, token);
  const result = await dispatchStandaloneNotification({
    organizationId: ctx.organization.id,
    locationId: ctx.location.id,
    customer,
    vehicleReg: q.vehicle?.registration ?? null,
    title: q.title,
    total: q.total,
    garageName: orgRow?.name ?? ctx.organization.name,
    locationName: ctx.location.name,
    address: locationAddress,
    url,
  });

  if (result.channels.length === 0) {
    // Roll back so staff can fix contact details + retry.
    await admin
      .from("quotes")
      .update({ status: "draft", token_hash: null, link_token_encrypted: null, slug: null, expires_at: null, sent_at: null })
      .eq("id", quoteId);
    return { error: "It couldn't be sent. Check the customer's email and phone, then try again." };
  }

  await admin.from("quotes").update({ sent_channels: result.channels }).eq("id", quoteId);

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "quote.send",
    entityType: "standalone_quote",
    entityId: quoteId,
    metadata: { channels: result.channels, total: q.total },
  });

  revalidatePath("/staff/quotes");
  revalidatePath(`/staff/quotes/${quoteId}`);
  return { success: true, channels: result.channels, customerUrl: url };
}

// Unified "send a draft" for BOTH quote types (called from the central quote
// detail). Mints token/slug/expiry, dispatches email+SMS, flips draft→pending.
// Customer/vehicle come from the quote directly (standalone) or its job (DVI).
export async function sendQuoteDraft(quoteId: string): Promise<SendStandaloneResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "quotes_send")) return { error: "Permission denied." };
  const admin = createAdminClient();

  type PersonRef = { full_name: string | null; email: string | null; phone: string | null } | null;
  const { data } = await admin
    .from("quotes")
    .select(
      "id, quote_type, location_id, status, total, title, customer:customers(full_name, email, phone), vehicle:vehicles(registration), job:jobs(customer:customers(full_name, email, phone), vehicle:vehicles(registration))",
    )
    .eq("id", quoteId)
    .maybeSingle();
  const q = data as unknown as {
    id: string;
    quote_type: "job" | "standalone";
    location_id: string;
    status: string;
    total: number;
    title: string | null;
    customer: PersonRef;
    vehicle: { registration: string | null } | null;
    job: { customer: PersonRef; vehicle: { registration: string | null } | null } | null;
  } | null;
  if (!q || q.location_id !== ctx.location.id) return { error: "Quote not found." };
  if (q.status !== "draft") return { error: "Quote can only be sent from draft." };

  const customer = q.quote_type === "job" ? q.job?.customer ?? null : q.customer;
  const vehicleReg = (q.quote_type === "job" ? q.job?.vehicle : q.vehicle)?.registration ?? null;
  if (!customer?.email && !customer?.phone) {
    return { error: "This customer has no email or phone. Add one on their record first." };
  }

  const [{ data: org }, { data: locRow }] = await Promise.all([
    admin.from("organizations").select("quote_validity_days, name").eq("id", ctx.organization.id).maybeSingle(),
    admin.from("locations").select("address").eq("id", ctx.location.id).maybeSingle(),
  ]);
  const validityDays = Number((org as { quote_validity_days?: number } | null)?.quote_validity_days ?? 30);
  const locationAddress = (locRow as { address: string | null } | null)?.address ?? null;

  const token = generateQuoteToken();
  const slug = q.quote_type === "job" ? generateQuoteSlug() : generateStandaloneQuoteSlug();
  const expiresAt = new Date(Date.now() + validityDays * 24 * 60 * 60 * 1000).toISOString();

  const { error: updateErr } = await admin
    .from("quotes")
    .update({ status: "pending", token_hash: hashQuoteToken(token), link_token_encrypted: encryptLinkToken(token), slug, expires_at: expiresAt, sent_at: new Date().toISOString() })
    .eq("id", quoteId)
    .eq("status", "draft");
  if (updateErr) return { error: updateErr.message };

  const url = tenantQuoteUrl(ctx.organization.slug, slug, token);
  const result = await dispatchStandaloneNotification({
    organizationId: ctx.organization.id,
    locationId: ctx.location.id,
    customer,
    vehicleReg,
    title: q.title,
    total: q.total,
    garageName: (org as { name?: string } | null)?.name ?? ctx.organization.name,
    locationName: ctx.location.name,
    address: locationAddress,
    url,
  });

  if (result.channels.length === 0) {
    await admin
      .from("quotes")
      .update({ status: "draft", token_hash: null, link_token_encrypted: null, slug: null, expires_at: null, sent_at: null })
      .eq("id", quoteId);
    return { error: "It couldn't be sent. Check the customer's email and phone, then try again." };
  }

  await admin.from("quotes").update({ sent_channels: result.channels }).eq("id", quoteId);

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "quote.send",
    entityType: q.quote_type === "job" ? "job_quote" : "standalone_quote",
    entityId: quoteId,
    metadata: { channels: result.channels, total: q.total },
  });

  revalidatePath("/staff/quotes");
  revalidatePath(`/staff/quotes/${quoteId}`);
  return { success: true, channels: result.channels, customerUrl: url };
}

// Used by createStandaloneQuote(sendImmediately=true) — mirrors above but
// the row was just inserted with token_hash + slug + expires_at all in place.
// Caller passes the raw token captured in memory at insert time.
export async function sendFreshStandaloneQuote(
  quoteId: string,
  token: string,
): Promise<SendStandaloneResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "quotes_send")) return { error: "Permission denied." };
  const admin = createAdminClient();

  type Row = {
    id: string;
    location_id: string;
    status: string;
    slug: string | null;
    total: number;
    title: string | null;
    customer: { full_name: string | null; email: string | null; phone: string | null } | null;
    vehicle: { registration: string | null } | null;
  };
  const { data } = await admin
    .from("quotes")
    .select("id, location_id, status, slug, total, title, customer:customers(full_name, email, phone), vehicle:vehicles(registration)")
    .eq("id", quoteId)
    .maybeSingle();
  const q = data as Row | null;
  if (!q || q.location_id !== ctx.location.id) return { error: "Quote not found." };
  if (q.status !== "pending" || !q.slug) return { error: "Quote not in a sendable state." };

  const customer = q.customer;
  if (!customer?.email && !customer?.phone) {
    return { error: "This customer has no email or phone. Add one on their record first." };
  }

  const { data: locRow } = await admin
    .from("locations")
    .select("address")
    .eq("id", ctx.location.id)
    .maybeSingle();
  const locationAddress = (locRow as { address: string | null } | null)?.address ?? null;

  const url = tenantQuoteUrl(ctx.organization.slug, q.slug, token);
  const result = await dispatchStandaloneNotification({
    organizationId: ctx.organization.id,
    locationId: ctx.location.id,
    customer,
    vehicleReg: q.vehicle?.registration ?? null,
    title: q.title,
    total: q.total,
    garageName: ctx.organization.name,
    locationName: ctx.location.name,
    address: locationAddress,
    url,
  });

  if (result.channels.length === 0) return { error: "It couldn't be sent. Check the customer's email and phone, then try again." };

  await admin
    .from("quotes")
    .update({ sent_at: new Date().toISOString(), sent_channels: result.channels })
    .eq("id", quoteId);

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "quote.send",
    entityType: "standalone_quote",
    entityId: quoteId,
    metadata: { channels: result.channels, total: q.total },
  });

  revalidatePath("/staff/quotes");
  revalidatePath(`/staff/quotes/${quoteId}`);
  return { success: true, channels: result.channels, customerUrl: url };
}

export type QuoteNotifyChannel = "email" | "sms" | "whatsapp";

async function dispatchStandaloneNotification(args: {
  customer: { full_name: string | null; email: string | null; phone: string | null };
  vehicleReg: string | null;
  title: string | null;
  total: number;
  organizationId: string;
  locationId: string;
  garageName: string;
  locationName: string | null;
  address: string | null;
  url: string;
  // Which channels to attempt — defaults to the original email+SMS behaviour.
  channels?: QuoteNotifyChannel[];
  // Set for a re-send after edit: copy switches to "updated quote" + the
  // customer-facing note, and warns that the previous link no longer works.
  revision?: { number: number; note: string };
}): Promise<{ channels: string[] }> {
  const { customer, vehicleReg, title, total, organizationId, locationId, garageName, locationName, address, url, revision } = args;
  const wanted = new Set<QuoteNotifyChannel>(args.channels ?? ["email", "sms"]);
  const firstName = customer.full_name?.split(" ")[0] ?? "there";
  const totalFmt = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(total);
  const refSuffix = vehicleReg ? ` for ${vehicleReg}` : "";
  // Name the issuing branch (+ address) so the customer knows who/where it's from.
  const identity = { orgName: garageName, locationName, address };
  const where = garageLabel(identity);

  const channels: string[] = [];

  if (wanted.has("email") && customer.email) {
    const subject = revision
      ? `Updated quote from ${where} — revision ${revision.number}`
      : `Quote from ${where}`;
    const text = revision
      ? `Hi ${firstName},\n\n${title ? title + "\n\n" : ""}We've updated your quote${refSuffix}: ${totalFmt} (inc. VAT).\n\nHere's what changed:\n${revision.note}\n\nThe previous link no longer works — please use the button below to review and respond to the current version.\n\n${garageLocationBlock(identity)}`
      : `Hi ${firstName},\n\n${title ? title + "\n\n" : ""}Here's your quote${refSuffix}: ${totalFmt} (inc. VAT).\n\nReview the line items and approve or decline online.\n\n${garageLocationBlock(identity)}`;
    const result = await sendEmail({
      to: customer.email,
      organizationId,
      locationId,
      subject,
      text,
      cta: { url, label: revision ? "View updated quote" : "View quote" },
    });
    if (result.success) channels.push("email");
  }

  const smsBody = revision
    ? `Hi ${firstName}, ${garageLocationInline(identity)} has updated your quote${refSuffix}: ${totalFmt}. What changed: ${revision.note} View + respond (previous link is void): ${url}`
    : `Hi ${firstName}, ${garageLocationInline(identity)} has sent you a quote${refSuffix}: ${totalFmt}. View + decide: ${url}`;

  if (wanted.has("sms") && customer.phone) {
    const result = await sendSms({ organizationId, to: customer.phone, body: smsBody });
    if (result.success) channels.push("sms");
  }

  if (wanted.has("whatsapp") && customer.phone) {
    const result = await sendWhatsApp({ organizationId, to: customer.phone, body: smsBody });
    if (result.success) channels.push("whatsapp");
  }

  return { channels };
}

// ---------------------------------------------------------------------------
// reviseQuote — edit-after-send (Phase 5, #244). Works for BOTH quote types.
// Snapshots the pre-revision items into quote_revisions, replaces the items,
// mints a NEW token + slug (the old customer link dies), bumps
// revision_number, and re-sends on the selected channels with the mandatory
// customer-facing note.
// ---------------------------------------------------------------------------
export type ReviseQuoteResult =
  | { error: string }
  // channels may be empty if every selected channel failed — the revision has
  // still happened (old link is void), so the UI must surface customerUrl.
  | { success: true; channels: string[]; customerUrl: string };

export async function reviseQuote(args: {
  quoteId: string;
  title?: string;
  description?: string;
  customerMessage?: string;
  items: StandaloneQuoteItemInput[];
  revisionNote: string;
  channels: QuoteNotifyChannel[];
}): Promise<ReviseQuoteResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "quotes_send")) return { error: "Permission denied." };
  const admin = createAdminClient();

  const note = args.revisionNote?.trim();
  if (!note) return { error: "A customer-facing note describing what changed is required." };
  if (!args.channels?.length) return { error: "Choose how to tell the customer." };
  if (!args.items.length) return { error: "Add at least one line item." };
  for (const it of args.items) {
    if (!it.description?.trim()) return { error: "Every item needs a description." };
    if (!["part", "labour", "other"].includes(it.type)) return { error: "Invalid item type." };
    if (!Number.isFinite(it.quantity) || it.quantity <= 0) return { error: "Quantity must be greater than 0." };
    if (!Number.isFinite(it.unit_price) || it.unit_price < 0) return { error: "Unit price must be 0 or greater." };
  }

  type PersonRef = { full_name: string | null; email: string | null; phone: string | null } | null;
  const { data } = await admin
    .from("quotes")
    .select(
      "id, quote_type, location_id, status, revision_number, title, customer:customers(full_name, email, phone), vehicle:vehicles(registration), job:jobs(customer:customers(full_name, email, phone), vehicle:vehicles(registration))",
    )
    .eq("id", args.quoteId)
    .maybeSingle();
  const q = data as unknown as {
    id: string;
    quote_type: "job" | "standalone";
    location_id: string;
    status: string;
    revision_number: number;
    title: string | null;
    customer: PersonRef;
    vehicle: { registration: string | null } | null;
    job: { customer: PersonRef; vehicle: { registration: string | null } | null } | null;
  } | null;
  if (!q || q.location_id !== ctx.location.id) return { error: "Quote not found." };
  if (q.status !== "pending" && q.status !== "expired") {
    return { error: "Only pending or expired quotes can be revised." };
  }
  const refErr = await checkQuoteLineRefs(admin, productRefs(args.items), { locationId: ctx.location.id });
  if (refErr) return { error: refErr };

  const customer = q.quote_type === "job" ? q.job?.customer ?? null : q.customer;
  const vehicleReg = (q.quote_type === "job" ? q.job?.vehicle : q.vehicle)?.registration ?? null;
  if (!customer?.email && !customer?.phone) {
    return { error: "This customer has no email or phone. Add one on their record first." };
  }

  // Snapshot the items as they are BEFORE this revision; the row carries the
  // NEW version number + the note explaining what changed going into it.
  const { data: oldItems } = await admin
    .from("quote_items")
    .select("id, description, type, quantity, unit_price, no_vat, product_id, sort_order")
    .eq("quote_id", args.quoteId)
    .order("sort_order");
  const newRevision = (q.revision_number ?? 1) + 1;
  const { error: snapErr } = await admin.from("quote_revisions").insert({
    quote_id: args.quoteId,
    revision_number: newRevision,
    note,
    created_by: ctx.user.id,
    items_snapshot: oldItems ?? [],
  });
  if (snapErr) return { error: `Failed to record revision: ${snapErr.message}` };

  const [{ data: org }, { data: locRow }] = await Promise.all([
    admin.from("organizations").select("quote_validity_days, name").eq("id", ctx.organization.id).maybeSingle(),
    admin.from("locations").select("address").eq("id", ctx.location.id).maybeSingle(),
  ]);
  let validityDays = Number((org as { quote_validity_days?: number } | null)?.quote_validity_days ?? 30);
  if (!Number.isFinite(validityDays) || validityDays < 1 || validityDays > 365) validityDays = 30;
  const locationAddress = (locRow as { address: string | null } | null)?.address ?? null;

  // A new version is priced like a new quote, so a garage that has since
  // registered (or left) for VAT gets the right rate.
  const vatRate = await invoicedVatRate(admin, ctx.organization.id, "standard");
  const { subtotal, vat, total } = computeTotals(args.items, vatRate);

  // New token + slug: the old customer link stops resolving immediately.
  const token = generateQuoteToken();
  const slug = q.quote_type === "job" ? generateQuoteSlug() : generateStandaloneQuoteSlug();
  const expiresAt = new Date(Date.now() + validityDays * 24 * 60 * 60 * 1000).toISOString();

  const { error: updateErr } = await admin
    .from("quotes")
    .update({
      title: args.title !== undefined ? args.title.trim() || null : q.title,
      description: args.description !== undefined ? args.description.trim() || null : undefined,
      customer_message: args.customerMessage !== undefined ? args.customerMessage.trim() || null : undefined,
      subtotal,
      vat_rate: vatRate,
      vat_amount: vat,
      total,
      status: "pending",
      token_hash: hashQuoteToken(token),
      link_token_encrypted: encryptLinkToken(token),
      slug,
      expires_at: expiresAt,
      revision_number: newRevision,
      revision_note: note,
      // Reset engagement for the new version.
      sent_at: new Date().toISOString(),
      viewed_at: null,
      viewed_count: 0,
      responded_at: null,
      decline_reason: null,
      // A revision is a fresh version — the reminder clock starts over.
      reminder_count: 0,
      last_reminder_at: null,
    })
    .eq("id", args.quoteId)
    .in("status", ["pending", "expired"]);
  if (updateErr) return { error: updateErr.message };

  await admin.from("quote_items").delete().eq("quote_id", args.quoteId);
  const itemRows = args.items.map((it, idx) => ({
    quote_id: args.quoteId,
    description: it.description.trim(),
    type: it.type,
    quantity: it.quantity,
    unit_price: it.unit_price,
    no_vat: !!it.no_vat,
    product_id: it.product_id ?? null,
    labour_source: it.type === "labour" ? labourSource(it.labour_source) : null,
    sort_order: idx,
  }));
  const { error: itemsErr } = await admin.from("quote_items").insert(itemRows);
  if (itemsErr) return { error: `Failed to save revised items: ${itemsErr.message}` };

  const url = tenantQuoteUrl(ctx.organization.slug, slug, token);
  const result = await dispatchStandaloneNotification({
    organizationId: ctx.organization.id,
    locationId: ctx.location.id,
    customer,
    vehicleReg,
    title: args.title !== undefined ? args.title.trim() || null : q.title,
    total,
    garageName: (org as { name?: string } | null)?.name ?? ctx.organization.name,
    locationName: ctx.location.name,
    address: locationAddress,
    url,
    channels: args.channels,
    revision: { number: newRevision, note },
  });

  await admin.from("quotes").update({ sent_channels: result.channels }).eq("id", args.quoteId);

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "quote.revise",
    entityType: q.quote_type === "job" ? "job_quote" : "standalone_quote",
    entityId: args.quoteId,
    metadata: { revision_number: newRevision, channels: result.channels, total },
  });

  revalidatePath("/staff/quotes");
  revalidatePath(`/staff/quotes/${args.quoteId}`);
  return { success: true, channels: result.channels, customerUrl: url };
}

// ---------------------------------------------------------------------------
// sendManualReminder — staff-triggered nudge on a pending quote (Phase 6,
// #246). Rebuilds the ORIGINAL customer link from the encrypted token (no
// re-mint — the link in the first email keeps working) and re-notifies on the
// channels staff picked. Bumps reminder_count / last_reminder_at, which the
// automated schedule also respects.
// ---------------------------------------------------------------------------
export type SendReminderResult = { error: string } | { success: true; channels: string[] };

export async function sendManualReminder(args: {
  quoteId: string;
  channels: QuoteNotifyChannel[];
}): Promise<SendReminderResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "quotes_send")) return { error: "Permission denied." };
  if (!args.channels?.length) return { error: "Choose how to tell the customer." };
  const admin = createAdminClient();

  type PersonRef = { full_name: string | null; email: string | null; phone: string | null } | null;
  const { data } = await admin
    .from("quotes")
    .select(
      "id, quote_type, location_id, status, total, title, slug, expires_at, reminder_count, link_token_encrypted, customer:customers(full_name, email, phone), vehicle:vehicles(registration), job:jobs(customer:customers(full_name, email, phone), vehicle:vehicles(registration))",
    )
    .eq("id", args.quoteId)
    .maybeSingle();
  const q = data as unknown as {
    id: string;
    quote_type: "job" | "standalone";
    location_id: string;
    status: string;
    total: number;
    title: string | null;
    slug: string | null;
    expires_at: string | null;
    reminder_count: number;
    link_token_encrypted: string | null;
    customer: PersonRef;
    vehicle: { registration: string | null } | null;
    job: { customer: PersonRef; vehicle: { registration: string | null } | null } | null;
  } | null;
  if (!q || q.location_id !== ctx.location.id) return { error: "Quote not found." };
  if (q.status !== "pending") return { error: "Only pending quotes can be reminded." };
  if (!q.slug || !q.link_token_encrypted) {
    return { error: "This quote is too old for a reminder. Use Revise and send again." };
  }

  const customer = q.quote_type === "job" ? q.job?.customer ?? null : q.customer;
  const vehicleReg = (q.quote_type === "job" ? q.job?.vehicle : q.vehicle)?.registration ?? null;
  if (!customer?.email && !customer?.phone) {
    return { error: "This customer has no email or phone. Add one on their record first." };
  }

  const [{ data: org }, { data: locRow }] = await Promise.all([
    admin.from("organizations").select("name").eq("id", ctx.organization.id).maybeSingle(),
    admin.from("locations").select("address").eq("id", ctx.location.id).maybeSingle(),
  ]);

  let rawToken: string;
  try {
    rawToken = decrypt(q.link_token_encrypted);
  } catch {
    return { error: "The customer's link can't be read any more. Use Revise and send again." };
  }

  const url = tenantQuoteUrl(ctx.organization.slug, q.slug, rawToken);
  const result = await dispatchQuoteReminder({
    customer,
    vehicleReg,
    title: q.title,
    total: q.total,
    garageName: (org as { name?: string } | null)?.name ?? ctx.organization.name,
    locationName: ctx.location.name,
    address: (locRow as { address: string | null } | null)?.address ?? null,
    organizationId: ctx.organization.id,
    locationId: ctx.location.id,
    expiresAt: q.expires_at,
    url,
    channels: args.channels,
  });
  if (result.channels.length === 0) return { error: "It couldn't be sent. Check the customer's email and phone, then try again." };

  await admin
    .from("quotes")
    .update({ last_reminder_at: new Date().toISOString(), reminder_count: (q.reminder_count ?? 0) + 1 })
    .eq("id", args.quoteId);

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "quote.reminder_sent",
    entityType: q.quote_type === "job" ? "job_quote" : "standalone_quote",
    entityId: args.quoteId,
    metadata: { type: "manual", channels: result.channels, total: q.total },
  });

  revalidatePath("/staff/quotes");
  revalidatePath(`/staff/quotes/${args.quoteId}`);
  return { success: true, channels: result.channels };
}

// ---------------------------------------------------------------------------
// convertQuoteToBooking — one-click convert an APPROVED standalone quote into
// a scheduled booking (Phase 7, #255). Delegates the insert to the staff
// createBooking action (hours warning, bay checks, optional confirmation
// email all come for free) with from_quote_id set, then stamps
// converted_booking_id on the quote. The job is created later by the normal
// startBooking flow, which seeds job items from the quote — approved items
// only when the customer partially approved.
// ---------------------------------------------------------------------------
export type ConvertQuoteResult =
  | { error: string }
  | { timeWarning: string }
  // Account credit control (#504) — surfaced like out-of-hours: the dialog
  // shows it and re-submits confirmed.
  | { creditWarning: string }
  | { success: true; bookingId: string };

export async function convertQuoteToBooking(args: {
  quoteId: string;
  scheduledAt: string;
  durationMinutes?: number;
  sendConfirmation?: boolean;
  confirmTime?: boolean;
  confirmCredit?: boolean;
}): Promise<ConvertQuoteResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "bookings")) return { error: "Permission denied." };
  if (!args.scheduledAt?.trim()) return { error: "Pick a date and time for the booking." };
  const admin = createAdminClient();

  const { data } = await admin
    .from("quotes")
    .select("id, quote_type, location_id, status, title, total, customer_id, vehicle_id, converted_booking_id")
    .eq("id", args.quoteId)
    .maybeSingle();
  const q = data as {
    id: string;
    quote_type: "job" | "standalone";
    location_id: string;
    status: string;
    title: string | null;
    total: number;
    customer_id: string | null;
    vehicle_id: string | null;
    converted_booking_id: string | null;
  } | null;
  if (!q || q.location_id !== ctx.location.id) return { error: "Quote not found." };
  if (q.quote_type !== "standalone") return { error: "This quote already belongs to a job." };
  if (q.status !== "approved") return { error: "Only approved quotes can be booked." };
  if (q.converted_booking_id) return { error: "This quote is already booked." };
  if (!q.customer_id) return { error: "Quote has no customer to book for." };

  const fd = new FormData();
  fd.set("customerId", q.customer_id);
  if (q.vehicle_id) fd.set("vehicleId", q.vehicle_id);
  fd.set("scheduledAt", args.scheduledAt);
  fd.set("durationMinutes", String(args.durationMinutes ?? 60));
  fd.set("type", "repair");
  fd.set("notes", `Converted from quote: ${q.title ?? q.id}`);
  fd.set("fromQuoteId", q.id);
  if (args.sendConfirmation) fd.set("sendConfirmation", "on");
  if (args.confirmTime) fd.set("confirmTime", "1");
  if (args.confirmCredit) fd.set("confirmCredit", "1");

  const result = await createBooking(fd);
  if (!("success" in result)) return result;

  const { error: stampErr } = await admin
    .from("quotes")
    .update({ converted_booking_id: result.bookingId })
    .eq("id", q.id)
    .is("converted_booking_id", null);
  if (stampErr) console.error("[convertQuoteToBooking] stamp failed", stampErr.message);

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "quote.converted_to_booking",
    entityType: "standalone_quote",
    entityId: q.id,
    metadata: { booking_id: result.bookingId, scheduled_at: args.scheduledAt, total: q.total },
  });

  revalidatePath("/staff/quotes");
  revalidatePath(`/staff/quotes/${q.id}`);
  revalidatePath("/staff/bookings");
  return { success: true, bookingId: result.bookingId };
}

// ---------------------------------------------------------------------------
// updateQuoteDraft — edit title/description/items on a draft of either type.
// Refuses when status !== 'draft'.
// ---------------------------------------------------------------------------
export type UpdateDraftResult = { error: string } | { success: true };

export async function updateQuoteDraft(args: {
  quoteId: string;
  title?: string;
  description?: string;
  customerMessage?: string;
  items?: StandaloneQuoteItemInput[];
}): Promise<UpdateDraftResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "quotes_draft")) return { error: "Permission denied." };
  const admin = createAdminClient();

  const { data } = await admin
    .from("quotes")
    .select("id, quote_type, job_id, location_id, status")
    .eq("id", args.quoteId)
    .maybeSingle();
  type Row = { id: string; quote_type: "job" | "standalone"; job_id: string | null; location_id: string; status: string };
  const q = data as Row | null;
  if (!q || q.location_id !== ctx.location.id) return { error: "Quote not found." };
  if (q.status !== "draft") return { error: "Only draft quotes can be edited." };

  const updates: Record<string, unknown> = {};
  let oldItems: { id: string; inspection_item_id: string | null }[] = [];
  let newItemIds: string[] = [];
  if (args.title !== undefined) updates.title = args.title?.trim() || null;
  if (args.description !== undefined) updates.description = args.description?.trim() || null;
  if (args.customerMessage !== undefined) updates.customer_message = args.customerMessage?.trim() || null;

  if (args.items) {
    if (!args.items.length) return { error: "Add at least one line item." };
    for (const it of args.items) {
      if (!it.description?.trim()) return { error: "Every item needs a description." };
      if (!["part", "labour", "other"].includes(it.type)) return { error: "Invalid item type." };
      if (!Number.isFinite(it.quantity) || it.quantity <= 0) return { error: "Quantity must be greater than 0." };
      if (!Number.isFinite(it.unit_price) || it.unit_price < 0) return { error: "Unit price must be 0 or greater." };
    }
    const refErr = await checkQuoteLineRefs(admin, args.items, { locationId: ctx.location.id, jobId: q.job_id });
    if (refErr) return { error: refErr };
    const vatRate = await invoicedVatRate(admin, ctx.organization.id, "standard");
    const { subtotal, vat, total } = computeTotals(args.items, vatRate);
    updates.subtotal = subtotal;
    updates.vat_rate = vatRate;
    updates.vat_amount = vat;
    updates.total = total;

    const itemRows = args.items.map((it, idx) => ({
      quote_id: args.quoteId,
      description: it.description.trim(),
      type: it.type,
      quantity: it.quantity,
      unit_price: it.unit_price,
      no_vat: !!it.no_vat,
      product_id: it.product_id ?? null,
      labour_source: it.type === "labour" ? labourSource(it.labour_source) : null,
      inspection_item_id: it.inspection_item_id ?? null,
      sort_order: idx,
    }));
    const { data: old, error: oldErr } = await admin
      .from("quote_items")
      .select("id, inspection_item_id")
      .eq("quote_id", args.quoteId);
    if (oldErr) return { error: "The quote couldn't be saved. Try again." };
    oldItems = (old ?? []) as typeof oldItems;
    // The new lines go in before the old ones come out, so a failure never empties the quote.
    const { data: added, error: itemsErr } = await admin.from("quote_items").insert(itemRows).select("id");
    if (itemsErr) return { error: `Failed to save items: ${itemsErr.message}` };
    newItemIds = ((added ?? []) as { id: string }[]).map((r) => r.id);
  }

  if (Object.keys(updates).length > 0) {
    const { data: saved, error } = await admin
      .from("quotes")
      .update(updates)
      .eq("id", args.quoteId)
      .eq("status", "draft")
      .select("id");
    if (error || !saved?.length) {
      if (newItemIds.length) await admin.from("quote_items").delete().in("id", newItemIds);
      return { error: error?.message ?? "This quote was sent or cancelled while you were editing it." };
    }
  }

  if (oldItems.length) {
    const { error } = await admin.from("quote_items").delete().in("id", oldItems.map((r) => r.id));
    if (error) return { error: "The old lines couldn't be removed, so the quote shows both. Open it and save again." };
    // A finding taken off the draft can be quoted again.
    const kept = new Set(args.items?.map((it) => it.inspection_item_id));
    const released = oldItems.flatMap((r) => (r.inspection_item_id && !kept.has(r.inspection_item_id) ? [r.inspection_item_id] : []));
    if (released.length) {
      await admin.from("inspection_items").update({ outcome: "none" }).in("id", released).eq("outcome", "quoted");
    }
  }

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "quote.edit",
    entityType: q.quote_type === "job" ? "job_quote" : "standalone_quote",
    entityId: args.quoteId,
    metadata: { total: updates.total, items: args.items?.length },
  });

  revalidatePath("/staff/quotes");
  if (q.job_id) revalidatePath(`/staff/jobs/${q.job_id}`);
  revalidatePath(`/staff/quotes/${args.quoteId}`);
  return { success: true };
}

// ---------------------------------------------------------------------------
// cancelStandaloneQuote — pending/draft → cancelled. Cleans up storage object.
// ---------------------------------------------------------------------------
export type CancelStandaloneResult = { error: string } | { success: true };

export async function cancelStandaloneQuote(quoteId: string): Promise<CancelStandaloneResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "quotes_send")) return { error: "Permission denied." };
  const admin = createAdminClient();

  type Row = { id: string; location_id: string; status: string; video_path: string | null };
  const { data } = await admin
    .from("quotes")
    .select("id, location_id, status, video_path")
    .eq("id", quoteId)
    .maybeSingle();
  const q = data as Row | null;
  if (!q || q.location_id !== ctx.location.id) return { error: "Quote not found." };
  if (q.status !== "pending" && q.status !== "draft") return { error: "Quote can no longer be cancelled." };

  const { error } = await admin
    .from("quotes")
    .update({ status: "cancelled", responded_at: new Date().toISOString() })
    .eq("id", quoteId)
    .in("status", ["pending", "draft"]);
  if (error) return { error: error.message };

  if (q.video_path) await removeVideoObject(q.video_path);

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "quote.cancel",
    entityType: "standalone_quote",
    entityId: quoteId,
    metadata: {},
  });

  revalidatePath("/staff/quotes");
  revalidatePath(`/staff/quotes/${quoteId}`);
  return { success: true };
}
