import { ZodError } from "zod";

/**
 * Structural ZodError check. `instanceof ZodError` is unreliable across a
 * pnpm/monorepo when a service's compiled code and this package resolve the
 * zod class through different module realms — the validation error then leaks
 * as a raw 500. Detecting by shape (name + issues[]) is realm-independent and a
 * strict superset of the instanceof check, so it can only ever catch MORE
 * genuine ZodErrors, never fewer.
 */
export function isZodError(err: unknown): err is { issues: ZodIssueLike[] } {
  if (err instanceof ZodError) return true;
  return (
    typeof err === "object" && err !== null &&
    (err as { name?: string }).name === "ZodError" &&
    Array.isArray((err as { issues?: unknown }).issues)
  );
}

/**
 * The parts of a zod issue the envelope reads. Beyond path/message/params the
 * humanizer below also reads the standard discriminant fields zod sets on each
 * issue (code + the per-code params like minimum/options/validation). All are
 * optional so a hand-built or cross-realm issue that omits them still works.
 */
export type ZodIssueLike = {
  path: (string | number)[];
  message: string;
  params?: Record<string, unknown>;
  code?: string;
  type?: string;
  minimum?: number | bigint;
  maximum?: number | bigint;
  inclusive?: boolean;
  options?: readonly unknown[];
  received?: unknown;
  expected?: unknown;
  validation?: unknown;
};

/** One entry of the `fieldErrors` array of the error envelope. */
export type FieldErrorEntry = { field: string; message: string; code?: string };

/**
 * UX: zod's built-in English ("Required", "String must contain at least N
 * character(s)", "Invalid enum value. Expected ...", "Invalid uuid") is
 * developer-facing and leaks to end users of a citizen-facing government app.
 * This rewrites ONLY those default strings into plain, actionable copy.
 *
 * It is deliberately realm-independent (it reads the already-serialised issue,
 * not a live zod instance, so the cross-realm problem noted on isZodError does
 * not apply) and strictly conservative: a message is replaced only when it
 * exactly matches zod's default phrasing for that issue code. Any custom
 * message — a `.refine()` message, a `{ message: ... }` / `errorMap` override,
 * or a field tagged with params.code for the web en/hi copy layer — never
 * matches a default pattern, so it is passed through untouched.
 */
const DEFAULT_PATTERNS = {
  too_small_string_1: /^String must contain at least 1 character\(s\)$/,
  too_small_string_n: /^String must contain at least (\d+) character\(s\)$/,
  too_big_string_n: /^String must contain at most (\d+) character\(s\)$/,
  too_small_array_n: /^Array must contain at least (\d+) element\(s\)$/,
  too_big_array_n: /^Array must contain at most (\d+) element\(s\)$/,
  too_small_number: /^Number must be greater than (or equal to )?-?\d+(\.\d+)?$/,
  too_big_number: /^Number must be less than (or equal to )?-?\d+(\.\d+)?$/,
  invalid_enum: /^Invalid enum value\. Expected .+, received /,
  invalid_string: /^Invalid (uuid|email|url|datetime|cuid|cuid2|ulid|ip|date|time)$/i,
};

function humanizeZodMessage(issue: ZodIssueLike): string {
  const msg = issue.message;
  switch (issue.code) {
    case "invalid_type": {
      // zod emits "Required" when the value is missing.
      if (msg === "Required") return "This field is required.";
      // zod default for a type mismatch is `Expected ${expected}, received ${received}` — jargon to a user.
      if (/^Expected .+, received .+$/.test(msg)) {
        const friendly: Record<string, string> = {
          string: "text", number: "a number", integer: "a whole number",
          boolean: "a true/false value", array: "a list", object: "a set of fields", date: "a date",
        };
        const exp = typeof issue.expected === "string" ? friendly[issue.expected] : undefined;
        return exp ? `Must be ${exp}.` : "Is not the expected type.";
      }
      return msg;
    }
    case "too_small": {
      if (issue.type === "string") {
        if (DEFAULT_PATTERNS.too_small_string_1.test(msg)) return "This field cannot be empty.";
        const m = DEFAULT_PATTERNS.too_small_string_n.exec(msg);
        if (m) return `Must be at least ${m[1]} characters long.`;
      } else if (issue.type === "array") {
        const m = DEFAULT_PATTERNS.too_small_array_n.exec(msg);
        if (m) return `Please select at least ${m[1]}.`;
      } else if (issue.type === "number" || issue.type === "bigint") {
        if (DEFAULT_PATTERNS.too_small_number.test(msg)) {
          return issue.inclusive ? `Must be ${issue.minimum} or more.` : `Must be greater than ${issue.minimum}.`;
        }
      }
      return msg;
    }
    case "too_big": {
      if (issue.type === "string") {
        const m = DEFAULT_PATTERNS.too_big_string_n.exec(msg);
        if (m) return `Must be ${m[1]} characters or fewer.`;
      } else if (issue.type === "array") {
        const m = DEFAULT_PATTERNS.too_big_array_n.exec(msg);
        if (m) return `Please select no more than ${m[1]}.`;
      } else if (issue.type === "number") {
        if (DEFAULT_PATTERNS.too_big_number.test(msg)) {
          return issue.inclusive ? `Must be ${issue.maximum} or less.` : `Must be less than ${issue.maximum}.`;
        }
      }
      return msg;
    }
    case "invalid_enum_value": {
      if (DEFAULT_PATTERNS.invalid_enum.test(msg) && Array.isArray(issue.options) && issue.options.length > 0) {
        return `Must be one of: ${issue.options.join(", ")}.`;
      }
      return msg;
    }
    case "invalid_string": {
      if (!DEFAULT_PATTERNS.invalid_string.test(msg)) return msg;
      switch (issue.validation) {
        case "uuid": return "Must be a valid identifier.";
        case "email": return "Must be a valid email address.";
        case "url": return "Must be a valid web address.";
        case "datetime": return "Must be a valid date and time.";
        default: return "Is not in the expected format.";
      }
    }
    default:
      return msg;
  }
}

/**
 * UAT T-EDGE bundle 21: zod issues -> `fieldErrors`. A validator in validators.ts tags its
 * issue with a stable field code (params.code, e.g. DATE_INVALID, AADHAAR_INVALID); it is
 * passed through as `code` so the web error layer can show en/hi copy instead of the raw
 * zod wording. Issues without a code keep the {field, message} shape, with zod's default
 * English humanized into plain user-facing copy (humanizeZodMessage).
 */
export function zodFieldErrors(issues: readonly ZodIssueLike[]): FieldErrorEntry[] {
  return issues.map((i) => {
    const code = i.params && typeof i.params.code === "string" ? i.params.code : undefined;
    const message = humanizeZodMessage(i);
    return code ? { field: i.path.join("."), message, code } : { field: i.path.join("."), message };
  });
}

/**
 * Top-level, human summary for a VALIDATION_FAILED envelope. The per-field detail
 * lives in `fieldErrors`; this is the single line a client without field-level UI
 * (or a toast) shows. Count-aware so it reads naturally.
 */
export function summarizeValidation(fieldErrors: readonly FieldErrorEntry[]): string {
  const n = fieldErrors.length;
  if (n === 0) return "Please check your input and try again.";
  if (n === 1) return "Please correct the highlighted field and try again.";
  return `Please correct the ${n} highlighted fields and try again.`;
}

export type HttpErrorLike = {
  status: number;
  code: string;
  message: string;
  /** Optional per-field messages (same shape as a validation failure). */
  fieldErrors?: FieldErrorEntry[];
  /** Optional structured extra fields merged into the body (e.g. who already decided a task). */
  details?: Record<string, unknown>;
};

export function isHttpError(err: unknown): err is HttpErrorLike {
  if (typeof err !== "object" || err === null) return false;
  // @fastify/rate-limit surfaces statusCode instead of status — normalise so the
  // error handler returns 429 rather than falling through to the generic 500 path.
  if ("statusCode" in err && !("status" in err)) {
    (err as Record<string, unknown>).status = (err as { statusCode: number }).statusCode;
    if (!("code" in err)) (err as Record<string, unknown>).code = "RATE_LIMITED";
  }
  return "status" in err && "code" in err;
}

type FastifyLikeRequest = { id: string; headers: Record<string, unknown>; log: { error: (obj: unknown, msg: string) => void } };
type FastifyLikeReply = { code: (n: number) => { send: (body: unknown) => void } };

/** Uniform Fastify error envelope — use at app or plugin level. */
export function createFastifyErrorHandler(getHttpError?: (err: unknown) => HttpErrorLike | null) {
  return function errorHandler(err: unknown, req: FastifyLikeRequest, reply: FastifyLikeReply): void {
    const correlationId = (req.headers["x-correlation-id"] as string) ?? req.id;
    if (isZodError(err)) {
      const fieldErrors = zodFieldErrors(err.issues);
      void reply.code(400).send({
        code: "VALIDATION_FAILED",
        message: summarizeValidation(fieldErrors),
        correlationId,
        retryable: false,
        fieldErrors,
      });
      return;
    }
    // Catch JSON parse errors (malformed request body) — Fastify throws SyntaxError
    if (err instanceof SyntaxError && "statusCode" in err) {
      void reply.code(400).send({
        code: "MALFORMED_BODY",
        message: "The request body could not be parsed. Please send valid JSON.",
        correlationId,
        retryable: false,
      });
      return;
    }
    const http = getHttpError?.(err);
    if (http) {
      void reply.code(http.status).send({
        ...(http.details && typeof http.details === "object" ? http.details : {}),
        code: http.code, message: http.message, correlationId, retryable: false,
        ...(Array.isArray(http.fieldErrors) && http.fieldErrors.length > 0 ? { fieldErrors: http.fieldErrors } : {}),
      });
      return;
    }
    req.log.error({ err }, "unhandled error");
    void reply.code(500).send({ code: "INTERNAL", message: "internal error", correlationId, retryable: true });
  };
}
