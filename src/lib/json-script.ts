// Serialize a value for embedding inside an HTML <script> element (inline JS
// or <script type="application/ld+json">).
//
// JSON.stringify alone is NOT safe there: the HTML parser ends the script at
// the first "</script>" no matter what JS string it sits in, so a value
// containing "</script><script>alert(1)</script>" breaks out and runs. The
// CSP allows inline scripts, so that is real XSS (AI Scan alerts #10, #11).
//
// Escaping <, > and & as < / > / & keeps the JSON identical in
// meaning (JSON and JS both decode those escapes) while leaving no markup the
// HTML parser can see. U+2028/U+2029 are escaped because they end a line in
// older JS engines and can break an inline script literal.
// Built from code points so no raw separator character sits in this source.
const LINE_SEPARATOR = new RegExp(String.fromCharCode(0x2028), "g");
const PARAGRAPH_SEPARATOR = new RegExp(String.fromCharCode(0x2029), "g");

export function jsonForScript(value: unknown): string {
  const json = JSON.stringify(value) ?? "null";
  return json
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(LINE_SEPARATOR, "\\u2028")
    .replace(PARAGRAPH_SEPARATOR, "\\u2029");
}
