import { eq } from "drizzle-orm";
import { tenantConfigs } from "../tenant/schema.js";

export interface TenantConfigView {
  tenantId: string;
  modules: Record<string, boolean>;
  featureFlags: Record<string, boolean>;
  billing: Record<string, unknown>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function getOrInitConfig(tx: any, tenantId: string): Promise<TenantConfigView> {
  const [row] = await tx.select().from(tenantConfigs).where(eq(tenantConfigs.tenantId, tenantId));
  if (!row) {
    await tx.insert(tenantConfigs).values({ tenantId, modules: {}, featureFlags: {}, billing: {}, updatedBy: null }).onConflictDoNothing();
    return { tenantId, modules: {}, featureFlags: {}, billing: {} };
  }
  return row as TenantConfigView;
}
