"use server";

import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { mintEmailLinkToken, sendCustomerConfirmationEmail } from "@/lib/email-confirmation";
import { handoffUrl } from "@/lib/staff-tenant-handoff";
import { emailSchema, nameSchema, phoneSchema, passwordSchema, parseOrError } from "@/lib/validation";
import { enforceRateLimit, tooManyAttemptsError } from "@/lib/rate-limit";
import { z } from "zod";

const registerSchema = z.object({
  fullName: nameSchema,
  email: emailSchema,
  phone: phoneSchema,
  password: passwordSchema,
});

// The customer can't sign in until they confirm their email, so success means
// "check your inbox".
export type RegisterResult = { error: string } | { success: true; checkEmail: true; email: string };

export async function registerCustomer(
  formData: FormData,
): Promise<RegisterResult> {
  const parsed = parseOrError(registerSchema, {
    fullName: formData.get("fullName"),
    email: formData.get("email"),
    phone: formData.get("phone") ?? undefined,
    password: formData.get("password"),
  });
  if ("error" in parsed) return parsed;
  const { fullName, email, phone, password } = parsed.data;

  const headersList = await headers();
  const slug = headersList.get("x-tenant-slug");
  if (!slug) return { error: "Could not identify your garage. Please use your garage's URL." };

  const limited = await enforceRateLimit("register");
  if (!limited.ok) return tooManyAttemptsError(limited.retryAfter);

  const admin = createAdminClient();

  // The subdomain resolves to the organisation; a customer registers once per
  // org. Pick the home/preferred branch (a later picker can pass locationId).
  const { data: org } = (await admin
    .from("organizations")
    .select("id, slug, name, primary_color, logo_url, locations:locations!organization_id(id, name, address)")
    .eq("slug", slug)
    .maybeSingle()) as {
    data: {
      id: string;
      slug: string;
      name: string;
      primary_color: string | null;
      logo_url: string | null;
      locations: { id: string; name: string; address: string | null }[] | null;
    } | null;
  };
  if (!org || !org.locations || org.locations.length === 0) return { error: "Garage not found." };

  const requestedLocationId = (formData.get("locationId") as string | null) ?? null;
  const homeLocation =
    org.locations.find((l) => l.id === requestedLocationId) ?? org.locations[0];

  // Staff may already have this person on the books, with no login yet.
  const { data: existingCustomer } = await admin
    .from("customers")
    .select("id, user_id")
    .eq("email", email)
    .eq("organization_id", org.id)
    .maybeSingle();
  if (existingCustomer?.user_id) {
    return { error: "An account already exists for this email. Please sign in instead." };
  }

  // Created UNCONFIRMED. The customer portal and print routes find a customer
  // by matching the session email inside the org, so an account made with
  // someone else's address would open their invoices, vehicles and quotes at
  // any garage where staff created them a record (AI Scan alert #15). Supabase
  // refuses a password sign-in until the emailed link is clicked.
  const { data: userRes, error: userErr } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: false,
    user_metadata: { full_name: fullName },
  });
  // The same login works at every garage.
  if (userErr?.code === "email_exists") {
    return { error: "You already have a login for this email. Please sign in instead." };
  }
  if (userErr || !userRes?.user) {
    return { error: userErr?.message ?? "Failed to create account." };
  }
  const userId = userRes.user.id;

  // Create the customer record linked to this org (one per org), with the
  // chosen home branch as preferred_location_id. A record staff made is left
  // as it is, unlinked: nobody has proved yet that the address is theirs. The
  // portal links it by email at the first sign-in, which needs the emailed link.
  const { error: customerErr } = existingCustomer
    ? { error: null }
    : await admin.from("customers").insert({
    organization_id: org.id,
    preferred_location_id: homeLocation.id,
    user_id: userId,
    full_name: fullName,
    email,
    phone: phone ?? null,
  });

  if (customerErr) {
    await admin.auth.admin.deleteUser(userId);
    if (customerErr.code === "23505") {
      return { error: "An account already exists for this email." };
    }
    return { error: customerErr.message };
  }

  // Confirmation link, redeemed at /auth/handoff on this garage's subdomain:
  // confirms the email and signs them in. If minting fails, undo so they can
  // simply register again.
  const token = await mintEmailLinkToken(email);
  if (!token || token.userId !== userId) {
    await admin.from("customers").delete().eq("user_id", userId).eq("organization_id", org.id);
    await admin.auth.admin.deleteUser(userId);
    return { error: "Couldn't start email confirmation. Please try again." };
  }

  // Best-effort: if delivery fails, "Email link" on the sign-in page sends a
  // fresh link that confirms the account the same way.
  await sendCustomerConfirmationEmail({
    to: email,
    fullName,
    organizationId: org.id,
    locationId: homeLocation.id,
    garage: { orgName: org.name, locationName: homeLocation.name, address: homeLocation.address },
    primaryColor: org.primary_color,
    logoUrl: org.logo_url,
    confirmUrl: handoffUrl(org.slug, token.tokenHash, "/dashboard", token.type, { confirm: true }),
  });

  return { success: true, checkEmail: true, email };
}
