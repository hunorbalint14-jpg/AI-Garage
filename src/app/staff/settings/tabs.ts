// Tab definitions for the Settings page. `key` drives the ?tab= param and the
// section grouping in page.tsx.
export const SETTINGS_TABS = [
  { key: "business", label: "Business" },
  { key: "website", label: "Website" },
  { key: "booking", label: "Booking" },
  { key: "payments", label: "Payments & Quotes" },
  { key: "integrations", label: "Integrations" },
  { key: "compliance", label: "Compliance" },
  { key: "locations", label: "Branches" },
  { key: "security", label: "Security & Legal" },
] as const;

export type SettingsTabKey = (typeof SETTINGS_TABS)[number]["key"];

export function isSettingsTab(v: string | undefined): v is SettingsTabKey {
  return !!v && SETTINGS_TABS.some((t) => t.key === v);
}
