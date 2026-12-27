import { createHash } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { DEMO_TENANT_SLUG } from "../../scripts/demo-constants";
import { latestRelease } from "../../src/lib/release-notes";
import { STAFF_STATE, TENANT_ORIGIN, localEnv } from "./helpers";

// The whole journey for someone buying a car: they book online or staff book it
// by registration, the mechanic marks every item, picks the result, and the
// buyer reads and prints the report. The car becomes theirs only once they say
// they bought it.

test.use({ storageState: STAFF_STATE, actionTimeout: 15_000, screenshot: "only-on-failure" });

const url = localEnv("NEXT_PUBLIC_SUPABASE_URL");
if (!["127.0.0.1", "localhost"].includes(new URL(url).hostname)) {
  throw new Error("pre-purchase.spec refuses to run against non-local Supabase.");
}
const admin = createClient(url, localEnv("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
});

// Has a canned MOT history (DEMO_MOT_FIXTURES); its last reading is 48,210.
// The seeded Golf is stored with a space, so this one is a new car.
const REG = "AB19CDE";
const BUYER = "Bea Buyer";
// Books online, for a car that is on file for the seller.
const ONLINE_BUYER = "Olive Online";
const SELLER = "Sam Seller";
const SELLERS_REG = "SE11ERX";
const SERVICE = "Pre-purchase inspection (test)";

let locationId = "";
let organizationId = "";
let customerId = "";

const must = async <T>(q: PromiseLike<{ data: T; error: { message: string } | null }>) => {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data;
};

async function clean() {
  const buyers = (await must(admin.from("customers").select("id").in("full_name", [BUYER, ONLINE_BUYER, SELLER]))) ?? [];
  const ids = buyers.map((b) => b.id as string);
  if (ids.length > 0) {
    await must(admin.from("jobs").delete().in("customer_id", ids));
    await must(admin.from("bookings").delete().in("customer_id", ids));
    await must(admin.from("quotes").delete().in("customer_id", ids));
  }
  await must(admin.from("vehicles").delete().eq("organization_id", organizationId).in("registration", [REG, SELLERS_REG]));
  if (ids.length > 0) await must(admin.from("customers").delete().in("id", ids));
  await must(admin.from("services").delete().eq("name", SERVICE));
}

test.beforeAll(async () => {
  const branch = await must(admin.from("locations").select("id, organization_id").eq("slug", DEMO_TENANT_SLUG).single());
  locationId = branch!.id;
  organizationId = branch!.organization_id;
  await clean();
  await must(admin.from("feature_flags").upsert({ key: "evhc", enabled: true }));
  // Signup seeds this; the demo garage comes from seed.sql.
  await must(admin.rpc("seed_pre_purchase_template", { p_organization_id: organizationId }));
  const buyer = await must(
    admin
      .from("customers")
      .insert({ organization_id: organizationId, preferred_location_id: locationId, full_name: BUYER, email: "bea@example.test" })
      .select("id")
      .single(),
  );
  customerId = buyer!.id;
  const seller = await must(
    admin
      .from("customers")
      .insert({ organization_id: organizationId, preferred_location_id: locationId, full_name: SELLER, email: "sam@example.test" })
      .select("id")
      .single(),
  );
  await must(admin.from("vehicles").insert({ location_id: locationId, customer_id: seller!.id, registration: SELLERS_REG }));
});

test.afterAll(async () => {
  await clean();
  await must(admin.from("feature_flags").delete().eq("key", "evhc"));
});

test.beforeEach(async ({ context }) => {
  await context.addCookies([{ name: "active_location", value: locationId, url: TENANT_ORIGIN }]);
  // Either popup would cover the buttons this test clicks.
  await context.addInitScript((version) => {
    localStorage.setItem("whats-new-seen", version);
    localStorage.setItem("ai-garage-cookies-acknowledged", "1");
  }, latestRelease().version);
});

const item = (page: Page, label: string) => page.getByRole("listitem").filter({ has: page.getByText(label, { exact: true }) });

test("a buyer's inspection goes from booking to a printed report and a new owner", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const buyer = await (await browser.newContext({ storageState: { cookies: [], origins: [] } })).newPage();

  await page.goto("/staff/services");
  await page.getByRole("button", { name: "+ Add service" }).click();
  await page.locator("input[name=name]").fill(SERVICE);
  await page.locator("input[name=price]").fill("120");
  await page.getByLabel("Inspection for someone buying a car").check();
  await page.getByRole("button", { name: "Add service", exact: true }).click();
  await expect(page.getByText("For car buyers")).toBeVisible();

  // Someone books it for themselves, signed out.
  await buyer.goto(`${TENANT_ORIGIN}/book`);
  await buyer.getByRole("button", { name: "Continue" }).click();
  await buyer.getByRole("button", { name: new RegExp(`^${SERVICE.replace(/[()]/g, "\\$&")}`) }).click();
  // No registration yet, so it sends them back for one.
  await buyer.getByLabel("Registration of the car you want inspected").fill("se11 erx");
  await buyer.getByRole("button", { name: "Continue" }).click();
  await buyer.getByRole("button", { name: /^\d\d:\d\d$/ }).and(buyer.locator(":enabled")).last().click();
  await buyer.locator("input[name=fullName]").fill(ONLINE_BUYER);
  await buyer.locator("input[name=email]").fill("olive@example.test");
  const confirm = buyer.getByRole("button", { name: /^Confirm/ });
  await confirm.click();
  // The browser holds the form until both are ticked.
  await expect(confirm).toBeVisible();
  await buyer.getByLabel(/The seller has agreed/).check();
  await buyer.getByLabel(/14 days after booking/).check();
  await confirm.click();
  await expect(buyer.getByRole("heading", { name: "Booking confirmed!" })).toBeVisible();
  const online = await must(
    admin.from("bookings").select("id, buyer_agreed_at, customers!inner(full_name), vehicles(registration, owner:customers(full_name))").eq("customers.full_name", ONLINE_BUYER).single(),
  );
  expect(online!.buyer_agreed_at).not.toBeNull();
  expect(online!.vehicles).toMatchObject({ registration: SELLERS_REG, owner: { full_name: SELLER } });
  await page.goto(`/staff/bookings/${online!.id}`);
  await expect(page.getByText("on file for another of your customers")).toBeVisible();

  await page.goto(`/staff/bookings/new?customer=${customerId}`);
  await page.locator("#type").selectOption(SERVICE);
  await expect(page.locator("#vehicle-picker")).toHaveCount(0);
  await page.getByLabel("Registration of the car they want to buy").fill("ab19 cde");
  await page.getByLabel("Send confirmation").uncheck();
  const create = page.getByRole("button", { name: /^Create/ });
  await create.click();
  // Out-of-hours is a warning to confirm, depending on the day the test runs.
  await expect(page.getByText(/Submit again to create it anyway/).or(page.getByRole("button", { name: /Start/ }).first())).toBeVisible();
  if (await create.isVisible()) await create.click();
  await page.waitForURL(/\/staff\/bookings\/[0-9a-f-]{36}/);

  const car = await must(
    admin.from("vehicles").select("id, customer_id").eq("organization_id", organizationId).eq("registration", REG).single(),
  );
  expect(car!.customer_id).toBeNull();

  await page.getByRole("button", { name: /Start/ }).first().click();
  await page.waitForURL(/\/staff\/jobs\/[0-9a-f-]{36}/);
  await expect(page.getByRole("heading", { name: "Pre-purchase inspection" })).toBeVisible();
  await page.getByRole("link", { name: "Start check" }).click();
  await page.getByRole("button", { name: "Start inspection" }).click();
  await expect(page.getByRole("button", { name: "Complete inspection" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Everything else OK" })).toHaveCount(0);

  // Lower than the last MOT reading: the report has to say so.
  await page.getByPlaceholder("e.g. 45210").fill("31000");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("31,000 miles").first()).toBeVisible();

  await page.getByRole("button", { name: "Complete inspection" }).click();
  await expect(page.getByText(/57 items still need a mark, or a reason they weren't checked/)).toBeVisible();

  const clutch = item(page, "Clutch");
  await clutch.getByRole("radio", { name: "Can't check" }).click();
  await clutch.getByRole("textbox").fill("Automatic gearbox");
  const pads = item(page, "Front pads and discs");
  await pads.getByRole("radio", { name: "Urgent" }).click();
  await pads.locator("textarea").fill("Front pads down to 2 mm and the discs are lipped. Replace both before driving far.");
  await pads.getByRole("spinbutton").fill("240");
  const tyre = item(page, "Rear left tyre condition and tread");
  await tyre.getByRole("radio", { name: "Advise" }).click();
  await tyre.locator("textarea").fill("3 mm left. Will need replacing within the year.");
  await tyre.locator("textarea").blur();
  // The note saves itself a moment after typing.
  await expect
    .poll(async () => (await must(admin.from("inspection_items").select("note").eq("label", "Rear left tyre condition and tread")))?.some((r) => r.note?.startsWith("3 mm")))
    .toBe(true);

  // The other 54, as the mechanic would mark them.
  const inspection = await must(admin.from("inspections").select("id").eq("vehicle_id", car!.id).single());
  const reasons = await must(
    admin.from("inspection_items").update({ rag: "green" }).eq("inspection_id", inspection!.id).eq("rag", "not_checked").is("not_checked_reason", null).select("id"),
  );
  expect(reasons).toHaveLength(54);
  await page.reload();
  await page.getByRole("button", { name: "Complete inspection" }).click();

  const send = page.getByRole("button", { name: "Send report" });
  await expect(send).toBeDisabled();
  await page.getByRole("radio", { name: /Problems to negotiate on/ }).check();
  await expect(send).toBeEnabled();
  await expect
    .poll(async () => (await must(admin.from("inspections").select("verdict").eq("id", inspection!.id).single()))!.verdict)
    .toBe("negotiate");

  // No email or SMS keys here, so mint the link the send action would.
  const token = "e2e-pre-purchase-token-0123456789";
  await must(
    admin
      .from("inspections")
      .update({ status: "sent", sent_at: new Date().toISOString(), slug: "hc-e2e0000001", token_hash: createHash("sha256").update(token).digest("hex") })
      .eq("id", inspection!.id),
  );
  await buyer.goto(`${TENANT_ORIGIN}/check/hc-e2e0000001?t=${token}`);
  await expect(buyer.getByRole("heading", { name: "Problems to negotiate on" })).toBeVisible();
  await expect(buyer.getByText("About £240 to put right, including VAT, plus 1 problem we haven't priced.")).toBeVisible();
  await expect(buyer.getByText("Automatic gearbox")).toBeVisible();
  await expect(buyer.getByText(/Fell from 48,210 miles .* to 31,000 miles/)).toBeVisible();
  await expect(buyer.getByText(/unpaid finance, has been stolen or has been written off/)).toBeVisible();
  await buyer.emulateMedia({ media: "print" });
  await expect(buyer.getByRole("button", { name: "Print or save as PDF" })).toBeHidden();
  await expect(buyer.getByText("Automatic gearbox")).toBeVisible();

  // Nothing to chase afterwards: no owner, no advised work waiting for a follow-up.
  expect(await must(admin.from("deferred_work").select("id").eq("vehicle_id", car!.id))).toHaveLength(0);

  // Until they buy it.
  await buyer.emulateMedia({ media: "screen" });
  await buyer.getByLabel("Send me a quote for the repairs").check();
  await buyer.getByRole("button", { name: "I bought this car" }).click();
  await expect(buyer.getByText("now has it on file as yours")).toBeVisible();
  expect((await must(admin.from("vehicles").select("customer_id").eq("id", car!.id).single()))!.customer_id).toBe(customerId);

  // The inspection job is finished by now, so the quote stands on its own.
  await must(admin.from("jobs").update({ status: "complete" }).eq("vehicle_id", car!.id));
  await page.reload();
  await expect(page.getByRole("heading", { name: `${BUYER} bought this car` })).toBeVisible();
  await page.getByRole("button", { name: "Quote the red & amber items" }).click();
  await page.getByPlaceholder("0.00").first().fill("200");
  await page.getByRole("button", { name: "Create draft quote" }).click();
  await page.getByRole("link", { name: "Review & send" }).click();
  await expect(page.getByText("Repairs from your pre-purchase inspection").first()).toBeVisible();
});
