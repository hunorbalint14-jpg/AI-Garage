"use client";

import { ErrorScreen } from "@/components/error-screen";

// The admin loaders throw when a read fails, so a page never shows "no
// incidents" or "£0" because the database didn't answer. The menu stays.
export default function AdminError({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}) {
  return (
    <ErrorScreen
      error={error}
      retry={unstable_retry}
      title="This page didn't load"
      message="We couldn't read the figures, so nothing is shown rather than something wrong. Trying again often fixes it."
    />
  );
}
