/**
 * UX: zod's default English leaked to end users of a citizen-facing app.
 * zodFieldErrors now humanizes ONLY zod's default strings and leaves every
 * custom message (.refine / errorMap / params.code copy layer) untouched.
 */
import { describe, it, expect } from "vitest";
import { z } from "zod";
import { zodFieldErrors, summarizeValidation } from "../src/http.js";

function fieldErrorsFor(schema: z.ZodTypeAny, value: unknown) {
  const r = schema.safeParse(value);
  if (r.success) throw new Error("expected a validation failure");
  return zodFieldErrors(r.error.issues);
}

describe("humanizeZodMessage — zod defaults become plain copy", () => {
  it("missing required field -> 'This field is required.'", () => {
    const fe = fieldErrorsFor(z.object({ name: z.string() }), {});
    expect(fe).toEqual([{ field: "name", message: "This field is required." }]);
  });

  it("empty string (min 1) -> 'This field cannot be empty.'", () => {
    const fe = fieldErrorsFor(z.object({ subject: z.string().min(1) }), { subject: "" });
    expect(fe[0].message).toBe("This field cannot be empty.");
  });

  it("min(10) string -> 'Must be at least 10 characters long.'", () => {
    const fe = fieldErrorsFor(z.object({ phone: z.string().min(10) }), { phone: "123" });
    expect(fe[0].message).toBe("Must be at least 10 characters long.");
  });

  it("max(5) string -> 'Must be 5 characters or fewer.'", () => {
    const fe = fieldErrorsFor(z.object({ code: z.string().max(5) }), { code: "abcdef" });
    expect(fe[0].message).toBe("Must be 5 characters or fewer.");
  });

  it("enum -> 'Must be one of: a, b, c.'", () => {
    const fe = fieldErrorsFor(z.object({ r: z.enum(["overpayment", "cancellation", "other"]) }), { r: "nope" });
    expect(fe[0].message).toBe("Must be one of: overpayment, cancellation, other.");
  });

  it("uuid -> 'Must be a valid identifier.'", () => {
    const fe = fieldErrorsFor(z.object({ id: z.string().uuid() }), { id: "not-a-uuid" });
    expect(fe[0].message).toBe("Must be a valid identifier.");
  });

  it("email -> 'Must be a valid email address.'", () => {
    const fe = fieldErrorsFor(z.object({ e: z.string().email() }), { e: "x" });
    expect(fe[0].message).toBe("Must be a valid email address.");
  });

  it("number too small (inclusive) -> 'Must be N or more.'", () => {
    const fe = fieldErrorsFor(z.object({ n: z.number().min(1) }), { n: 0 });
    expect(fe[0].message).toBe("Must be 1 or more.");
  });
});

describe("custom messages are preserved (never matched as a default)", () => {
  it("refine message passes through", () => {
    const fe = fieldErrorsFor(z.object({ a: z.string().refine(() => false, "Please accept the terms") }), { a: "x" });
    expect(fe[0].message).toBe("Please accept the terms");
  });

  it("custom min message passes through", () => {
    const fe = fieldErrorsFor(z.object({ phone: z.string().min(10, "Enter a 10-digit mobile number") }), { phone: "1" });
    expect(fe[0].message).toBe("Enter a 10-digit mobile number");
  });

  it("custom enum errorMap passes through", () => {
    const schema = z.object({ cat: z.enum(["GEN", "SC", "ST"], { errorMap: () => ({ message: "Choose a valid category" }) }) });
    const fe = fieldErrorsFor(schema, { cat: "xx" });
    expect(fe[0].message).toBe("Choose a valid category");
  });

  it("params.code copy-layer entries keep code and are not rewritten", () => {
    const fe = zodFieldErrors([{ path: ["servedOn"], message: "date is unreal", params: { code: "DATE_INVALID" } }]);
    expect(fe).toEqual([{ field: "servedOn", message: "date is unreal", code: "DATE_INVALID" }]);
  });
});

describe("summarizeValidation", () => {
  it("one field -> singular", () => {
    expect(summarizeValidation([{ field: "a", message: "x" }])).toBe("Please correct the highlighted field and try again.");
  });
  it("many fields -> count", () => {
    expect(summarizeValidation([{ field: "a", message: "x" }, { field: "b", message: "y" }])).toBe("Please correct the 2 highlighted fields and try again.");
  });
  it("empty -> generic", () => {
    expect(summarizeValidation([])).toBe("Please check your input and try again.");
  });
});

describe("humanize — type mismatch, array + number bounds", () => {
  it("type mismatch (expected text) -> 'Must be text.'", () => {
    const fe = fieldErrorsFor(z.object({ name: z.string() }), { name: 123 });
    expect(fe[0].message).toBe("Must be text.");
  });

  it("type mismatch (expected a number) -> 'Must be a number.'", () => {
    const fe = fieldErrorsFor(z.object({ n: z.number() }), { n: "x" });
    expect(fe[0].message).toBe("Must be a number.");
  });

  it("array min -> 'Please select at least 1.'", () => {
    const fe = fieldErrorsFor(z.object({ docs: z.array(z.string()).min(1) }), { docs: [] });
    expect(fe[0].message).toBe("Please select at least 1.");
  });

  it("array max -> 'Please select no more than 2.'", () => {
    const fe = fieldErrorsFor(z.object({ docs: z.array(z.string()).max(2) }), { docs: ["a", "b", "c"] });
    expect(fe[0].message).toBe("Please select no more than 2.");
  });

  it("number too big (inclusive) -> 'Must be N or less.'", () => {
    const fe = fieldErrorsFor(z.object({ n: z.number().max(10) }), { n: 20 });
    expect(fe[0].message).toBe("Must be 10 or less.");
  });
})

describe("humanize — bigint too_small (zod emits 'Number must be ...')", () => {
  it("bigint min -> 'Must be N or more.'", () => {
    const fe = fieldErrorsFor(z.object({ n: z.bigint().min(1n) }), { n: 0n });
    expect(fe[0].message).toBe("Must be 1 or more.");
  });
})
