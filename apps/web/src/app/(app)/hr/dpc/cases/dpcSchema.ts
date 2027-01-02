/** Local mirrors of hrms-service seniority/dpc-routes.ts request validators (screenBody, meetingBody, orderBody, cadreBody). */
import { z } from "zod";

const iso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date.");

export interface ScreenFormValues {
  vacancyYear: string;
  departmentId: string;
  feederDesignationId: string;
  targetDesignationId: string;
  asOf: string;
  vacancies: string;
  minQualifyingYears: string;
  aparBenchmarkGrade: string;
  aparYears: string;
  remarks: string;
}

export const EMPTY_SCREEN: ScreenFormValues = {
  vacancyYear: "",
  departmentId: "",
  feederDesignationId: "",
  targetDesignationId: "",
  asOf: "",
  vacancies: "1",
  minQualifyingYears: "3",
  aparBenchmarkGrade: "7",
  aparYears: "5",
  remarks: "",
};

const screen = z
  .object({
    vacancyYear: z.string().regex(/^\d{4}-\d{2}$/, "Use the form 2026-27."),
    feederDesignationId: z.string().uuid("Pick the feeder grade."),
    targetDesignationId: z.string().uuid("Pick the target grade."),
    vacancies: z.number({ invalid_type_error: "Enter a whole number." }).int("Enter a whole number.").min(1, "At least 1.").max(500, "At most 500."),
    minQualifyingYears: z.number({ invalid_type_error: "Enter a number." }).min(0).max(40, "At most 40."),
    aparBenchmarkGrade: z.number({ invalid_type_error: "Enter a number." }).min(1, "At least 1.").max(10, "At most 10."),
    aparYears: z.number({ invalid_type_error: "Enter a whole number." }).int("Enter a whole number.").min(1, "At least 1.").max(10, "At most 10."),
    remarks: z.string().max(1000, "Keep remarks within 1000 characters."),
  })
  .superRefine((v, ctx) => {
    if (v.feederDesignationId && v.feederDesignationId === v.targetDesignationId)
      ctx.addIssue({ code: "custom", path: ["targetDesignationId"], message: "The feeder and the target grade must differ." });
  });

export type ScreenResult =
  | { ok: true; data: { vacancyYear: string; departmentId?: string; feederDesignationId: string; targetDesignationId: string; asOf?: string; vacancies: number; minQualifyingYears: number; aparBenchmarkGrade: number; aparYears: number; remarks?: string } }
  | { ok: false; errors: Record<string, string> };

const n = (s: string) => (s.trim() === "" ? Number.NaN : Number(s));

export function validateScreen(v: ScreenFormValues): ScreenResult {
  const r = screen.safeParse({
    vacancyYear: v.vacancyYear.trim(),
    feederDesignationId: v.feederDesignationId,
    targetDesignationId: v.targetDesignationId,
    vacancies: n(v.vacancies),
    minQualifyingYears: n(v.minQualifyingYears),
    aparBenchmarkGrade: n(v.aparBenchmarkGrade),
    aparYears: n(v.aparYears),
    remarks: v.remarks,
  });
  if (!r.success) {
    const errors: Record<string, string> = {};
    for (const i of r.error.issues) {
      const k = String(i.path[0] ?? "form");
      if (!(k in errors)) errors[k] = i.message;
    }
    return { ok: false, errors };
  }
  const d = r.data;
  return {
    ok: true,
    data: {
      vacancyYear: d.vacancyYear,
      ...(v.departmentId ? { departmentId: v.departmentId } : {}),
      feederDesignationId: d.feederDesignationId,
      targetDesignationId: d.targetDesignationId,
      ...(v.asOf ? { asOf: v.asOf } : {}),
      vacancies: d.vacancies,
      minQualifyingYears: d.minQualifyingYears,
      aparBenchmarkGrade: d.aparBenchmarkGrade,
      aparYears: d.aparYears,
      ...(d.remarks.trim() ? { remarks: d.remarks.trim() } : {}),
    },
  };
}

const meeting = z.object({
  meetingDate: iso,
  venue: z.string().max(200, "Keep the venue within 200 characters."),
  chairperson: z.string().trim().min(2, "Enter the chairperson.").max(200),
  members: z.array(z.string().trim().min(2, "Each member needs at least 2 characters.").max(200)).min(1, "List at least one member.").max(20, "At most 20 members."),
  minutes: z.string().trim().min(10, "Minutes need at least 10 characters.").max(20000, "Minutes are too long."),
});

export interface MeetingFormValues { meetingDate: string; venue: string; chairperson: string; members: string; minutes: string }

export function validateMeeting(v: MeetingFormValues):
  | { ok: true; data: { meetingDate: string; venue?: string; chairperson: string; members: string[]; minutes: string } }
  | { ok: false; errors: Record<string, string> } {
  const members = v.members.split("\n").map((m) => m.trim()).filter(Boolean);
  const r = meeting.safeParse({ meetingDate: v.meetingDate, venue: v.venue, chairperson: v.chairperson, members, minutes: v.minutes });
  if (!r.success) {
    const errors: Record<string, string> = {};
    for (const i of r.error.issues) {
      const k = String(i.path[0] ?? "form");
      if (!(k in errors)) errors[k] = i.message;
    }
    return { ok: false, errors };
  }
  const d = r.data;
  return { ok: true, data: { meetingDate: d.meetingDate, ...(d.venue.trim() ? { venue: d.venue.trim() } : {}), chairperson: d.chairperson, members: d.members, minutes: d.minutes } };
}

const order = z.object({
  orderRef: z.string().trim().min(3, "Enter the order reference (at least 3 characters).").max(100, "At most 100 characters."),
  effectiveDate: iso,
});

export function validateOrder(v: { orderRef: string; effectiveDate: string }):
  | { ok: true; data: { orderRef: string; effectiveDate: string } }
  | { ok: false; errors: Record<string, string> } {
  const r = order.safeParse(v);
  if (r.success) return { ok: true, data: r.data };
  const errors: Record<string, string> = {};
  for (const i of r.error.issues) {
    const k = String(i.path[0] ?? "form");
    if (!(k in errors)) errors[k] = i.message;
  }
  return { ok: false, errors };
}
