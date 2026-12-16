import "server-only";
import { promises as dns } from "node:dns";

// Garage sign-up checks the owner's email address BEFORE creating anything, so
// an address that can never receive the confirm-your-email link fails with a
// clear message instead of leaving behind an org, a branch and a taken
// subdomain nobody can sign in to.
//
// Two layers: the pure shape check below (catches typos like
// "+name@gmail.com"), then a DNS check that the domain can receive mail at
// all. Neither proves the mailbox exists; that is the Resend bounce webhook's
// job (lib/signup-cleanup.ts).

const GMAIL_DOMAINS = new Set(["gmail.com", "googlemail.com"]);

/**
 * A user-facing reason the address can't be right, or null. Pure. Expects the
 * address already lowercased and passed through z.email().
 */
export function emailAddressProblem(email: string): string | null {
  const at = email.lastIndexOf("@");
  if (at <= 0) return "That email address doesn't look right.";
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);

  if (local.startsWith("+")) {
    return "That email address can't start with “+”. Put your name first, for example name+garage@example.com.";
  }
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) {
    return "That email address has a misplaced dot. Check it and try again.";
  }

  if (GMAIL_DOMAINS.has(domain)) {
    // Gmail usernames are letters, digits and dots, starting with a letter or
    // digit; anything after a "+" is a tag Gmail ignores.
    const user = local.split("+")[0];
    if (!/^[a-z0-9][a-z0-9.]*$/.test(user)) {
      return "That isn't a valid Gmail address. Gmail addresses use letters, numbers and dots, with any +tag after your name (name+garage@gmail.com).";
    }
  }
  return null;
}

// Reserved for documentation and local development: never resolvable, never
// worth a DNS round trip (RFC 2606 / 6761, plus the repo's localtest.me).
const DEV_DOMAIN = /(^|\.)(example|test|localhost|local)$|(^|\.)localtest\.me$/;

type Resolver = {
  resolveMx: (domain: string) => Promise<unknown[]>;
  resolve4: (domain: string) => Promise<unknown[]>;
};

const NO_DOMAIN = new Set(["ENOTFOUND", "ENODATA", "NXDOMAIN"]);

function code(err: unknown): string {
  return (err as { code?: string } | null)?.code ?? "";
}

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | "timeout"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const t = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), ms);
  });
  try {
    return await Promise.race([p, t]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Can the address's domain receive mail? Returns a user-facing reason when DNS
 * says definitely not (no such domain, or no MX and no A record), else null.
 * Fails open: a DNS timeout or server error never blocks a sign-up.
 */
export async function emailDomainProblem(
  email: string,
  resolver: Resolver = dns,
  timeoutMs = 3000,
): Promise<string | null> {
  const domain = email.slice(email.lastIndexOf("@") + 1);
  if (!domain || DEV_DOMAIN.test(domain)) return null;

  const undeliverable = `We can't find a mail server for “${domain}”. Check the email address and try again.`;

  try {
    const mx = await withTimeout(resolver.resolveMx(domain), timeoutMs);
    if (mx === "timeout") return null;
    if (mx.length > 0) return null;
  } catch (err) {
    if (!NO_DOMAIN.has(code(err))) return null;
    if (code(err) === "ENOTFOUND" || code(err) === "NXDOMAIN") return undeliverable;
  }

  // No MX records: mail falls back to the domain's A record (RFC 5321 §5.1).
  try {
    const a = await withTimeout(resolver.resolve4(domain), timeoutMs);
    if (a === "timeout") return null;
    return a.length > 0 ? null : undeliverable;
  } catch (err) {
    return NO_DOMAIN.has(code(err)) ? undeliverable : null;
  }
}
