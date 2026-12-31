import { ImageResponse } from "next/og";
import { onBrandColor, safeBrandColor } from "@/lib/brand-color";

// A garage's icon for the browser tab and link previews (garageIconUrl): everything it shows is in the address, so it
// needs no lookup and browsers can keep it. The .png in the path keeps it out of the proxy.
export function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const size = [180, 512].find((s) => String(s) === query.get("s")) ?? 64;
  const color = safeBrandColor(`#${query.get("c")}`);
  // Other characters would make the renderer fetch a font or an emoji picture from the internet.
  const text = query.get("t") ?? "";
  const initials = /^[A-ZÀ-Þ0-9&]{1,2}$/.test(text) ? text : "";

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: color,
          color: onBrandColor(color),
          fontSize: size * 0.56,
          // A phone rounds its home screen icons itself.
          borderRadius: size === 64 ? 14 : 0,
        }}
      >
        {initials}
      </div>
    ),
    { width: size, height: size, headers: { "cache-control": "public, max-age=86400" } },
  );
}
