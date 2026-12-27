import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";
import { readOnlineVisit } from "./visit-fee";
import { DEFAULT_VISITS, type VisitSettings } from "./visits";

const setFee: Partial<VisitSettings> = { charge: "set_fee", fee: 35, areas: ["SM1"] };
const perMile: Partial<VisitSettings> = { charge: "per_mile", pricePerMile: 0.5, maxMiles: 20 };
const fetchMock = vi.fn();

const read = (settings: Partial<VisitSettings> | null, values: Record<string, string> = {}) => {
  const db = createTableFake({
    locations: [{ id: "l_1", address: "1 Garage Lane\nSutton", inspection_visits: settings && { ...DEFAULT_VISITS, travelMinutes: 40, ...settings } }],
  });
  const form = new FormData();
  const all = { inspectAt: "seller", visitPostcode: "SM1 4AB", visitAddress: "12 High Street", sellerName: "Sam", sellerPhone: "07700900123", ...values };
  for (const [k, v] of Object.entries(all)) form.set(k, v);
  return readOnlineVisit(db.admin as never, "l_1", form);
};

beforeEach(() => {
  vi.stubEnv("GOOGLE_MAPS_API_KEY", "test-key");
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset().mockResolvedValue(Response.json({ routes: [{ distanceMeters: 16093 }] })); // 10 miles
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("where an inspection booked online happens", () => {
  it("garage only: never a visit, even if one is asked for", async () => {
    expect(await read(null, { inspectAt: "" })).toEqual({ visit: null, atOnce: 0 });
    expect(await read(null)).toHaveProperty("error");
  });

  it("both: the buyer chooses", async () => {
    expect(await read({ place: "both", ...setFee }, { inspectAt: "garage" })).toEqual({ visit: null, atOnce: 0 });
    expect(await read({ place: "both", ...setFee }, { visitFeeShown: "3500" })).toMatchObject({ visit: { visit_fee: 35 } });
    expect(await read({ place: "both", ...perMile }, { visitFeeShown: "1000" })).toMatchObject({ visit: { visit_fee: 10 } });
  });

  it("seller only: always a visit, so it can't be booked without the address", async () => {
    expect(await read({ place: "seller", ...setFee }, { inspectAt: "garage", visitAddress: "" })).toHaveProperty("error");
    expect(await read({ place: "seller", ...setFee }, { visitFeeShown: "3500" })).toEqual({
      visit: {
        visit_postcode: "SM1 4AB",
        visit_address: "12 High Street",
        seller_name: "Sam",
        seller_phone: "07700900123",
        visit_fee: 35,
        visit_travel_minutes: 40,
      },
      atOnce: 1,
    });
    expect(await read({ place: "seller", ...perMile }, { visitFeeShown: "1000" })).toMatchObject({ visit: { visit_fee: 10 } });
  });

  it("refuses a fee the buyer wasn't shown", async () => {
    expect(await read({ place: "seller", ...setFee }, { visitFeeShown: "100" })).toEqual({ error: expect.stringContaining("Check the call-out fee") });
    expect(await read({ place: "seller", ...setFee })).toHaveProperty("error");
  });

  it("refuses a car outside the area, and offers the garage if that's allowed", async () => {
    const far = { visitPostcode: "LS1 1AA" };
    expect(await read({ place: "both", ...setFee }, far)).toEqual({ error: expect.stringContaining("at the garage instead") });
    expect(await read({ place: "seller", ...setFee }, far)).toEqual({ error: expect.not.stringContaining("garage instead") });
    expect(await read({ place: "seller", ...perMile, maxMiles: 9 })).toEqual({ error: expect.stringContaining("outside the area") });
  });
});

describe("measuring the distance", () => {
  it("tells Google the garage's address and the postcode, and nothing about the seller", async () => {
    await read({ place: "seller", ...perMile }, { visitFeeShown: "1000" });
    const body = fetchMock.mock.calls[0][1].body as string;
    expect(body).toContain("1 Garage Lane, Sutton");
    expect(body).toContain("SM1 4AB");
    expect(body).not.toMatch(/High Street|Sam|07700/);
  });

  it("isn't needed for a set fee, unless the car is outside the area and the garage goes further", async () => {
    const further = { place: "seller" as const, ...setFee, further: true, minimumFee: 40, pricePerMile: 0.5, maxMiles: 20 };
    await read({ place: "seller", ...setFee }, { visitFeeShown: "3500" });
    expect(await read(further, { visitFeeShown: "3500" })).toMatchObject({ visit: { visit_fee: 35 } });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await read(further, { visitPostcode: "SM2 4AB", visitFeeShown: "5000" })).toMatchObject({ visit: { visit_fee: 50 } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["Google is down", () => fetchMock.mockRejectedValue(new Error("down"))],
    ["Google refuses", () => fetchMock.mockResolvedValue(new Response("", { status: 403 }))],
    ["there's no route", () => fetchMock.mockResolvedValue(Response.json({}))],
    ["there's no key", () => vi.stubEnv("GOOGLE_MAPS_API_KEY", "")],
  ])("leaves the fee for the garage to confirm when %s", async (_why, arrange) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    arrange();
    expect(await read({ place: "seller", ...perMile }, { visitFeeShown: "unknown" })).toMatchObject({ visit: { visit_fee: null } });
    expect(await read({ place: "seller", ...perMile }, { visitFeeShown: "1000" })).toHaveProperty("error");
  });
});
