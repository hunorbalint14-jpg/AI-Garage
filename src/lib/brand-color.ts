// A garage's brand colour (organizations.primary_color) is interpolated into
// raw HTML/CSS by the invoice and quote print templates. The settings action
// only accepts #rrggbb, but the value could be written another way (directly
// through the API, AI Scan alert #32), and a value like
// `red;}</style><script>…` would then run as script on the print page, which
// the CSP allows (alert #33). Only a strict 6-digit hex colour is used.

const HEX6 = /^#[0-9a-fA-F]{6}$/;

export const DEFAULT_BRAND_COLOR = "#1f2937";

export function safeBrandColor(value: string | null | undefined, fallback: string = DEFAULT_BRAND_COLOR): string {
  const v = (value ?? "").trim();
  return HEX6.test(v) ? v : fallback;
}
