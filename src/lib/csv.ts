// CSV cell encoding for staff exports (data export, accounting export).
//
// Quoting alone isn't enough: these files are opened in Excel / Sheets, which
// evaluate any cell starting with =, +, -, @ (or a tab / CR before them) as a
// formula. Customer names and notes come from public forms (registration,
// booking), so "=HYPERLINK(...)" in a name ran when staff opened the export
// (AI Scan alert #12). Such cells get a leading apostrophe, the standard
// (OWASP) neutraliser, which spreadsheets show as plain text.
//
// Numbers and phone-like strings ("+44 7700 900123", "-12.50") are left
// alone: they can't execute, and prefixing them would mangle real data.

const FORMULA_START = /^[=+\-@\t\r]/;
const NUMERIC_LIKE = /^[+-]?[\d\s().,-]+$/;

export function neutraliseFormula(s: string): string {
  if (!FORMULA_START.test(s) || NUMERIC_LIKE.test(s)) return s;
  return `'${s}`;
}

export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = typeof v === "string" ? neutraliseFormula(v) : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
