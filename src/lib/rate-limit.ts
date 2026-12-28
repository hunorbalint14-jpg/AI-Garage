import { Ratelimit } from "@upstash/ratelimit";
import { headers } from "next/headers";
import { redis } from "@/lib/redis";

// Sliding-window rate limiting for auth surfaces, backed by Upstash Redis.
//
// Design choices:
//  - DISABLED when UPSTASH_REDIS_REST_URL/TOKEN are unset (local dev, and any
//    environment not yet provisioned). The limiter then allows every request so
//    nothing breaks before Upstash is wired up.
//  - FAIL-OPEN: if Upstash is configured but unreachable, we log and allow. An
//    auth outage must not lock every user out; Supabase GoTrue keeps its own
//    backstop limits. (Flip a specific bucket to fail-closed only if its abuse
//    risk outweighs the availability hit.)
//  - Buckets count ATTEMPTS, not failures — a brute-force run burns the budget
//    regardless of whether each guess succeeds, and a normal login costs 1.

// The shared Redis client (src/lib/redis.ts) is null unless Upstash is
// configured. A deployed environment with no Upstash config means auth is silently
// unthrottled — make that loud. One line per cold start (module load), not
// per request. Local dev (no VERCEL_ENV) stays quiet: the no-op is intentional.
if (!redis && (process.env.VERCEL_ENV || process.env.NODE_ENV === "production")) {
  console.warn(
    "[rate-limit] DISABLED — UPSTASH_REDIS_REST_URL/TOKEN (or UPSTASH_KV_REST_API_*) unset. Auth endpoints are NOT throttled.",
  );
}

type Window = Parameters<typeof Ratelimit.slidingWindow>[1];

function makeLimiter(prefix: string, tokens: number, window: Window): Ratelimit | null {
  if (!redis) return null;
  return new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(tokens, window),
    prefix: `rl:${prefix}`,
    analytics: false,
  });
}

// Tunables. Login is per IP+email so one attacker can't lock out a victim by
// hammering their email from elsewhere, yet a single IP is still throttled.
const LIMITERS = {
  // Password sign-in / passkey: 8 attempts per minute per key.
  login: makeLimiter("login", 8, "60 s"),
  // Outbound auth emails (reset link, magic link): 4 per hour per key.
  email: makeLimiter("email", 4, "3600 s"),
  // Token bridge (set-session): looser, per IP.
  token: makeLimiter("token", 20, "60 s"),
  // Anthropic-backed actions (diagnostics, voice→job, labour, message drafts).
  // Per-user burst cap to stop a script/loop running up API cost; generous
  // enough for normal interactive use.
  ai: makeLimiter("ai", 15, "60 s"),
  // Public DVSA registration lookups (booking widget). Per IP — protects the
  // DVSA API quota from scripted enumeration on an unauthenticated surface.
  lookup: makeLimiter("lookup", 10, "60 s"),
  // Call-out fee for a visit to a seller (booking widget). Per IP: each lookup
  // of a distance is a paid Google request.
  visitFee: makeLimiter("visitFee", 20, "3600 s"),
  // Address suggestions (booking forms). Per IP, as above:
  // one address takes 5 to 12 requests.
  address: makeLimiter("address", 120, "3600 s"),
  // Support-ticket creation / replies (per user). Caps runaway scripts while
  // leaving room for a genuinely bad day at the garage.
  ticket: makeLimiter("ticket", 10, "3600 s"),
  ticketReply: makeLimiter("ticketReply", 60, "3600 s"),
  // Support-widget manual-answering Claude endpoint (per user).
  assist: makeLimiter("assist", 20, "3600 s"),
  // Setup copilot chat turns (per user). A full first-run setup is ~20 turns.
  setupCopilot: makeLimiter("setupCopilot", 80, "3600 s"),
  // Public booking widget submissions (per IP). The widget is anonymous and
  // each submission sends an email and SMS and takes a slot (AI Scan #37).
  booking: makeLimiter("booking", 6, "3600 s"),
  // Booking-confirmation SMS per destination number, counted across all IPs
  // (scope "global"), so the widget can't be used to text one number
  // repeatedly at the platform's expense.
  bookingSms: makeLimiter("bookingSms", 3, "86400 s"),
  // Questions about a quote (per quote): each one emails the whole branch.
  quoteQuestion: makeLimiter("quoteQuestion", 5, "3600 s"),
  // Account creation (per IP). Garage sign-up makes an auth user, an org, a
  // branch and a Stripe-ready tenant, and both forms send a confirmation
  // email, so a script mustn't be able to loop them (AI Scan #73).
  signup: makeLimiter("signup", 5, "3600 s"),
  register: makeLimiter("register", 10, "3600 s"),
} as const;

export type RateLimitBucket = keyof typeof LIMITERS;

export type RateLimitResult = { ok: true } | { ok: false; retryAfter: number };

// Best-effort client IP from the proxy chain. Vercel sets x-forwarded-for.
export async function clientIp(): Promise<string> {
  const h = await headers();
  const fwd = h.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]!.trim();
  return h.get("x-real-ip")?.trim() || "unknown";
}

// Enforce a bucket against a caller-supplied discriminator (email, user id, or
// "" to key on IP alone). With scope "global" the key is the discriminator
// alone, shared by every IP (e.g. a destination phone number). Returns ok:true
// when allowed, disabled, or on error.
export async function enforceRateLimit(
  bucket: RateLimitBucket,
  discriminator = "",
  opts: { scope?: "ip" | "global" } = {},
): Promise<RateLimitResult> {
  const limiter = LIMITERS[bucket];
  if (!limiter) return { ok: true }; // disabled — no Upstash configured

  let key: string;
  if (opts.scope === "global") {
    if (!discriminator) throw new Error(`[rate-limit] ${bucket}: a global limit needs a discriminator`);
    key = `global:${discriminator.toLowerCase()}`;
  } else {
    const ip = await clientIp();
    key = discriminator ? `${ip}:${discriminator.toLowerCase()}` : ip;
  }

  try {
    const { success, reset } = await limiter.limit(key);
    if (success) return { ok: true };
    const retryAfter = Math.max(1, Math.ceil((reset - Date.now()) / 1000));
    return { ok: false, retryAfter };
  } catch (err) {
    // Fail open — never block auth on a limiter outage.
    console.error(`[rate-limit] ${bucket} check failed, allowing:`, err);
    return { ok: true };
  }
}

// Generic, non-enumerating message for a blocked request.
export function tooManyAttemptsError(retryAfter: number): { error: string } {
  const mins = Math.ceil(retryAfter / 60);
  const when = retryAfter <= 60 ? "a moment" : `${mins} minute${mins > 1 ? "s" : ""}`;
  return { error: `Too many attempts. Please try again in ${when}.` };
}
