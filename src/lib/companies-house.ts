import "server-only";
import type { BusinessStructure } from "@/lib/settings-validation";

// Companies House public data API: company search and profile, used by the
// setup copilot to fill in a limited company's legal details.
//   Auth: HTTP Basic with the REST API key as the username, blank password.
//   Limit: 600 requests per 5 minutes per key (429 beyond that).
// Without COMPANIES_HOUSE_API_KEY the lookups report "unavailable" and the
// copilot carries on without them.

// COMPANIES_HOUSE_API_BASE points at the sandbox or a local stub in tests.
const BASE_DEFAULT = "https://api.company-information.service.gov.uk";
const base = () => (process.env.COMPANIES_HOUSE_API_BASE?.trim() || BASE_DEFAULT).replace(/\/$/, "");
const TIMEOUT_MS = 6_000;

export type CompanyMatch = {
  number: string;
  name: string;
  status: string;
  address: string;
};

export type CompanyProfile = {
  number: string;
  legalName: string;
  status: string;
  registeredOffice: string;
  /** Companies House company type, e.g. "ltd", "llp". */
  type: string;
  businessStructure: BusinessStructure | null;
};

export type LookupResult<T> = { status: "ok"; value: T } | { status: "not_found" } | { status: "unavailable"; reason: string };

export function companiesHouseConfigured(): boolean {
  return !!process.env.COMPANIES_HOUSE_API_KEY?.trim();
}

/** Company numbers are 8 characters: digits, or a 2-letter prefix (SC, NI, OC…) and 6 digits. */
export function normaliseCompanyNumber(raw: string): string | null {
  const s = raw.toUpperCase().replace(/\s/g, "");
  if (/^\d{1,8}$/.test(s)) return s.padStart(8, "0");
  if (/^[A-Z]{2}\d{6}$/.test(s)) return s;
  return null;
}

/** Map a Companies House company type to our business structure. */
export function structureForCompanyType(type: string): BusinessStructure | null {
  if (type === "ltd" || type === "plc" || type.startsWith("private-limited") || type === "private-unlimited") return "limited_company";
  if (type === "llp" || type === "limited-partnership") return "partnership";
  return null;
}

type RawAddress = {
  premises?: string;
  address_line_1?: string;
  address_line_2?: string;
  locality?: string;
  region?: string;
  postal_code?: string;
};

export function formatCompanyAddress(a: RawAddress | null | undefined): string {
  if (!a) return "";
  const first = [a.premises, a.address_line_1].filter(Boolean).join(" ");
  return [first, a.address_line_2, a.locality, a.region, a.postal_code]
    .map((s) => (s ?? "").trim())
    .filter(Boolean)
    .join(", ");
}

async function get(path: string): Promise<{ status: number; body: unknown } | { error: string }> {
  const key = process.env.COMPANIES_HOUSE_API_KEY?.trim();
  if (!key) {
    console.warn("[companies-house] COMPANIES_HOUSE_API_KEY not set");
    return { error: "Companies House lookups aren't set up (no API key)." };
  }
  try {
    const res = await fetch(base() + path, {
      headers: { Authorization: `Basic ${Buffer.from(`${key}:`).toString("base64")}`, Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    const body = res.status === 204 ? null : await res.json().catch(() => null);
    return { status: res.status, body };
  } catch (e) {
    console.error("[companies-house] request failed", e);
    return { error: "Companies House didn't respond." };
  }
}

function failed(status: number): LookupResult<never> {
  // Logged so a lookup that fails in production can be diagnosed from the
  // runtime logs (401 = key rejected, 429 = rate limited). Never logs the key.
  if (status !== 404) console.warn("[companies-house] lookup failed", { status });
  if (status === 404) return { status: "not_found" };
  if (status === 429) return { status: "unavailable", reason: "Companies House is busy. Try again in a few minutes." };
  return { status: "unavailable", reason: `Companies House returned an error (${status}).` };
}

export async function searchCompanies(query: string, limit = 5): Promise<LookupResult<CompanyMatch[]>> {
  const q = query.trim().slice(0, 160);
  if (!q) return { status: "not_found" };
  const res = await get(`/search/companies?q=${encodeURIComponent(q)}&items_per_page=${Math.min(Math.max(limit, 1), 10)}`);
  if ("error" in res) return { status: "unavailable", reason: res.error };
  if (res.status !== 200) return failed(res.status);
  const items = ((res.body as { items?: unknown[] } | null)?.items ?? []) as {
    company_number?: string;
    title?: string;
    company_status?: string;
    address_snippet?: string;
  }[];
  const matches = items
    .filter((i) => i.company_number && i.title)
    .map((i) => ({
      number: i.company_number!,
      name: i.title!,
      status: i.company_status ?? "unknown",
      address: i.address_snippet ?? "",
    }));
  return matches.length ? { status: "ok", value: matches } : { status: "not_found" };
}

export async function getCompany(rawNumber: string): Promise<LookupResult<CompanyProfile>> {
  const number = normaliseCompanyNumber(rawNumber);
  if (!number) return { status: "not_found" };
  const res = await get(`/company/${number}`);
  if ("error" in res) return { status: "unavailable", reason: res.error };
  if (res.status !== 200) return failed(res.status);
  const b = (res.body ?? {}) as {
    company_number?: string;
    company_name?: string;
    company_status?: string;
    type?: string;
    registered_office_address?: RawAddress;
  };
  if (!b.company_name) return { status: "not_found" };
  const type = b.type ?? "";
  return {
    status: "ok",
    value: {
      number: b.company_number ?? number,
      legalName: b.company_name,
      status: b.company_status ?? "unknown",
      registeredOffice: formatCompanyAddress(b.registered_office_address),
      type,
      businessStructure: structureForCompanyType(type),
    },
  };
}
