import * as appRepo from "../application/repo.js";
import * as schemeRepo from "../scheme/repo.js";

type Tx = Parameters<typeof appRepo.findApplicationByIdTx>[0];

/**
 * DEF-26: the finance-GL context of a release -- which scheme it draws on and which finance fund that scheme is booked to.
 * Included in every `finance.payment.eft.initiate` command (first release, retry, post-approval release) so finance can
 * post/trace the payout by fund. A scheme with no fund yields no `fundId` key (finance reads that as the GENERAL fund).
 */
export async function eftFundContext(
  tx: Tx, applicationId: string, tenantId: string,
): Promise<{ schemeId?: string; schemeCode?: string; fundId?: string }> {
  const app = await appRepo.findApplicationByIdTx(tx, applicationId, tenantId);
  if (!app?.schemeId) return {};
  const scheme = await schemeRepo.findSchemeByIdTx(tx, app.schemeId, tenantId);
  return {
    schemeId: app.schemeId,
    ...(scheme?.code ? { schemeCode: scheme.code } : {}),
    ...(scheme?.fundId ? { fundId: scheme.fundId } : {}),
  };
}
