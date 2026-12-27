import { beforeEach, expect, it, vi } from "vitest";
import { pickAddress, searchAddresses } from "./address-actions";

const state = vi.hoisted(() => ({ on: false, find: vi.fn(async () => ({})), suggest: vi.fn(async () => ({})) }));
vi.mock("@/lib/address-lookup", () => ({ findAddress: state.find, suggestAddresses: state.suggest }));
vi.mock("@/lib/rate-limit", () => ({ enforceRateLimit: async () => ({ ok: true }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/visit-fee", () => ({ loadVisitBranch: async () => ({ settings: { suggestAddresses: state.on } }) }));

const BRANCH = "11111111-1111-4111-8111-111111111111";
beforeEach(() => vi.clearAllMocks());

it("sends nothing to Google until the branch switches suggestions on", async () => {
  state.on = false;
  expect(await searchAddresses(BRANCH, "12 High", null, "")).toBeNull();
  expect(await pickAddress(BRANCH, "ChIJ_place-id", BRANCH)).toBeNull();
  expect(state.suggest).not.toHaveBeenCalled();
  expect(state.find).not.toHaveBeenCalled();

  state.on = true;
  expect(await searchAddresses(BRANCH, "12 High", null, "")).not.toBeNull();
  expect(await pickAddress(BRANCH, "ChIJ_place-id", BRANCH)).not.toBeNull();
});
