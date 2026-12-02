// External links a garage configures (Google review URL, privacy policy URL)
// end up in hrefs, emails and window.location.assign(). Only plain web links
// are allowed: a "javascript:" URL would run script in the tenant's origin for
// every customer who follows it (AI Scan alert #14), and data:, vbscript: etc.
// have no business there either.
//
// Returns the trimmed URL when it parses as an absolute http(s) URL, else null.
export function httpUrlOrNull(value: string | null | undefined): string | null {
  const s = (value ?? "").trim();
  if (!s) return null;
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (!url.hostname) return null;
  return s;
}
