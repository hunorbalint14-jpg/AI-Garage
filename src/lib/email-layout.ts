// Shared email design — one dark, branded shell every transactional email
// renders into, so reminders, confirmations, quotes, receipts etc. all look
// the same. Inline styles + table layout only (email clients strip <style>
// rules and @font-face web fonts), with web-safe fallbacks for the design's
// Space Grotesk type.

import { onBrandColor } from "@/lib/brand-color";

/** Where an email says that nobody reads replies, when nobody does (sendEmail fills it in). */
export const REPLY_NOTE_SLOT = "<!--reply-note-->";

export type EmailCta = { url: string; label: string };
export type EmailDetailRow = { label: string; value: string };

// Palette (dark "garage" aesthetic from the reference design).
const BG = "#0b0d11"; // page
const CARD = "#0f1216"; // card surface
const BORDER = "#1e2329";
const TEXT = "#e6e8eb";
const MUTED = "#9aa1ab";
export const EMAIL_TEXT = TEXT;
export const ACCENT_DEFAULT = "#22c55e";

const FONT_DISPLAY = "'Space Grotesk','Segoe UI',Helvetica,Arial,sans-serif";

export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
// A garage's dark colour can't be read as text on our dark background.
function accentText(accent: string): string {
  return onBrandColor(accent) === "#ffffff" ? TEXT : accent;
}
// Web addresses in escaped text, without the full stop or bracket that follows them.
function linkify(escaped: string): string {
  return escaped.replace(
    /https?:\/\/[^\s<"]+?(?=[.,;:!?)]*(?:\s|$|<|&(?:lt|gt|quot);))/g,
    (url) => `<a href="${url}" style="color:${TEXT};text-decoration:underline;word-break:break-word">${url}</a>`,
  );
}

// Accent CTA button (table-based for Outlook).
export function emailButton(cta: EmailCta, accent: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0"><tr><td style="border-radius:10px;background:${accent}">
    <a href="${esc(cta.url)}" style="display:inline-block;padding:13px 26px;font-family:${FONT_DISPLAY};font-size:15px;font-weight:600;color:${onBrandColor(accent)};text-decoration:none;border-radius:10px">${esc(cta.label)} →</a>
  </td></tr></table>`;
}

// A label/value spec sheet (When / Where / Service …) with quieter labels.
export function emailDetails(rows: EmailDetailRow[]): string {
  if (rows.length === 0) return "";
  const body = rows
    .map(
      (r, i) => `<tr>
      <td style="padding:12px 0;${i > 0 ? `border-top:1px solid ${BORDER};` : ""}font-family:${FONT_DISPLAY};font-size:14px;color:${MUTED};white-space:nowrap;vertical-align:top">${esc(r.label)}</td>
      <td style="padding:12px 0 12px 16px;${i > 0 ? `border-top:1px solid ${BORDER};` : ""}font-family:${FONT_DISPLAY};font-size:15px;color:${TEXT};text-align:right">${esc(r.value).replace(/\n/g, "<br>")}</td>
    </tr>`,
    )
    .join("");
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:8px 0 4px;border:1px solid ${BORDER};border-radius:12px;padding:4px 16px">${body}</table>`;
}

export type EmailStep = { title: string; detail?: string; cta?: EmailCta };

// Numbered getting-started checklist for the shell body: a circled accent
// number + title, with an optional muted detail line and inline action link.
export function emailSteps(steps: EmailStep[], accent: string): string {
  if (steps.length === 0) return "";
  const rows = steps
    .map((s, i) => {
      const detail = s.detail
        ? `<div style="margin:3px 0 0;font-family:${FONT_DISPLAY};font-size:14px;line-height:1.55;color:${MUTED}">${esc(s.detail)}</div>`
        : "";
      const link = s.cta
        ? `<div style="margin-top:6px"><a href="${esc(s.cta.url)}" style="font-family:${FONT_DISPLAY};font-size:14px;font-weight:600;color:${accentText(accent)};text-decoration:underline">${esc(s.cta.label)} →</a></div>`
        : "";
      return `<tr>
      <td width="34" valign="top" style="padding:10px 0">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td width="26" height="26" align="center" style="width:26px;height:26px;border-radius:999px;background:${accent};font-family:${FONT_DISPLAY};font-size:13px;font-weight:700;color:${onBrandColor(accent)};text-align:center;line-height:26px">${i + 1}</td></tr></table>
      </td>
      <td valign="top" style="padding:10px 0 10px 12px">
        <div style="font-family:${FONT_DISPLAY};font-size:15px;font-weight:600;color:${TEXT}">${esc(s.title)}</div>
        ${detail}${link}
      </td>
    </tr>`;
    })
    .join("");
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:4px 0 8px">${rows}</table>`;
}

// An inline accent text link (with a → affordance) for use inside the body.
export function emailLink(label: string, url: string, accent: string): string {
  return `<a href="${esc(url)}" style="font-family:${FONT_DISPLAY};font-size:14px;font-weight:600;color:${accentText(accent)};text-decoration:underline">${esc(label)} →</a>`;
}

// A section label (e.g. "Get started", "Your plan") to
// break a longer email body into scannable sections.
export function emailSubheading(text: string): string {
  return `<div style="margin:26px 0 10px;font-family:${FONT_DISPLAY};font-size:15px;font-weight:600;color:${TEXT}">${esc(text)}</div>`;
}

// A themed bullet list — accent dot + text — for the shell body.
export function emailBullets(items: string[], accent: string): string {
  if (items.length === 0) return "";
  const rows = items
    .map(
      (t) => `<tr>
      <td width="18" valign="top" style="padding:5px 0"><span style="display:inline-block;width:6px;height:6px;border-radius:999px;background:${accent}"></span></td>
      <td valign="top" style="padding:3px 0;font-family:${FONT_DISPLAY};font-size:15px;line-height:1.55;color:${TEXT}">${esc(t)}</td>
    </tr>`,
    )
    .join("");
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:4px 0 8px">${rows}</table>`;
}

// Turn a plain-text body (double-newline paragraphs) into themed <p> blocks.
export function paragraphsToHtml(text: string): string {
  return text
    .split("\n\n")
    .map(
      (p) =>
        `<p style="margin:0 0 16px 0;font-family:${FONT_DISPLAY};font-size:15px;line-height:1.65;color:${TEXT}">${linkify(esc(p)).replace(/\n/g, "<br>")}</p>`,
    )
    .join("");
}

/** Figures in columns: the first on the left, the rest on the right, the last row in bold. */
export function emailTable(headers: string[], rows: string[][]): string {
  const cell = (tag: "th" | "td", text: string, i: number, style: string) =>
    `<${tag} align="${i === 0 ? "left" : "right"}" valign="top" style="padding:10px 0 10px ${i === 0 ? 0 : 12}px;font-family:${FONT_DISPLAY};font-size:14px;${i === 0 ? "" : "white-space:nowrap;"}${style}">${esc(text).replace(/\n/g, "<br>")}</${tag}>`;
  const head = headers.map((h, i) => cell("th", h, i, `font-weight:600;color:${MUTED}`)).join("");
  const body = rows
    .map(
      (r, n) =>
        `<tr>${r.map((c, i) => cell("td", c, i, `border-top:1px solid ${BORDER};color:${TEXT}${n === rows.length - 1 ? ";font-weight:700" : ""}`)).join("")}</tr>`,
    )
    .join("");
  return `<table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:4px 0 24px"><tr>${head}</tr>${body}</table>`;
}

export type RenderEmailOpts = {
  /** Brand shown in the header (org/garage name, or "AI Garage" for platform). */
  brandName: string;
  accentColor?: string;
  logoUrl?: string | null;
  /** Hidden inbox-preview line. */
  preheader?: string;
  /** Large display heading above the body. */
  heading?: string;
  /** Small accent status pill, e.g. "Confirmed". */
  badge?: string;
  /** Pre-rendered, already-escaped body HTML (use paragraphsToHtml). */
  bodyHtml: string;
  details?: EmailDetailRow[];
  cta?: EmailCta;
  /** Greyed line above the platform sign-off (e.g. address, opt-out). */
  footerNote?: string;
  /**
   * Marketing messages only: renders a real, clickable opt-out link in the
   * footer (footerNote is escaped text, so it can't carry one).
   */
  unsubscribeUrl?: string;
  publicOrigin: string;
};

export function renderEmail(opts: RenderEmailOpts): string {
  const accent = opts.accentColor && /^#[0-9a-f]{6}$/i.test(opts.accentColor) ? opts.accentColor : ACCENT_DEFAULT;
  const brand = esc(opts.brandName);

  // The logo on white, because many are dark, next to the name, because some are white. Our own logo has its own background.
  const chip = opts.logoUrl?.startsWith(`${opts.publicOrigin}/brand/`) ? "" : "background:#ffffff;border-radius:8px;padding:6px 8px";
  const logo = opts.logoUrl
    ? `<td style="padding-right:12px"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="${chip}"><img src="${esc(opts.logoUrl)}" alt="" height="28" style="display:block;height:28px;max-width:160px;width:auto;border:0"></td></tr></table></td>`
    : "";
  const brandMark = `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>${logo}<td style="font-family:${FONT_DISPLAY};font-size:17px;font-weight:700;letter-spacing:-0.01em;color:${TEXT}">${brand}</td></tr></table>`;

  const badge = opts.badge
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 14px"><tr><td style="background:${accent};border-radius:999px;padding:5px 12px;font-family:${FONT_DISPLAY};font-size:13px;font-weight:600;color:${onBrandColor(accent)}">${esc(opts.badge)}</td></tr></table>`
    : "";
  const heading = opts.heading
    ? `<h1 style="margin:0 0 14px;font-family:${FONT_DISPLAY};font-size:23px;line-height:1.25;font-weight:700;color:${TEXT}">${esc(opts.heading)}</h1>`
    : "";
  const details = opts.details ? emailDetails(opts.details) : "";
  const cta = opts.cta ? emailButton(opts.cta, accent) : "";
  const footerNote = opts.footerNote
    ? `<p style="margin:0 0 10px;font-family:${FONT_DISPLAY};font-size:13px;line-height:1.6;color:${MUTED}">${linkify(esc(opts.footerNote)).replace(/\n/g, "<br>")}</p>`
    : "";
  const unsubscribe = opts.unsubscribeUrl
    ? `<p style="margin:0 0 10px;font-family:${FONT_DISPLAY};font-size:13px;line-height:1.6;color:${MUTED}">Don't want messages like this? <a href="${esc(opts.unsubscribeUrl)}" style="color:${MUTED};text-decoration:underline">Unsubscribe</a></p>`
    : "";
  const preheader = opts.preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${esc(opts.preheader)}</div>`
    : "";

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(opts.heading ?? opts.brandName)}</title><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"></head>
<body style="margin:0;padding:0;background:${BG};-webkit-font-smoothing:antialiased">
${preheader}
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:${BG}">
  <tr><td align="center" style="padding:28px 16px">
    <!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:600px">
      <tr><td style="background:${CARD};border:1px solid ${BORDER};border-radius:16px 16px 0 0;border-bottom:none;padding:22px 28px">
        ${brandMark}
      </td></tr>
      <tr><td style="background:${CARD};border-left:1px solid ${BORDER};border-right:1px solid ${BORDER};padding:8px 28px 28px">
        ${badge}${heading}${opts.bodyHtml}${details}${cta}
      </td></tr>
      <tr><td style="background:${CARD};border:1px solid ${BORDER};border-top:1px solid ${BORDER};border-radius:0 0 16px 16px;padding:20px 28px">
        ${footerNote}${unsubscribe}<p style="margin:0;font-family:${FONT_DISPLAY};font-size:12px;color:${MUTED}">${REPLY_NOTE_SLOT}Sent via AI Garage · <a href="${esc(opts.publicOrigin)}" style="color:${MUTED};text-decoration:underline">ai-garage.co.uk</a></p>
      </td></tr>
    </table>
    <!--[if mso]></td></tr></table><![endif]-->
  </td></tr>
</table>
</body></html>`;
}
