/**
 * Government Integration adapters — Aadhaar eKYC, GSTN, NIC/NICSI, UMANG, BBPS, DigiLocker.
 *
 * DEF-17: these adapters used to return a hard-coded "verified" answer whenever the API key env var was merely
 * SET, without calling any provider. They now FAIL CLOSED:
 *   - no `<P>_API_KEY`                          -> 503 NOT_CONFIGURED
 *   - live mode (default) and no `<P>_API_URL`  -> 503 NOT_CONFIGURED (a key alone is never enough)
 *   - provider call fails / times out / non-2xx -> 502 PROVIDER_ERROR (never a success)
 *   - success is reported ONLY from the provider's own response (`verified`/`valid` must be literally `true`),
 *     labelled `mode: "live"`, `providerCall: true`.
 * Sandbox: `GOV_ADAPTER_MODE=sandbox` (refused when NODE_ENV=production) returns a clearly LABELLED stub
 * (`mode: "sandbox"`, `sandbox: true`, `providerCall: false`, `verified: false`, no fabricated identity data,
 * no fabricated IRN / e-way bill numbers) so no downstream consumer can mistake it for a verification.
 */
import type { FastifyInstance, FastifyReply } from "fastify";
import { z, ZodError } from "zod";
import { randomUUID } from "node:crypto";
import { resolveContext, requireRole, HttpError } from "../../shared/context.js";
import { requireStepUp } from "../../shared/step-up.js";

const ADMIN = ["identity_admin", "super_admin", "platform_admin"];
const TIMEOUT_MS = 8000;

type Provider = "UIDAI" | "GSTN" | "NIC" | "UMANG" | "BBPS" | "DIGILOCKER";
const KEY_ENV: Record<Provider, string> = { UIDAI: "UIDAI_API_KEY", GSTN: "GSTN_API_KEY", NIC: "NIC_API_KEY", UMANG: "UMANG_API_KEY", BBPS: "BBPS_API_KEY", DIGILOCKER: "DIGILOCKER_CLIENT_ID" };
const URL_ENV: Record<Provider, string> = { UIDAI: "UIDAI_API_URL", GSTN: "GSTN_API_URL", NIC: "NIC_API_URL", UMANG: "UMANG_API_URL", BBPS: "BBPS_API_URL", DIGILOCKER: "DIGILOCKER_API_URL" };

export function sandboxMode(): boolean {
  // Fail-safe: sandbox only when NODE_ENV is EXPLICITLY a non-production value (unset/empty/production => refused).
  const env = process.env.NODE_ENV?.trim();
  return process.env.GOV_ADAPTER_MODE === "sandbox" && !!env && env !== "production";
}

type Call = {
  provider: Provider; label: string; path: string; method?: "GET" | "POST"; body?: unknown;
  /** success status to return on a live success */
  okStatus?: number;
  /** map the provider JSON to the response data; MUST derive any verified/valid flag from the provider payload only */
  map: (providerJson: Record<string, unknown>) => Record<string, unknown>;
  /** labelled, never-verified sandbox payload */
  sandbox: Record<string, unknown>;
};

/** Run one adapter call under the fail-closed policy above. */
async function gov(reply: FastifyReply, c: Call) {
  if (!process.env[KEY_ENV[c.provider]]) {
    return reply.code(503).send({ code: "NOT_CONFIGURED", message: `${c.label} not configured (${KEY_ENV[c.provider]} missing)` });
  }
  if (sandboxMode()) {
    return reply.code(200).send({ data: { ...c.sandbox, mode: "sandbox", sandbox: true, providerCall: false, verified: false } });
  }
  const base = process.env[URL_ENV[c.provider]];
  if (!base) {
    return reply.code(503).send({ code: "NOT_CONFIGURED", message: `${c.label} not configured (${URL_ENV[c.provider]} missing)` });
  }
  let json: Record<string, unknown>;
  try {
    const res = await fetch(new URL(c.path, base), {
      method: c.method ?? "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${process.env[KEY_ENV[c.provider]]}` },
      ...(c.method === "GET" ? {} : { body: JSON.stringify(c.body ?? {}) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return reply.code(502).send({ code: "PROVIDER_ERROR", message: `${c.label} provider returned ${res.status}` });
    const parsed: unknown = await res.json();
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("non-object provider response");
    json = parsed as Record<string, unknown>;
  } catch {
    return reply.code(502).send({ code: "PROVIDER_ERROR", message: `${c.label} provider call failed` });
  }
  return reply.code(c.okStatus ?? 200).send({ data: { ...c.map(json), mode: "live", sandbox: false, providerCall: true } });
}

const isTrue = (v: unknown): boolean => v === true;
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

export async function govIntegrationRoutes(app: FastifyInstance): Promise<void> {
  // Aadhaar eKYC (UIDAI OTP-based verification)
  app.post("/identity/gov/aadhaar/otp-init", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, ADMIN);
    const body = z.object({ aadhaarNumber: z.string().regex(/^\d{12}$/) }).parse(req.body);
    const txnId = randomUUID();
    return gov(reply, {
      provider: "UIDAI", label: "Aadhaar eKYC", path: "/otp/init", body: { aadhaarNumber: body.aadhaarNumber, txnId }, okStatus: 202,
      map: (j) => ({ txnId: str(j.txnId) ?? txnId, status: str(j.status) ?? "otp_sent" }),
      sandbox: { txnId, status: "sandbox_not_sent" },
    });
  });

  app.post("/identity/gov/aadhaar/otp-verify", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, ADMIN);
    const body = z.object({ txnId: z.string().uuid(), otp: z.string().length(6) }).parse(req.body);
    await requireStepUp(req, ctx);
    return gov(reply, {
      provider: "UIDAI", label: "Aadhaar eKYC", path: "/otp/verify", body,
      map: (j) => ({ txnId: body.txnId, verified: isTrue(j.verified), name: str(j.name), dob: str(j.dob) }),
      sandbox: { txnId: body.txnId },
    });
  });

  // GSTN e-Invoice / e-Way Bill
  app.post("/identity/gov/gstn/generate-irn", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, ADMIN);
    const body = z.object({ invoiceId: z.string().uuid(), gstin: z.string().length(15) }).parse(req.body);
    await requireStepUp(req, ctx);
    return gov(reply, {
      provider: "GSTN", label: "GSTN", path: "/einvoice/irn", body, okStatus: 202,
      map: (j) => ({ invoiceId: body.invoiceId, irn: str(j.irn), status: str(j.irn) ? "generated" : (str(j.status) ?? "pending") }),
      sandbox: { invoiceId: body.invoiceId, irn: null, status: "sandbox_not_submitted" },
    });
  });

  app.post("/identity/gov/gstn/generate-eway", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, ADMIN);
    const body = z.object({ invoiceId: z.string().uuid(), transporterId: z.string(), vehicleNo: z.string() }).parse(req.body);
    await requireStepUp(req, ctx);
    return gov(reply, {
      provider: "GSTN", label: "GSTN", path: "/ewaybill/generate", body, okStatus: 202,
      map: (j) => ({ invoiceId: body.invoiceId, ewayBillNo: str(j.ewayBillNo), validUntil: str(j.validUntil) }),
      sandbox: { invoiceId: body.invoiceId, ewayBillNo: null, validUntil: null },
    });
  });

  app.get("/identity/gov/gstn/verify/:gstin", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, ADMIN);
    const { gstin } = z.object({ gstin: z.string().length(15) }).parse(req.params);
    return gov(reply, {
      provider: "GSTN", label: "GSTN", path: `/taxpayer/${encodeURIComponent(gstin)}`, method: "GET",
      map: (j) => ({ gstin, verified: str(j.status) === "active" || isTrue(j.verified), tradeName: str(j.tradeName), status: str(j.status) }),
      sandbox: { gstin, tradeName: null, status: "unknown" },
    });
  });

  // NIC/NICSI shared APIs
  app.post("/identity/gov/nic/validate-pan", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, ADMIN);
    const body = z.object({ pan: z.string().regex(/^[A-Z]{5}\d{4}[A-Z]$/) }).parse(req.body);
    return gov(reply, {
      provider: "NIC", label: "NIC API", path: "/pan/validate", body,
      map: (j) => ({ pan: body.pan, valid: isTrue(j.valid), verified: isTrue(j.valid), name: str(j.name) }),
      sandbox: { pan: body.pan, valid: false },
    });
  });

  // UMANG integration (unified mobile services)
  app.post("/identity/gov/umang/service-request", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, ADMIN);
    const body = z.object({ serviceId: z.string(), userId: z.string().uuid(), params: z.record(z.unknown()).default({}) }).parse(req.body);
    return gov(reply, {
      provider: "UMANG", label: "UMANG", path: "/service-request", body, okStatus: 202,
      map: (j) => ({ requestId: str(j.requestId), serviceId: body.serviceId, status: str(j.status) ?? "submitted" }),
      sandbox: { requestId: null, serviceId: body.serviceId, status: "sandbox_not_submitted" },
    });
  });

  // Bharat BillPay
  app.post("/identity/gov/bbps/fetch-billers", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, ADMIN);
    const body = z.object({ category: z.string().min(1) }).parse(req.body);
    return gov(reply, {
      provider: "BBPS", label: "BBPS", path: "/billers", body,
      map: (j) => ({ billers: Array.isArray(j.billers) ? j.billers : [], category: body.category }),
      sandbox: { billers: [], category: body.category },
    });
  });
  app.post("/identity/gov/bbps/pay-bill", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, ADMIN);
    const body = z.object({ billerId: z.string(), amountMinor: z.number().int().positive(), paymentMode: z.enum(["upi", "netbanking", "card", "wallet"]) }).parse(req.body);
    await requireStepUp(req, ctx);
    return gov(reply, {
      provider: "BBPS", label: "BBPS", path: "/pay", body, okStatus: 202,
      map: (j) => ({ txnId: str(j.txnId), status: str(j.status) ?? "processing" }),
      sandbox: { txnId: null, status: "sandbox_not_submitted" },
    });
  });
  // DigiLocker
  app.post("/identity/gov/digilocker/authorize", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, ADMIN);
    return gov(reply, {
      provider: "DIGILOCKER", label: "DigiLocker", path: "/authorize", body: {},
      map: (j) => ({ authUrl: str(j.authUrl), state: str(j.state) }),
      sandbox: { authUrl: null, state: null },
    });
  });
  app.post("/identity/gov/digilocker/pull-document", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, ADMIN);
    const body = z.object({ accessToken: z.string(), docType: z.enum(["aadhaar", "pan", "driving_license", "voter_id", "passport"]) }).parse(req.body);
    return gov(reply, {
      provider: "DIGILOCKER", label: "DigiLocker", path: "/documents/pull", body,
      map: (j) => ({ docType: body.docType, verified: isTrue(j.verified), uri: str(j.uri) }),
      sandbox: { docType: body.docType, uri: null },
    });
  });
  app.setErrorHandler((err, req, reply) => {
    const cid = (req.headers["x-correlation-id"] as string) ?? req.id;
    if (err instanceof ZodError) return reply.code(400).send({ code: "VALIDATION_FAILED", message: "invalid request", correlationId: cid });
    if (err instanceof HttpError) return reply.code(err.status).send({ code: err.code, message: err.message, correlationId: cid });
    req.log.error({ err }, "unhandled"); return reply.code(500).send({ code: "INTERNAL", message: "internal error", correlationId: cid });
  });
}
