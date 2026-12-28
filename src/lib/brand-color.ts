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

/** The text colour for anything on top of the brand colour: black or white, whichever reads better. */
export function onBrandColor(brandHex: string): string {
  try {
    const h = brandHex.replace("#", "");
    const [r, g, b] = [0, 2, 4].map((i) => {
      const c = parseInt(h.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    // WCAG contrast: white against the brand, or near-black, whichever reads better.
    const luminance = 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    return 1.05 / (luminance + 0.05) >= (luminance + 0.05) / 0.055 ? "#ffffff" : "#0e1014";
  } catch {
    return "#0e1014";
  }
}

/** The brand colour as text on a white page, or near-black when it is too pale to read there. */
export function brandTextOnWhite(brandHex: string): string {
  return onBrandColor(brandHex) === "#ffffff" ? brandHex : "#0e1014";
}
