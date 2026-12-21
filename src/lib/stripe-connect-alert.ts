import "server-only";
import * as Sentry from "@sentry/nextjs";
import { deliverAlert } from "@/lib/platform/alerts";
import { cacheGet, cacheSet } from "@/lib/redis";

const REPEAT_AFTER_SEC = 60 * 60;

/**
 * Tell ops that a garage couldn't connect Stripe. The callers catch the error
 * to show the garage a message, so without this nobody else hears about it.
 * At most one alert per garage and step an hour (a retrying owner would
 * otherwise send one per click). Never throws.
 */
export async function reportStripeConnectFailure(opts: {
  step: "account create" | "onboarding link";
  organizationSlug: string;
  error: unknown;
}): Promise<void> {
  try {
    Sentry.captureException(opts.error, { tags: { area: "stripe-connect", step: opts.step } });

    const key = `alert:stripe-connect:${opts.organizationSlug}:${opts.step}`;
    if (await cacheGet(key)) return;
    await cacheSet(key, 1, REPEAT_AFTER_SEC);

    const message = opts.error instanceof Error ? opts.error.message : String(opts.error);
    await deliverAlert({
      subject: `[Stripe] ${opts.organizationSlug} can't connect Stripe`,
      text: `🚨 Connect Stripe failed for ${opts.organizationSlug} at the ${opts.step} step.\n\n${message}\n\nIf Stripe changed its rules, every new garage is affected.`,
      channels: ["slack", "email"],
    });
  } catch (err) {
    console.error("[stripe-connect] failure alert not sent", err);
  }
}
