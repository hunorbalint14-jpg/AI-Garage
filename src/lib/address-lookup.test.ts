import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findAddress, suggestAddresses } from "./address-lookup";

const SESSION = "11111111-1111-4111-8111-111111111111";
const fetchMock = vi.fn();
const place = (parts: Record<string, string>) =>
  fetchMock.mockResolvedValue(
    Response.json({ addressComponents: Object.entries(parts).map(([type, longText]) => ({ longText, types: [type, "political"] })) }),
  );

beforeEach(() => {
  vi.stubEnv("GOOGLE_MAPS_API_KEY", "test-key");
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("suggestAddresses", () => {
  it("lists UK homes and keeps one session per person", async () => {
    fetchMock.mockImplementation(async () =>
      Response.json({ suggestions: [{ placePrediction: { placeId: "p_1", text: { text: "12 High Street, Sutton, UK" } } }, { queryPrediction: {} }] }),
    );
    const first = await suggestAddresses("12 High", null);
    expect(first!.suggestions).toEqual([{ id: "p_1", text: "12 High Street, Sutton" }]);
    const again = await suggestAddresses("12 High St", first!.session);
    expect(again!.session).toBe(first!.session);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({ sessionToken: first!.session, includedRegionCodes: ["gb"] });
  });

  it.each([
    ["there's no key", () => vi.stubEnv("GOOGLE_MAPS_API_KEY", "")],
    ["Google refuses", () => fetchMock.mockResolvedValue(new Response("", { status: 403 }))],
    ["Google is down", () => fetchMock.mockRejectedValue(new Error("down"))],
  ])("gives nothing when %s, so the address is typed by hand", async (_why, arrange) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    arrange();
    expect(await suggestAddresses("12 High", null)).toBeNull();
  });
});

describe("findAddress", () => {
  const rest = { route: "High Street", postal_town: "Sutton", postal_code: "SM1 4AB" };

  it.each([
    ["a house number", { street_number: "12" }, "12 High Street, Sutton", "12"],
    ["the same number twice", { premise: "12a", street_number: "12a" }, "12a High Street, Sutton", "12a"],
    ["a flat", { subpremise: "Flat 2", street_number: "12" }, "Flat 2, 12 High Street, Sutton", "Flat 2, 12"],
    ["a house name", { premise: "Rose Cottage" }, "Rose Cottage, High Street, Sutton", "Rose Cottage"],
  ])("writes %s the way people do", async (_what, parts, line, building) => {
    place({ ...parts, ...rest });
    expect(await findAddress("ChIJ_place-id", SESSION)).toEqual({ line, building, street: "High Street", town: "Sutton", postcode: "SM1 4AB" });
  });

  it("only asks Google about a real place id and session", async () => {
    expect(await findAddress("../places:autocomplete?x=", SESSION)).toBeNull();
    expect(await findAddress("ChIJ_place-id", "x&fields=*")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
