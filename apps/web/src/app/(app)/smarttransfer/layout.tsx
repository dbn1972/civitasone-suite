import type { ReactNode } from "react";
import { ModuleGate } from "../ModuleGate";
import { requireAnyRole } from "@/lib/auth/roleGuard";
import { ST_ROLES } from "./_roles";

export default function SmartTransferLayout({ children }: { children: ReactNode }) {
  // Staff-only module (the service has no citizen role). The service re-checks roles and entitlement on every call.
  requireAnyRole(ST_ROLES);
  return <ModuleGate moduleKey="smarttransfer">{children}</ModuleGate>;
}
