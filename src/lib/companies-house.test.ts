import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatCompanyAddress, getCompany, normaliseCompanyNumber, searchCompanies, structureForCompanyType } from "./companies-house";

const fetchMock = vi.fn();
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
  process.env.COMPANIES_HOUSE_API_KEY = "test-key";
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  delete process.env.COMPANIES_HOUSE_API_KEY;
  vi.unstubAllGlobals();
});

describe("company number and type helpers", () => {
  it("normalises company numbers", () => {
    expect(normaliseCompanyNumber("1234567")).toBe("01234567");
    expect(normaliseCompanyNumber("sc 123456")).toBe("SC123456");
    expect(normaliseCompanyNumber("ABC")).toBeNull();
    expect(normaliseCompanyNumber("../x")).toBeNull();
  });

  it("maps Companies House types to business structures", () => {
    expect(structureForCompanyType("ltd")).toBe("limited_company");
    expect(structureForCompanyType("private-limited-guarant-nsc")).toBe("limited_company");
    expect(structureForCompanyType("llp")).toBe("partnership");
    expect(structureForCompanyType("registered-society-non-jurisdictional")).toBeNull();
  });

  it("formats a registered office on one line", () => {
    expect(formatCompanyAddress({ premises: "Unit 4", address_line_1: "Station Road", locality: "Oakfield", postal_code: "OK1 2AB" })).toBe(
      "Unit 4 Station Road, Oakfield, OK1 2AB",
    );
  });
});

describe("searchCompanies", () => {
  it("sends the key as basic auth and maps matches", async () => {
    fetchMock.mockResolvedValue(
      json(200, { items: [{ company_number: "01234567", title: "OAKFIELD MOTORS LIMITED", company_status: "active", address_snippet: "1 Station Rd, Oakfield" }] }),
    );
    const r = await searchCompanies("oakfield motors");
    expect(r).toEqual({ status: "ok", value: [{ number: "01234567", name: "OAKFIELD MOTORS LIMITED", status: "active", address: "1 Station Rd, Oakfield" }] });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.company-information.service.gov.uk/search/companies?q=oakfield%20motors&items_per_page=5");
    expect(init.headers.Authorization).toBe(`Basic ${Buffer.from("test-key:").toString("base64")}`);
  });

  it("reports no matches, rate limits and a missing key", async () => {
    fetchMock.mockResolvedValueOnce(json(200, { items: [] }));
    expect(await searchCompanies("zzz")).toEqual({ status: "not_found" });
    fetchMock.mockResolvedValueOnce(json(429, {}));
    expect((await searchCompanies("oakfield")).status).toBe("unavailable");
    delete process.env.COMPANIES_HOUSE_API_KEY;
    expect((await searchCompanies("oakfield")).status).toBe("unavailable");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("treats a network failure as unavailable", async () => {
    fetchMock.mockRejectedValue(new Error("boom"));
    expect((await searchCompanies("oakfield")).status).toBe("unavailable");
  });
});

describe("getCompany", () => {
  it("returns the registered details and structure", async () => {
    fetchMock.mockResolvedValue(
      json(200, {
        company_number: "01234567",
        company_name: "OAKFIELD MOTORS LIMITED",
        company_status: "active",
        type: "ltd",
        registered_office_address: { address_line_1: "1 Station Road", locality: "Oakfield", postal_code: "OK1 2AB" },
      }),
    );
    expect(await getCompany("1234567")).toEqual({
      status: "ok",
      value: {
        number: "01234567",
        legalName: "OAKFIELD MOTORS LIMITED",
        status: "active",
        registeredOffice: "1 Station Road, Oakfield, OK1 2AB",
        type: "ltd",
        businessStructure: "limited_company",
      },
    });
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.company-information.service.gov.uk/company/01234567");
  });

  it("rejects malformed numbers without calling the API, and maps 404", async () => {
    expect(await getCompany("not a number")).toEqual({ status: "not_found" });
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValue(json(404, { errors: [] }));
    expect(await getCompany("09999999")).toEqual({ status: "not_found" });
  });
});
