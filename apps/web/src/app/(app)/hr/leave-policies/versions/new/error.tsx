"use client";

import { RouteError } from "@/app/_components/RouteError";

export default function ErrorBoundary({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <RouteError error={error} reset={reset} backHref="/hr/leave-policies/versions" backLabel="Back to policy versions" area="Propose leave policy version" />;
}
