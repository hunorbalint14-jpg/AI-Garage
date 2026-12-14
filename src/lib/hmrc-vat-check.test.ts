import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkVatNumber, resetHmrcTokenCache, vrnFromVatNumber } from "./hmrc-vat-check";

const fetchMock = vi.fn();
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const token = () => json(200, { access_token: "tok", expires_in: 14400 });

beforeEach(() => {
  process.env.HMRC_CLIENT_ID = "id";
  process.env.HMRC_CLIENT_SECRET = "secret";
  resetHmrcTokenCache();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  delete process.env.HMRC_CLIENT_ID;
  delete process.env.HMRC_CLIENT_SECRET;
  delete process.env.HMRC_API_BASE;
  vi.unstubAllGlobals();
});

describe("vrnFromVatNumber", () => {
  it("strips GB and spaces", () => {
    expect(vrnFromVatNumber("GB 123 4567 89")).toBe("123456789");
    expect(vrnFromVatNumber("123456789012")).toBe("123456789012");
    expect(vrnFromVatNumber("GB12345")).toBeNull();
  });
});

describe("checkVatNumber", () => {
  it("gets a client-credentials token, then looks the number up with the v2 header", async () => {
    fetchMock.mockResolvedValueOnce(token()).mockResolvedValueOnce(
      json(200, { target: { name: "OAKFIELD MOTORS LTD", vatNumber: "123456789", address: { line1: "1 Station Road", postcode: "OK1 2AB", countryCode: "GB" } } }),
    );
    expect(await checkVatNumber("GB123456789")).toEqual({
      status: "registered",
      vrn: "123456789",
      name: "OAKFIELD MOTORS LTD",
      postcode: "OK1 2AB",
      address: "1 Station Road, OK1 2AB",
    });
    const [tokenUrl, tokenInit] = fetchMock.mock.calls[0];
    expect(tokenUrl).toBe("https://api.service.hmrc.gov.uk/oauth/token");
    expect(String(tokenInit.body)).toContain("grant_type=client_credentials");
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe("https://api.service.hmrc.gov.uk/organisations/vat/check-vat-number/lookup/123456789");
    expect(init.headers).toMatchObject({ Accept: "application/vnd.hmrc.2.0+json", Authorization: "Bearer tok" });
  });

  it("reuses the token and honours the sandbox base", async () => {
    process.env.HMRC_API_BASE = "https://test-api.service.hmrc.gov.uk";
    fetchMock.mockResolvedValueOnce(token()).mockResolvedValue(json(404, { code: "NOT_FOUND" }));
    expect((await checkVatNumber("GB123456789")).status).toBe("not_found");
    expect((await checkVatNumber("GB987654321")).status).toBe("not_found");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[2][0]).toBe("https://test-api.service.hmrc.gov.uk/organisations/vat/check-vat-number/lookup/987654321");
  });

  it("is unavailable without credentials, on token failure or on server errors", async () => {
    delete process.env.HMRC_CLIENT_ID;
    expect((await checkVatNumber("GB123456789")).status).toBe("unavailable");
    expect(fetchMock).not.toHaveBeenCalled();
    process.env.HMRC_CLIENT_ID = "id";
    fetchMock.mockResolvedValueOnce(json(401, {}));
    expect((await checkVatNumber("GB123456789")).status).toBe("unavailable");
    fetchMock.mockResolvedValueOnce(token()).mockResolvedValueOnce(json(503, {}));
    expect((await checkVatNumber("GB123456789")).status).toBe("unavailable");
  });

  it("doesn't call HMRC for a malformed number", async () => {
    expect((await checkVatNumber("GB12")).status).toBe("not_found");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
