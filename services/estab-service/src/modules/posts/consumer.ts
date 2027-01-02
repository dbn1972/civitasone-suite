/**
 * Post-register consumer — applies the CQRS writes for sanctioned-strength control.
 *
 * Every handler is idempotent (markProcessed) and audits in the same transaction. Proposals are
 * maker-checker: the approver/rejecter must differ from the proposer (enforced here as well as in the route,
 * and by a DB CHECK on decided_by). A deterministic domain rejection is NonRetryable.
 */
import { pino } from "pino";
import { NonRetryableError, type Queue } from "@civitasone/queue";
import { eq, and, sql, lte, desc } from "drizzle-orm";
import { db } from "../../shared/db.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import {
  DomainError, assertCanDecide, assertLevelDirection, assertPointTransition, assertRosterPoints,
  generateRosterPoints, prevDay, ROSTER_MODELS, type RosterModel,
} from "./domain.js";
import { cadres, sanctionedPosts, postProposals, postFilledCounts, rosters, rosterPoints } from "./schema.js";

const log = pino({ name: "post-register-consumer" });
const AUDIT_TOPIC = "audit.event.record";

type Msg = {
  messageId: string; tenantId: string; actorId: string; correlationId: string;
  payload: Record<string, unknown>;
};
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type P = Record<string, unknown>;

const paise = (v: unknown): bigint => (v == null ? 0n : BigInt(v as number | string));

async function audit(tx: Tx, msg: Msg, action: string, resourceType: string, resourceId: string): Promise<void> {
  await enqueue(tx, {
    topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
    tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
    payload: { service: "estab", action, resourceType, resourceId, outcome: "success" },
  });
}
async function emit(tx: Tx, msg: Msg, topic: string, payload: P): Promise<void> {
  await enqueue(tx, {
    topic, eventType: topic, tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId, payload,
  });
}

/** Run a handler in one tenant-scoped tx; a domain rejection is terminal (no retry), anything else retries. */
function handle(queue: Queue, topic: string, fn: (tx: Tx, msg: Msg, p: P) => Promise<void>): void {
  queue.subscribe(topic, async (msg: Msg) => {
    try {
      await db.transaction(async (tx) => {
        if (!(await markProcessed(tx, msg.messageId))) return;
        await fn(tx, msg, msg.payload);
      });
    } catch (err) {
      log.error({ err, topic, messageId: msg.messageId }, "post-register command failed");
      throw err instanceof DomainError ? new NonRetryableError(`${err.code}: ${err.message}`, err) : err;
    }
  });
}

async function loadPost(tx: Tx, tenantId: string, id: string) {
  const [row] = await tx.select().from(sanctionedPosts)
    .where(and(eq(sanctionedPosts.id, id), eq(sanctionedPosts.tenantId, tenantId))).limit(1);
  if (!row) throw new DomainError("POST_NOT_FOUND", "post not found");
  return row;
}
async function assertCadre(tx: Tx, tenantId: string, id: string): Promise<void> {
  const [row] = await tx.select({ id: cadres.id }).from(cadres).where(and(eq(cadres.id, id), eq(cadres.tenantId, tenantId))).limit(1);
  if (!row) throw new DomainError("CADRE_NOT_FOUND", "cadre not found");
}
async function assertNumberFree(tx: Tx, tenantId: string, postNumber: string): Promise<void> {
  const [row] = await tx.select({ id: sanctionedPosts.id }).from(sanctionedPosts)
    .where(and(eq(sanctionedPosts.tenantId, tenantId), eq(sanctionedPosts.postNumber, postNumber))).limit(1);
  if (row) throw new DomainError("POST_NUMBER_EXISTS", `post number ${postNumber} is already registered`);
}
/** A line can only be ended/changed while still in force on the effective date. */
function assertChangeable(post: { status: string; effectiveFrom: string; effectiveTo: string | null }, effective: string): void {
  if (post.status !== "active") throw new DomainError("POST_NOT_ACTIVE", `post is ${post.status}`);
  if (effective <= post.effectiveFrom) throw new DomainError("EFFECTIVE_DATE_TOO_EARLY", "effective date must fall after the line's own effective-from date");
  if (post.effectiveTo != null && post.effectiveTo < effective) throw new DomainError("POST_ALREADY_ENDED", "the line ends before that effective date");
}

export function registerPostRegisterConsumers(queue: Queue): void {
  handle(queue, COMMANDS.postCadreCreate, async (tx, msg, p) => {
    await tx.insert(cadres).values({
      id: p.id as string, tenantId: msg.tenantId, code: String(p.code), name: String(p.name),
      serviceGroup: String(p.serviceGroup), createdBy: msg.actorId,
    });
    await audit(tx, msg, "cadre_created", "post_cadre", p.id as string);
  });

  // ── Maker: raise a proposal (nothing changes in the register yet) ───────────
  handle(queue, COMMANDS.postPropose, async (tx, msg, p) => {
    const action = String(p.actionType);
    const body = (p.details ?? {}) as P;
    if (action === "temporary" && !(typeof body.effectiveTo === "string" && body.effectiveTo >= String(p.effectiveDate))) {
      throw new DomainError("INVALID_PERIOD", "a temporary sanction needs an end date on or after its effective date");
    }
    if (action === "create" || action === "temporary") {
      await assertCadre(tx, msg.tenantId, String(body.cadreId));
      await assertNumberFree(tx, msg.tenantId, String(body.postNumber));
    } else {
      const target = await loadPost(tx, msg.tenantId, String(p.targetPostId));
      assertChangeable(target, String(p.effectiveDate));
      if (action !== "abolish") {
        await assertNumberFree(tx, msg.tenantId, String(body.postNumber));
        if (body.cadreId) await assertCadre(tx, msg.tenantId, String(body.cadreId));
        if (action === "upgrade" || action === "downgrade") assertLevelDirection(action, target.payLevel, String(body.payLevel));
      }
    }
    await tx.insert(postProposals).values({
      id: p.id as string, tenantId: msg.tenantId, actionType: action,
      targetPostId: (p.targetPostId as string | undefined) ?? null,
      newPostId: action === "abolish" ? null : (p.newPostId as string),
      payload: body, sanctionOrderRef: String(p.sanctionOrderRef), effectiveDate: String(p.effectiveDate),
      proposedBy: msg.actorId,
    });
    await audit(tx, msg, `post_${action}_proposed`, "post_proposal", p.id as string);
  });

  // ── Checker: approve -> apply to the register ───────────────────────────────
  handle(queue, COMMANDS.postApprove, async (tx, msg, p) => {
    const [prop] = await tx.select().from(postProposals)
      .where(and(eq(postProposals.id, String(p.id)), eq(postProposals.tenantId, msg.tenantId))).for("update").limit(1);
    if (!prop) throw new DomainError("PROPOSAL_NOT_FOUND", "proposal not found");
    assertCanDecide(prop, msg.actorId);
    const d = prop.payload as P;
    const eff = prop.effectiveDate;
    const now = new Date();

    if (prop.actionType === "create" || prop.actionType === "temporary") {
      await assertNumberFree(tx, msg.tenantId, String(d.postNumber));
      await tx.insert(sanctionedPosts).values({
        id: prop.newPostId!, tenantId: msg.tenantId, postNumber: String(d.postNumber), cadreId: String(d.cadreId),
        designation: String(d.designation), payLevel: String(d.payLevel), orgUnit: String(d.orgUnit), office: String(d.office),
        sanctionedCount: Number(d.sanctionedCount), postType: prop.actionType === "temporary" ? "temporary" : "permanent",
        sanctionOrderRef: prop.sanctionOrderRef, sanctionOrderDate: String(d.sanctionOrderDate),
        effectiveFrom: eff, effectiveTo: (d.effectiveTo as string | undefined) ?? null,
        annualPayPaise: paise(d.annualPayPaise), annualAllowancesPaise: paise(d.annualAllowancesPaise),
        costBasis: (d.costBasis as string | undefined) ?? null, createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await emit(tx, msg, EVENTS.postSanctioned, { postId: prop.newPostId, postNumber: d.postNumber, cadreId: d.cadreId, sanctionedCount: d.sanctionedCount, postType: prop.actionType === "temporary" ? "temporary" : "permanent", effectiveFrom: eff, sanctionOrderRef: prop.sanctionOrderRef });
    } else {
      const old = await loadPost(tx, msg.tenantId, prop.targetPostId!);
      assertChangeable(old, eff);
      const endStatus = prop.actionType === "abolish" ? "abolished" : prop.actionType === "convert" ? "converted" : prop.actionType === "upgrade" ? "upgraded" : "downgraded";
      await tx.update(sanctionedPosts).set({
        status: endStatus, effectiveTo: prevDay(eff), endReason: prop.actionType,
        updatedBy: msg.actorId, updatedAt: now, version: sql`${sanctionedPosts.version} + 1`,
      }).where(and(eq(sanctionedPosts.id, old.id), eq(sanctionedPosts.tenantId, msg.tenantId)));
      if (prop.actionType === "abolish") {
        await emit(tx, msg, EVENTS.postAbolished, { postId: old.id, postNumber: old.postNumber, sanctionedCount: old.sanctionedCount, effectiveDate: eff, sanctionOrderRef: prop.sanctionOrderRef });
      } else {
        if (prop.actionType === "upgrade" || prop.actionType === "downgrade") assertLevelDirection(prop.actionType, old.payLevel, String(d.payLevel));
        await tx.insert(sanctionedPosts).values({
          id: prop.newPostId!, tenantId: msg.tenantId, postNumber: String(d.postNumber),
          cadreId: (d.cadreId as string | undefined) ?? old.cadreId,
          designation: (d.designation as string | undefined) ?? old.designation,
          payLevel: (d.payLevel as string | undefined) ?? old.payLevel,
          orgUnit: (d.orgUnit as string | undefined) ?? old.orgUnit, office: (d.office as string | undefined) ?? old.office,
          sanctionedCount: old.sanctionedCount, postType: old.postType, sanctionOrderRef: prop.sanctionOrderRef,
          sanctionOrderDate: String(d.sanctionOrderDate), effectiveFrom: eff, effectiveTo: old.effectiveTo,
          supersedesPostId: old.id,
          annualPayPaise: d.annualPayPaise != null ? paise(d.annualPayPaise) : old.annualPayPaise,
          annualAllowancesPaise: d.annualAllowancesPaise != null ? paise(d.annualAllowancesPaise) : old.annualAllowancesPaise,
          costBasis: (d.costBasis as string | undefined) ?? old.costBasis, createdBy: msg.actorId, updatedBy: msg.actorId,
        });
        // Incumbency does not change on a re-designation: carry the latest reported filled count to the successor
        // line from its effective date so vacancy stays continuous across the changeover.
        const [last] = await tx.select().from(postFilledCounts)
          .where(and(eq(postFilledCounts.tenantId, msg.tenantId), eq(postFilledCounts.postId, old.id), lte(postFilledCounts.asOfDate, eff)))
          .orderBy(desc(postFilledCounts.asOfDate)).limit(1);
        if (last) {
          await tx.insert(postFilledCounts).values({
            tenantId: msg.tenantId, postId: prop.newPostId!, asOfDate: eff, filledCount: last.filledCount, source: last.source, reportedBy: msg.actorId,
          });
        }
        await emit(tx, msg, EVENTS.postRevised, { kind: prop.actionType, oldPostId: old.id, newPostId: prop.newPostId, effectiveDate: eff, sanctionOrderRef: prop.sanctionOrderRef });
      }
    }
    await tx.update(postProposals).set({ status: "approved", decidedBy: msg.actorId, decidedAt: now })
      .where(eq(postProposals.id, prop.id));
    await audit(tx, msg, `post_${prop.actionType}_approved`, "post_proposal", prop.id);
  });

  handle(queue, COMMANDS.postReject, async (tx, msg, p) => {
    const [prop] = await tx.select().from(postProposals)
      .where(and(eq(postProposals.id, String(p.id)), eq(postProposals.tenantId, msg.tenantId))).for("update").limit(1);
    if (!prop) throw new DomainError("PROPOSAL_NOT_FOUND", "proposal not found");
    assertCanDecide(prop, msg.actorId);
    if (typeof p.remarks !== "string" || p.remarks.trim().length < 3) throw new DomainError("REMARKS_REQUIRED", "a rejection needs remarks (min 3 characters)");
    await tx.update(postProposals).set({ status: "rejected", decidedBy: msg.actorId, decidedAt: new Date(), decisionRemarks: String(p.remarks) })
      .where(eq(postProposals.id, prop.id));
    await audit(tx, msg, `post_${prop.actionType}_rejected`, "post_proposal", prop.id);
  });

  // ── Caller-supplied filled strength (hrms incumbency wiring is a documented follow-up) ──
  handle(queue, COMMANDS.postFilledRecord, async (tx, msg, p) => {
    await loadPost(tx, msg.tenantId, String(p.postId));
    await tx.insert(postFilledCounts).values({
      tenantId: msg.tenantId, postId: String(p.postId), asOfDate: String(p.asOfDate),
      filledCount: Number(p.filledCount), source: (p.source as string | undefined) ?? "manual", reportedBy: msg.actorId,
    }).onConflictDoUpdate({
      target: [postFilledCounts.postId, postFilledCounts.asOfDate],
      set: { filledCount: Number(p.filledCount), reportedBy: msg.actorId, reportedAt: new Date() },
    });
    await audit(tx, msg, "post_filled_recorded", "sanctioned_post", String(p.postId));
  });

  handle(queue, COMMANDS.postCostSet, async (tx, msg, p) => {
    const post = await loadPost(tx, msg.tenantId, String(p.postId));
    if (post.status !== "active") throw new DomainError("POST_NOT_ACTIVE", `post is ${post.status}`);
    await tx.update(sanctionedPosts).set({
      annualPayPaise: paise(p.annualPayPaise), annualAllowancesPaise: paise(p.annualAllowancesPaise),
      costBasis: (p.costBasis as string | undefined) ?? null, updatedBy: msg.actorId, updatedAt: new Date(),
      version: sql`${sanctionedPosts.version} + 1`,
    }).where(and(eq(sanctionedPosts.id, post.id), eq(sanctionedPosts.tenantId, msg.tenantId)));
    await audit(tx, msg, "post_cost_set", "sanctioned_post", post.id);
  });

  // ── Reservation roster ──────────────────────────────────────────────────────
  handle(queue, COMMANDS.rosterCreate, async (tx, msg, p) => {
    await assertCadre(tx, msg.tenantId, String(p.cadreId));
    const model = String(p.model) as RosterModel;
    if (!(model in ROSTER_MODELS)) throw new DomainError("ROSTER_MODEL", `unknown roster model ${model}`);
    const points = (p.points as { pointNo: number; category: string }[] | undefined)
      ?? generateRosterPoints(ROSTER_MODELS[model], p.quotasPct as Record<string, number> | undefined);
    assertRosterPoints(model, points);
    await tx.insert(rosters).values({
      id: p.id as string, tenantId: msg.tenantId, cadreId: String(p.cadreId), name: String(p.name),
      model, totalPoints: points.length, createdBy: msg.actorId,
    });
    await tx.insert(rosterPoints).values(points.map((pt) => ({
      tenantId: msg.tenantId, rosterId: p.id as string, pointNo: pt.pointNo, category: pt.category,
    })));
    await audit(tx, msg, "roster_created", "post_roster", p.id as string);
  });

  const pointAction = (topic: string, action: "fill" | "backlog" | "carry_forward") =>
    handle(queue, topic, async (tx, msg, p) => {
      const [pt] = await tx.select().from(rosterPoints).where(and(
        eq(rosterPoints.tenantId, msg.tenantId), eq(rosterPoints.rosterId, String(p.rosterId)), eq(rosterPoints.pointNo, Number(p.pointNo)),
      )).for("update").limit(1);
      if (!pt) throw new DomainError("POINT_NOT_FOUND", "roster point not found");
      const next = assertPointTransition(action, pt.status, pt.category);
      if (action === "fill" && p.postId) await loadPost(tx, msg.tenantId, String(p.postId));
      await tx.update(rosterPoints).set({
        status: next, updatedBy: msg.actorId, updatedAt: new Date(),
        ...(action === "fill" ? { incumbentRef: String(p.incumbentRef), filledOn: String(p.filledOn), postId: (p.postId as string | undefined) ?? null } : {}),
        ...(action === "carry_forward" ? { carriedFromYear: Number(p.fromYear) } : {}),
      }).where(eq(rosterPoints.id, pt.id));
      await emit(tx, msg, EVENTS.rosterPointChanged, { rosterId: pt.rosterId, pointNo: pt.pointNo, category: pt.category, from: pt.status, to: next });
      await audit(tx, msg, `roster_point_${action}`, "post_roster_point", pt.id);
    });
  pointAction(COMMANDS.rosterPointFill, "fill");
  pointAction(COMMANDS.rosterPointBacklog, "backlog");
  pointAction(COMMANDS.rosterPointCarryForward, "carry_forward");
}
