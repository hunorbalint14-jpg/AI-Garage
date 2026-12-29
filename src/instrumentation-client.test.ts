// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import * as Sentry from "@sentry/nextjs";
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";

it("leaves out-of-date pages out of Sentry, and still reports other errors", async () => {
  vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "http://key@localhost:9/1");
  await import("./instrumentation-client");
  const client = Sentry.getClient()!;
  const sent: (string | undefined)[] = [];
  client.getOptions().beforeSend = (event) => {
    sent.push(event.exception?.values?.[0]?.type);
    return null;
  };

  Sentry.captureException(new UnrecognizedActionError('Server Action "60ab" was not found on the server.'));
  Sentry.captureException(new TypeError("a real bug"));
  await client.flush(1000);

  expect(sent).toEqual(["TypeError"]);
});
