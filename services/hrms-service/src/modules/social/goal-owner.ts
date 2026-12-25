import { resolveEmployeeForActor } from "../employee/actor-link.js";

/**
 * Goals are keyed by hrms_employees.id (HR assigns by employee id). Resolve the
 * caller to their employee id via the shared actor->employee lookup. `ids` also
 * carries the raw actorId so legacy self-created rows (stored under the
 * Keycloak sub before the keying fix) stay visible to their creator. An actor
 * with no employee record falls back to actorId alone. Memoised per request so
 * a goals request resolves (and may hit identity-service) at most once.
 */
export interface GoalOwner { primary: string; ids: string[] }

const perRequest = new WeakMap<object, Promise<GoalOwner>>();

export function resolveGoalOwner(req: object, ctx: { tenantId: string; actorId: string }): Promise<GoalOwner> {
  let p = perRequest.get(req);
  if (!p) {
    p = resolveEmployeeForActor(ctx.tenantId, ctx.actorId).then((emp) => {
      const primary = emp?.id ?? ctx.actorId;
      return { primary, ids: primary === ctx.actorId ? [primary] : [primary, ctx.actorId] };
    });
    perRequest.set(req, p);
    p.catch(() => perRequest.delete(req));
  }
  return p;
}
