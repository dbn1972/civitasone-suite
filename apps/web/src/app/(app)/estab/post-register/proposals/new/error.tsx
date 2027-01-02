"use client";

import { RouteError } from "@/app/_components/RouteError";

export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <RouteError error={error} reset={reset} backHref="/estab/post-register" backLabel="Back to Post Register" area="New proposal page" />;
}
