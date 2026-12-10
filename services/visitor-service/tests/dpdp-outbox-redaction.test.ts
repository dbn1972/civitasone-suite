/**
 * VIS-06: pure redaction of an erased subject's PII from an outbox payload. No DB.
 * The envelope columns are not part of `payload`, so redactPayload() cannot touch them; this
 * proves the payload rewrite itself (name/phone/email, nested, id-scoped keys, idempotency).
 */
import { describe, it, expect } from "vitest";
import { redactPayload, phoneForms, OUTBOX_REDACTED } from "../src/modules/dpdp/outbox-redaction.js";

const VISIT_ID = "11111111-1111-4111-8111-111111111111";
const NAME = "Asha Kumari";
const PHONE = "+91 98765 43210";
const EMAIL = "asha.kumari@example.com";
const subject = { ids: [VISIT_ID], values: [NAME, ...phoneForms(PHONE), EMAIL] };

function noPii(p: unknown): void {
  const text = JSON.stringify(p);
  for (const v of [NAME, PHONE, "9876543210", EMAIL]) expect(text.toLowerCase()).not.toContain(v.toLowerCase());
}

describe("redactPayload (VIS-06 outbox erasure)", () => {
  it("redacts a notification.send payload (recipient phone + merge variables)", () => {
    const payload = {
      eventType: "visitor.pass.issued", channel: "sms", recipient: PHONE,
      variables: { visitorName: NAME, message: `Hello ${NAME}, pass ready`, visitRequestId: VISIT_ID },
    };
    const r = redactPayload(payload, subject);
    expect(r.changed).toBe(true);
    noPii(r.payload);
    expect((r.payload.variables as Record<string, string>).visitRequestId).toBe(VISIT_ID); // routing key kept
    expect(r.payload.eventType).toBe("visitor.pass.issued");
    expect(r.payload.channel).toBe("sms");
  });

  it("redacts the canonical (digits-only) phone form too", () => {
    const r = redactPayload({ contact: "9876543210", note: "919876543210" }, subject);
    expect(r.payload.contact).toBe(OUTBOX_REDACTED);
    noPii(r.payload);
  });

  it("redacts PII keys inside an object that references the subject by id, at any depth", () => {
    const payload = { visitRequestId: VISIT_ID, passId: "p1", detail: { visitorName: "Someone Else", visitorEmail: "x@y.in" } };
    const r = redactPayload(payload, subject);
    expect(r.changed).toBe(true);
    const d = r.payload.detail as Record<string, string>;
    expect(d.visitorName).toBe(OUTBOX_REDACTED);
    expect(d.visitorEmail).toBe(OUTBOX_REDACTED);
    expect(r.payload.passId).toBe("p1");
  });

  it("does NOT touch PII keys of an unrelated subject, nor host routing recipients", () => {
    const other = { visitRequestId: "22222222-2222-4222-8222-222222222222", visitorName: "Ravi Verma", recipient: "host-uuid" };
    const r = redactPayload(other, subject);
    expect(r.changed).toBe(false);
    expect(r.payload).toEqual(other);
    const hostRouted = { visitRequestId: VISIT_ID, recipient: "9b2c0000-0000-4000-8000-000000000001", visitorName: NAME };
    const r2 = redactPayload(hostRouted, subject);
    expect(r2.payload.recipient).toBe("9b2c0000-0000-4000-8000-000000000001"); // host id survives
    expect(r2.payload.visitorName).toBe(OUTBOX_REDACTED);
  });

  it("is idempotent and does not mutate its input", () => {
    const payload = { recipient: EMAIL, visitorName: NAME, visitRequestId: VISIT_ID };
    const snapshot = JSON.stringify(payload);
    const once = redactPayload(payload, subject);
    expect(JSON.stringify(payload)).toBe(snapshot);
    const twice = redactPayload(once.payload, subject);
    expect(twice.changed).toBe(false);
    expect(twice.payload).toEqual(once.payload);
  });

  it("ignores values too short to match safely", () => {
    const r = redactPayload({ note: "Al went to Alabama" }, { ids: [], values: ["Al"] });
    expect(r.changed).toBe(false);
  });

  it("matches non-ASCII (Devanagari / accented) names", () => {
    const subj = { ids: [], values: ["राम प्रसाद", "José Núñez"] };
    const r = redactPayload({ a: "Namaste राम प्रसाद ji", b: "josé núñez" }, subj);
    expect(r.changed).toBe(true);
    expect(JSON.stringify(r.payload)).not.toContain("राम");
    expect(JSON.stringify(r.payload).toLowerCase()).not.toContain("josé");
  });
});
