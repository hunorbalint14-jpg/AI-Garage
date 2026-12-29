import { test, expect } from "@playwright/test";
import { TENANT_ORIGIN } from "./helpers";

// Garages show the booking form in a frame on their own websites. No other page may be framed.
test("only the booking form can be shown on another website", async ({ request }) => {
  const framing = async (path: string) => {
    const headers = (await request.get(TENANT_ORIGIN + path, { maxRedirects: 0 })).headers();
    return [headers["x-frame-options"], /frame-ancestors [^;]+/.exec(headers["content-security-policy"])?.[0]];
  };
  expect(await framing("/book?branch=smith-motors")).toEqual([undefined, "frame-ancestors *"]);
  for (const path of ["/", "/login", "/staff/login", "/dashboard/book", "/book/00000000-0000-0000-0000-000000000000/paid"]) {
    expect(await framing(path), path).toEqual(["DENY", "frame-ancestors 'none'"]);
  }
});
