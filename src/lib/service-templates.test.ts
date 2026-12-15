import { describe, it, expect } from "vitest";
import { SERVICE_OPTIONS } from "@/lib/ai-profile-shared";
import { SERVICE_TEMPLATES, TEMPLATES_FOR_SERVICE_OPTION, getServiceTemplate, serviceTemplatesAsText } from "./service-templates";
import { SERVICE_CATEGORIES } from "./setup-copilot-shared";

describe("service templates", () => {
  it("maps every answer to the services question, and only to real templates", () => {
    expect(Object.keys(TEMPLATES_FOR_SERVICE_OPTION).sort()).toEqual([...SERVICE_OPTIONS].sort());
    for (const ids of Object.values(TEMPLATES_FOR_SERVICE_OPTION)) {
      for (const id of ids) expect(getServiceTemplate(id)).not.toBeNull();
    }
  });

  it("uses Services page categories and unique ids and names", () => {
    for (const t of SERVICE_TEMPLATES) expect(SERVICE_CATEGORIES).toContain(t.category);
    expect(new Set(SERVICE_TEMPLATES.map((t) => t.id)).size).toBe(SERVICE_TEMPLATES.length);
    expect(new Set(SERVICE_TEMPLATES.map((t) => t.name.toLowerCase())).size).toBe(SERVICE_TEMPLATES.length);
  });

  it("never carries a price, and the MOT fee is outside the scope of VAT", () => {
    for (const t of SERVICE_TEMPLATES) expect(t).not.toHaveProperty("price");
    expect(getServiceTemplate("mot")?.vatTreatment).toBe("outside_scope");
  });

  it("lists every template for the model", () => {
    const text = serviceTemplatesAsText();
    for (const t of SERVICE_TEMPLATES) expect(text).toContain(`${t.id}: ${t.name}`);
  });
});
