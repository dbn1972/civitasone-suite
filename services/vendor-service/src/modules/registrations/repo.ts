import { eq, and, isNull, sql, desc } from "drizzle-orm";
import { scopedRead, type ScopedTx } from "../../shared/db.js";
import { vendorRegistrations, vendorConsents, type VendorRegistrationRow, type VendorRegistrationInsert } from "./schema.js";

/** ownerId (DEF-21): when set, only a record owned by that user matches (SQL-level). */
export async function findById(id: string, tenantId: string, ownerId?: string): Promise<VendorRegistrationRow | null> {
  const rows = await scopedRead((tx) =>
    tx.select().from(vendorRegistrations)
      .where(and(
        eq(vendorRegistrations.id, id),
        eq(vendorRegistrations.tenantId, tenantId),
        ...(ownerId !== undefined ? [eq(vendorRegistrations.ownerUserId, ownerId)] : []),
      ))
      .limit(1),
  );
  return rows[0] ?? null;
}

export async function findByNumber(registrationNumber: string, tenantId: string): Promise<VendorRegistrationRow | null> {
  const rows = await scopedRead((tx) =>
    tx.select().from(vendorRegistrations)
      .where(and(eq(vendorRegistrations.registrationNumber, registrationNumber), eq(vendorRegistrations.tenantId, tenantId)))
      .limit(1),
  );
  return rows[0] ?? null;
}

export async function list(
  tenantId: string,
  opts: { status?: string | undefined; page?: number | undefined; pageSize?: number | undefined; ownerId?: string | undefined } = {},
): Promise<{ rows: VendorRegistrationRow[]; total: number }> {
  const page = opts.page ?? 1;
  const pageSize = opts.pageSize ?? 20;
  const offset = (page - 1) * pageSize;

  const conditions = [eq(vendorRegistrations.tenantId, tenantId)];
  if (opts.status) conditions.push(eq(vendorRegistrations.status, opts.status));
  if (opts.ownerId !== undefined) conditions.push(eq(vendorRegistrations.ownerUserId, opts.ownerId));

  const rows = await scopedRead((tx) =>
    tx.select().from(vendorRegistrations)
      .where(and(...conditions))
      .orderBy(desc(vendorRegistrations.createdAt))
      .limit(pageSize)
      .offset(offset),
  );

  const countResult = await scopedRead((tx) =>
    tx.select({ count: sql<number>`count(*)::int` }).from(vendorRegistrations)
      .where(and(...conditions)),
  );

  return { rows, total: countResult[0]?.count ?? 0 };
}

export async function insertConsent(
  tx: ScopedTx,
  row: { tenantId: string; registrationId: string; subjectUserId: string; purpose: string; noticeVersion: string; grantedAt: Date; createdBy: string },
): Promise<void> {
  await tx.insert(vendorConsents).values(row);
}

export async function listConsents(registrationId: string, tenantId: string) {
  return scopedRead((tx) =>
    tx.select().from(vendorConsents)
      .where(and(eq(vendorConsents.registrationId, registrationId), eq(vendorConsents.tenantId, tenantId))),
  );
}

export async function insertRegistration(tx: ScopedTx, row: VendorRegistrationInsert): Promise<void> {
  await tx.insert(vendorRegistrations).values(row);
}

export async function updateStatus(
  tx: ScopedTx,
  id: string,
  tenantId: string,
  status: string,
  updatedBy: string,
): Promise<boolean> {
  const result = await tx.update(vendorRegistrations)
    .set({
      status,
      updatedBy,
      updatedAt: new Date(),
      submittedAt: status === "submitted" ? new Date() : null,
      version: sql`${vendorRegistrations.version} + 1`,
    })
    .where(and(eq(vendorRegistrations.id, id), eq(vendorRegistrations.tenantId, tenantId)))
    .returning({ id: vendorRegistrations.id });
  return result.length > 0;
}

export async function allocateZone(
  tx: ScopedTx,
  id: string,
  tenantId: string,
  zone: string,
  spot: string,
  updatedBy: string,
): Promise<boolean> {
  const result = await tx.update(vendorRegistrations)
    .set({
      status: "zone_allocated",
      allocatedZone: zone,
      allocatedSpot: spot,
      updatedBy,
      updatedAt: new Date(),
      version: sql`${vendorRegistrations.version} + 1`,
    })
    .where(and(eq(vendorRegistrations.id, id), eq(vendorRegistrations.tenantId, tenantId)))
    .returning({ id: vendorRegistrations.id });
  return result.length > 0;
}

/**
 * DEF-03: persist a CONFIRMED fee payment. Only ever called from the
 * finance `finance.payment.confirmed` consumer. Guarded `fee_paid = false` so a
 * redelivered/duplicate confirmation is a no-op (returns false).
 */
export async function markFeePaid(
  tx: ScopedTx,
  id: string,
  tenantId: string,
  transactionId: string,
  updatedBy: string,
): Promise<boolean> {
  const result = await tx.update(vendorRegistrations)
    .set({
      feePaid: true,
      feeTransactionId: transactionId,
      updatedBy,
      updatedAt: new Date(),
      version: sql`${vendorRegistrations.version} + 1`,
    })
    .where(and(
      eq(vendorRegistrations.id, id),
      eq(vendorRegistrations.tenantId, tenantId),
      eq(vendorRegistrations.feePaid, false),
    ))
    .returning({ id: vendorRegistrations.id });
  return result.length > 0;
}

/**
 * DEF-03 backfill: atomically claim the right to raise a registration's
 * licence-fee challan. Returns true only for the single caller that flips
 * fee_challan_raised_at from NULL, so a challan is never emitted twice.
 */
export async function markChallanRaised(tx: ScopedTx, id: string, tenantId: string): Promise<boolean> {
  const result = await tx.update(vendorRegistrations)
    .set({ feeChallanRaisedAt: new Date() })
    .where(and(
      eq(vendorRegistrations.id, id),
      eq(vendorRegistrations.tenantId, tenantId),
      isNull(vendorRegistrations.feeChallanRaisedAt),
    ))
    .returning({ id: vendorRegistrations.id });
  return result.length > 0;
}

/** Approved, unpaid, never-challaned registrations that have no licence yet. */
export async function listNeedingFeeChallan(tenantId: string, limit = 200): Promise<VendorRegistrationRow[]> {
  return scopedRead((tx) =>
    tx.select().from(vendorRegistrations)
      .where(and(
        eq(vendorRegistrations.tenantId, tenantId),
        eq(vendorRegistrations.status, "approved"),
        eq(vendorRegistrations.feePaid, false),
        isNull(vendorRegistrations.feeChallanRaisedAt),
        sql`NOT EXISTS (SELECT 1 FROM vendor.vendor_licences l WHERE l.registration_id = ${vendorRegistrations.id})`,
      ))
      .orderBy(vendorRegistrations.createdAt)
      .limit(limit),
  );
}

/**
 * Replaces `Date.now() % 999999` (see registrations/consumer.ts's
 * createRegistration handler) with a real Postgres SEQUENCE reserved
 * inside the same transaction as the insert. Same fix shape as
 * animal-service's nextRegistrationNumber (migrations/
 * 0002_number_sequences.sql there; migrations/0002_number_sequences.sql
 * here) — see that migration's header comment for the full rationale.
 */
export async function nextRegistrationNumber(tx: ScopedTx): Promise<number> {
  const [row] = (await tx.execute(
    sql`SELECT nextval('"vendor"."registration_number_seq"')::bigint AS seq`,
  )) as Array<{ seq: number }>;
  return Number(row!.seq);
}
