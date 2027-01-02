/**
 * Client-side zod schemas mirroring services/smarttransfer-service/src/modules/<name>/validators.ts so a bad entry is
 * caught before the round trip. The service stays the authority; these only give field-level, plain-language messages.
 */
import { z } from "zod";

/** Mirrors MAX_PREFERENCES in smarttransfer-service preference/domain.ts. */
export const MAX_PREFERENCES = 10;

const uuid = (what: string) => z.string().uuid(`Enter a valid ${what} id.`);
const instant = (what: string) => z.string().datetime({ message: `Enter a valid ${what}.` });
const isoDate = (what: string) => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, `Choose a ${what}.`);
const code = (what: string) => z.string().trim().min(1, `Enter ${what}.`).max(64, "Use 64 characters or fewer.");

export const cycleSchema = z
  .object({
    name: z.string().trim().min(1, "Enter a cycle name.").max(200, "Use 200 characters or fewer."),
    movementTypeId: uuid("movement type"),
    calendar: z.object({
      opensAt: instant("opening date and time"),
      freezesAt: instant("freeze date and time"),
      closesAt: instant("closing date and time"),
    }),
  })
  .refine(
    (c) =>
      Date.parse(c.calendar.opensAt) <= Date.parse(c.calendar.freezesAt) &&
      Date.parse(c.calendar.freezesAt) <= Date.parse(c.calendar.closesAt),
    { message: "Dates must run in order: opens, then freezes, then closes.", path: ["calendar.closesAt"] },
  );

export const requestSchema = z.object({
  cycleId: uuid("cycle"),
  employeeId: uuid("employee"),
  movementKind: z.enum(["inter_district", "inter_cadre", "deputation"], { errorMap: () => ({ message: "Choose a movement kind." }) }),
  initiation: z.enum(["self", "admin", "policy"]),
  reasonCode: code("a reason"),
  profile: z.object({
    cadre: z.string().trim().min(1, "Enter the current cadre.").max(120),
    district: z.string().trim().min(1, "Enter the current district.").max(120),
    currentPostSince: instant("date the current post started"),
    disciplinaryHold: z.boolean(),
    designation: z.string().trim().max(120).optional(),
    sourceOfficeId: z.string().uuid("Enter a valid office id.").optional(),
  }),
  target: z.object({
    cadre: z.string().trim().min(1).max(120).optional(),
    district: z.string().trim().min(1).max(120).optional(),
    org: z.string().trim().min(1).max(200).optional(),
    postId: z.string().uuid("Enter a valid post id.").optional(),
  }),
  terms: z
    .object({
      periodMonths: z.number().int("Enter whole months.").positive("Enter a period above zero.").max(600, "At most 600 months.").optional(),
      lienRetained: z.boolean().optional(),
      foreignServiceTermsRef: z.string().trim().min(1).max(200).optional(),
      cadreChangeConsent: z.boolean().optional(),
    })
    .optional(),
});

export const preferenceItemsSchema = z
  .array(z.object({ postId: uuid("post"), rank: z.number().int().min(1).max(MAX_PREFERENCES) }))
  .min(1, "Add at least one post.")
  .max(MAX_PREFERENCES, `At most ${MAX_PREFERENCES} posts.`)
  .refine((items) => new Set(items.map((i) => i.postId)).size === items.length, { message: "Each post can appear only once." })
  .refine((items) => [...items].map((i) => i.rank).sort((a, b) => a - b).every((r, i) => r === i + 1), {
    message: "Ranks must run 1, 2, 3… with no gaps.",
  });

export const preferenceSchema = z.object({ requestId: uuid("request"), items: preferenceItemsSchema });

export const counselSchema = z
  .object({
    sessionOn: instant("session date and time"),
    outcome: z.enum(["confirmed", "revised"], { errorMap: () => ({ message: "Choose an outcome." }) }),
    notes: z.string().trim().max(2000, "Use 2000 characters or fewer.").optional(),
    revisedItems: preferenceItemsSchema.optional(),
  })
  .refine((c) => c.outcome !== "revised" || (c.revisedItems && c.revisedItems.length > 0), {
    message: "A revised outcome needs the revised preference list.",
    path: ["revisedItems"],
  });

export const drawSchema = z.object({
  cycleId: uuid("cycle"),
  postId: uuid("post"),
  vacancies: z.number({ required_error: "Enter the vacancies.", invalid_type_error: "Enter the vacancies." }).int("Enter whole vacancies.").positive("Enter at least 1.").max(1000, "At most 1000."),
  seed: z.number().int().min(-2147483648).max(2147483647).optional(),
});

export const scenarioSchema = z.object({
  cycleId: uuid("cycle"),
  name: z.string().trim().min(1, "Enter a scenario name.").max(200, "Use 200 characters or fewer."),
  capacity: z
    .record(z.string().uuid("Each capacity line needs a valid post id."), z.number().int("Whole vacancies only.").min(0).max(1000))
    .refine((c) => Object.keys(c).length > 0, { message: "Name at least one post." }),
});

export const runSchema = z.object({
  scenarioId: uuid("scenario"),
  seed: z.number().int().min(-2147483648).max(2147483647).optional(),
});

export const orderSchema = z.object({ assignmentId: uuid("assignment"), effectiveDate: isoDate("effective date") });

export const overrideSchema = z.object({ postId: uuid("post"), reasonCode: code("a reason") });

export const relievingSchema = z.object({
  orderId: uuid("order"),
  relievedOn: instant("relieving date and time"),
  sourceOfficeId: uuid("office"),
  relievingOrderRef: z.string().trim().min(1).max(120).optional(),
  handover: z.object({
    handedOverTo: z.string().trim().min(1, "Enter who charge was handed to.").max(200),
    chargeReportRef: z.string().trim().min(1, "Enter the charge report reference.").max(120),
  }),
  lpcRequested: z.boolean(),
});

export const joiningSchema = z.object({
  orderId: uuid("order"),
  joinedOn: instant("joining date and time"),
  destOfficeId: uuid("office"),
  joiningReportRef: z.string().trim().min(1, "Enter the joining report reference.").max(120),
});

export const appealSchema = z.object({
  orderId: uuid("order"),
  groundCode: code("a ground"),
  statement: z.string().trim().min(1, "Write the statement of appeal.").max(4000, "Use 4000 characters or fewer."),
});

export const decideSchema = z
  .object({
    outcome: z.enum(["upheld", "modified", "rejected"], { errorMap: () => ({ message: "Choose an outcome." }) }),
    reasonCode: code("a reason"),
    modifiedPostId: z.string().uuid("Enter a valid post id.").optional(),
    effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose an effective date.").optional(),
  })
  .refine((b) => b.outcome !== "modified" || !!b.modifiedPostId, { message: "A modified outcome needs a replacement post.", path: ["modifiedPostId"] })
  .refine((b) => b.outcome !== "modified" || !!b.effectiveDate, { message: "A modified outcome needs an effective date.", path: ["effectiveDate"] });
