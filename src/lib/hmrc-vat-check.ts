import "server-only";

// HMRC "Check a UK VAT number" API (v2.0): confirms a VAT registration number
// is live and returns the business it's registered to.
//   Auth: application-restricted. An OAuth client_credentials token from
//   {base}/oauth/token, cached until shortly before it expires.
//   Lookup: GET {base}/organisations/vat/check-vat-number/lookup/{vrn}
//           Accept: application/vnd.hmrc.2.0+json. 404 = no such registration.
// Without HMRC_CLIENT_ID / HMRC_CLIENT_SECRET the check reports "unavailable"
// and the number goes on the card unchecked. HMRC_API_BASE switches to the
// sandbox (https://test-api.service.hmrc.gov.uk).

const DEFAULT_BASE = "https://api.service.hmrc.gov.uk";
const TIMEOUT_MS = 6_000;

export type VatCheckResult =
  | { status: "registered"; vrn: string; name: string; postcode: string | null; address: string }
  | { status: "not_found"; vrn: string }
  | { status: "unavailable"; vrn: string; reason: string };

let cachedToken: { token: string; expiresAt: number; base: string } | null = null;

export function hmrcVatCheckConfigured(): boolean {
  return !!(process.env.HMRC_CLIENT_ID?.trim() && process.env.HMRC_CLIENT_SECRET?.trim());
}

function base(): string {
  return (process.env.HMRC_API_BASE?.trim() || DEFAULT_BASE).replace(/\/$/, "");
}

/** The 9-digit registration number (12 for VAT groups' branches) without the GB prefix. */
export function vrnFromVatNumber(vatNumber: string): string | null {
  const s = vatNumber.toUpperCase().replace(/\s/g, "").replace(/^GB/, "");
  return /^\d{9}(\d{3})?$/.test(s) ? s : null;
}

async function accessToken(): Promise<string | { error: string }> {
  const b = base();
  if (cachedToken && cachedToken.base === b && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.token;
  const id = process.env.HMRC_CLIENT_ID?.trim();
  const secret = process.env.HMRC_CLIENT_SECRET?.trim();
  if (!id || !secret) return { error: "HMRC VAT checks aren't set up (no client credentials)." };
  try {
    const res = await fetch(`${b}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: id, client_secret: secret }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    const body = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
    if (!res.ok || !body?.access_token) {
      console.error("[hmrc-vat-check] token request failed", res.status);
      return { error: "HMRC wouldn't issue an access token." };
    }
    cachedToken = { token: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 14_400) * 1000, base: b };
    return body.access_token;
  } catch (e) {
    console.error("[hmrc-vat-check] token request failed", e);
    return { error: "HMRC didn't respond." };
  }
}

type RawAddress = { line1?: string; line2?: string; line3?: string; line4?: string; line5?: string; postcode?: string };

export async function checkVatNumber(vatNumber: string): Promise<VatCheckResult> {
  const vrn = vrnFromVatNumber(vatNumber);
  if (!vrn) return { status: "not_found", vrn: vatNumber };
  const token = await accessToken();
  if (typeof token !== "string") return { status: "unavailable", vrn, reason: token.error };
  try {
    const res = await fetch(`${base()}/organisations/vat/check-vat-number/lookup/${vrn}`, {
      headers: { Accept: "application/vnd.hmrc.2.0+json", Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    if (res.status === 404) return { status: "not_found", vrn };
    if (res.status === 401) cachedToken = null;
    if (!res.ok) return { status: "unavailable", vrn, reason: `HMRC returned an error (${res.status}).` };
    const body = (await res.json().catch(() => null)) as { target?: { name?: string; address?: RawAddress } } | null;
    const t = body?.target;
    if (!t?.name) return { status: "unavailable", vrn, reason: "HMRC's reply had no business name." };
    const a = t.address ?? {};
    const address = [a.line1, a.line2, a.line3, a.line4, a.line5, a.postcode].map((s) => (s ?? "").trim()).filter(Boolean).join(", ");
    return { status: "registered", vrn, name: t.name.trim(), postcode: a.postcode?.trim() || null, address };
  } catch (e) {
    console.error("[hmrc-vat-check] lookup failed", e);
    return { status: "unavailable", vrn, reason: "HMRC didn't respond." };
  }
}

/** Test hook: forget the cached token. */
export function resetHmrcTokenCache(): void {
  cachedToken = null;
}
