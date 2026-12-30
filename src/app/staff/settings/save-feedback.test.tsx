// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("./actions", () => ({ updateOrganization: vi.fn() }));
vi.mock("./logo-actions", () => ({ uploadOrgLogo: vi.fn(), removeOrgLogo: vi.fn() }));
vi.mock("./accounting-actions", () => ({ disconnectAccounting: vi.fn(), retryAccountingSync: vi.fn() }));
vi.mock("@/components/confirm-provider", () => ({ useConfirm: () => async () => true }));

import { updateOrganization } from "./actions";
import { disconnectAccounting } from "./accounting-actions";
import { SettingsForm } from "./settings-form";
import { AccountingSection } from "./accounting-section";

afterEach(cleanup);

describe("what Settings says after a save", () => {
  it("keeps what was typed when a save is refused, and clears Saved on the next change", async () => {
    vi.mocked(updateOrganization).mockResolvedValueOnce({ error: "Not a web address." });
    render(
      <SettingsForm initialName="Smith Motors" initialColor="#1f2937" initialLogoUrl="" initialPhone="" initialGoogleReviewUrl="" initialPrivacyPolicyUrl="" canEdit />,
    );
    const name = screen.getByLabelText<HTMLInputElement>("Business name");
    fireEvent.change(name, { target: { value: "Smith & Son" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Not a web address.")).toBeTruthy();
    expect(name.value).toBe("Smith & Son");

    // The error shows a moment before the button can be pressed again.
    const save = screen.getByRole<HTMLButtonElement>("button", { name: "Save changes" });
    await waitFor(() => expect(save.disabled).toBe(false));
    vi.mocked(updateOrganization).mockResolvedValueOnce({ success: true });
    fireEvent.click(save);
    expect(await screen.findByText("Saved.")).toBeTruthy();
    fireEvent.change(name, { target: { value: "Smith" } });
    expect(screen.queryByText("Saved.")).toBeNull();
  });

  it("says why accounting couldn't be disconnected", async () => {
    vi.mocked(disconnectAccounting).mockResolvedValueOnce({ error: "Permission denied." });
    render(
      <AccountingSection
        connection={{ provider: "xero", label: "Xero", displayName: null, connectedAt: "2026-12-01T00:00:00Z", needsReconnect: false, lastRefreshError: null }}
        health={null}
        canManage
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(await screen.findByText("Permission denied.")).toBeTruthy();
  });
});
