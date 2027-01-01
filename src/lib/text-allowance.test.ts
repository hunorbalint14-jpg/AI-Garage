import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  plan: "pro",
  status: "active" as string | null,
  answer: "ok" as string,
  error: null as { message: string } | null,
  calls: [] as { p_count: number; p_limit: number }[],
  sent: [] as { body: string }[],
  twilioFails: false,
  told: vi.fn(async () => {}),
}));

vi.mock("@/lib/notify-garage", () => ({ notifyGarage: state.told }));
vi.mock("twilio", () => ({
  default: () => ({
    messages: {
      create: async (m: { body: string }) => {
        if (state.twilioFails) throw new Error("refused");
        state.sent.push(m);
        return { sid: "SM1" };
      },
    },
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const q = {
        select: () => q,
        eq: () => q,
        order: () => q,
        limit: () => q,
        maybeSingle: async () => ({ data: { id: "loc1" }, error: null }),
        single: async () => ({
          data: { tenant_plan: state.plan, tenant_subscription_status: state.status, tenant_current_period_end: null, tenant_trial_end: null },
          error: table === "organizations" ? null : { message: "wrong table" },
        }),
      };
      return q;
    },
    rpc: async (_name: string, args: { p_count: number; p_limit: number }) => {
      state.calls.push(args);
      return { data: state.answer, error: state.error };
    },
  }),
}));

const { sendSms } = await import("./sms");
const { sendWhatsApp } = await import("./whatsapp");
const { textParts } = await import("./text-allowance");

const text = (body = "Your car is ready") => sendSms({ organizationId: "org1", to: "07700900000", body });

beforeEach(() => {
  Object.assign(state, { plan: "pro", status: "active", answer: "ok", error: null, calls: [], sent: [], twilioFails: false });
  state.told.mockClear();
  vi.stubEnv("TWILIO_ACCOUNT_SID", "AC1");
  vi.stubEnv("TWILIO_AUTH_TOKEN", "t");
  vi.stubEnv("TWILIO_FROM_NUMBER", "AI Garage");
  vi.stubEnv("TWILIO_WHATSAPP_FROM", "whatsapp:+441234567890");
});

describe("textParts", () => {
  it("counts what Twilio charges for", () => {
    expect(textParts("a".repeat(160))).toBe(1);
    expect(textParts("a".repeat(161))).toBe(2);
    expect(textParts("€".repeat(81))).toBe(2);
    expect(textParts("🚗" + "a".repeat(69))).toBe(2);
  });

  it("doesn't charge double for a dash, a curly quote or a pin", () => {
    expect(textParts("Smith Motors — you’re booked 📍 1 High St " + "a".repeat(100))).toBe(1);
  });
});

describe("sending within the allowance", () => {
  it("counts every part against the plan's limit, and sends plain punctuation", async () => {
    expect((await text(`Smith — ${"a".repeat(200)}`)).success).toBe(true);
    expect(state.calls).toEqual([expect.objectContaining({ p_count: 2, p_limit: 200 })]);
    expect(state.sent[0].body).toMatch(/^Smith - /);
  });

  it("gives a lapsed plan the Starter limit", async () => {
    state.status = "canceled";
    await text();
    expect(state.calls[0].p_limit).toBe(20);
  });

  it("sends nothing over the limit, and tells the garage once", async () => {
    state.answer = "first_refusal";
    expect(await text()).toEqual({ success: false, error: expect.stringContaining("used this month's texts") });
    state.answer = "refused";
    expect((await sendWhatsApp({ organizationId: "org1", to: "07700900000", body: "Hi" })).success).toBe(false);
    expect(state.sent).toEqual([]);
    expect(state.told).toHaveBeenCalledTimes(1);
  });

  it("sends nothing when usage can't be read", async () => {
    state.error = { message: "down" };
    expect((await text()).success).toBe(false);
    expect(state.sent).toEqual([]);
  });

  it("gives the texts back when Twilio refuses", async () => {
    state.twilioFails = true;
    expect((await text()).success).toBe(false);
    expect(state.calls.map((c) => c.p_count)).toEqual([1, -1]);
  });

  it("leaves the AI receptionist's texts out of it", async () => {
    state.answer = "refused";
    const res = await sendSms({ organizationId: "org1", to: "07700900000", body: "Hi", from: "+441234567890" });
    expect(res.success).toBe(true);
    expect(state.calls).toEqual([]);
  });
});
