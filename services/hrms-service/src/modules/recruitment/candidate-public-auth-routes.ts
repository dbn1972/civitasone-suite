import { randomUUID, randomBytes, createHmac, timingSafeEqual } from "node:crypto";
/**
 * Public candidate authentication — passwordless OTP login for the careers portal.
 *
 *   POST /v1/careers/auth/otp-request   send a 6-digit OTP to the candidate's email
 *   POST /v1/careers/auth/otp-verify    verify OTP + return a signed cand_token
 *
 * These routes are public (no HR auth). They use the same OTP table
 * (hrms_candidate_otp_challenges) as the HR-facing OTP flow, but with a
 * separate code path that issues a candidate-scoped signed token instead of
 * an HR session token.
 *
 * Token format: base64url(JSON payload) + "." + HMAC-SHA256 signature
 * Payload: { candidateId, tenantId, email, exp (unix seconds) }
 * Verified by candidate-public-portal-routes.ts on every portal request.
 */
import type { FastifyInstance } from "fastify";
import { z, ZodError } from "zod";
import { eq, and } from "drizzle-orm";
import { runWithTenant } from "@civitasone/db";
import { HttpError } from "../../shared/context.js";
import { scopedRead } from "../../shared/db.js";
import { queue, cache } from "../../shared/infra.js";
import { COMMANDS } from "../../topics.js";
import { hrmsCandidates } from "./candidate-schema.js";
import { generateOtp, verifyOtp, OTP_TTL_SECONDS, MAX_ATTEMPTS, devOtpEchoEnabled } from "./otp-verify.js";
import * as otpRepo from "./otp-verify-repo.js";

/**
 * PRE-EXISTING bug fixed in passing (found while adding the F3 verification
 * smoke test for this file, not part of the sync-write conversion itself):
 * these routes are `config: { public: true }` — no authenticated session, so
 * app.ts's tenant-context hooks (which read `req.ctx.tenantId`, populated by
 * authPlugin) never run and `scopedRead()`'s ambient app.tenant_id GUC stays
 * unset. Against candidate.hrms_candidates / hrms_candidate_otp_challenges
 * (FORCE ROW LEVEL SECURITY, policy `tenant_id = current_setting('app.tenant_id',
 * true)::uuid`), that made EVERY scopedRead() call in this file throw
 * `invalid input syntax for type uuid: ""` as soon as the table held any row
 * at all (empty-table scans never evaluate the RLS predicate, so this was
 * invisible until a second candidate/request hit it) — i.e. the entire
 * careers-portal OTP login was broken against a real RLS-enforcing Postgres
 * from the second candidate onward, in both the old synchronous code and the
 * new async one. Fixed by explicitly establishing the ambient tenant context
 * from the request's OWN `tenantId` (there is no session to source it from —
 * same reasoning as `publishPublicF3Write` below and `commands.ts`'s
 * `submitPublicApplication`), via this helper.
 */
async function scopedReadForTenant<T>(tenantId: string, fn: Parameters<typeof scopedRead<T>>[0]): Promise<T> {
  return runWithTenant(tenantId, () => scopedRead(fn));
}

/**
 * Same ambient-tenant-context problem as `scopedReadForTenant` above, for a
 * WRITE. `db.transaction` (what `scopedRead` wraps) sets the `app.tenant_id`
 * GUC from AsyncLocalStorage — on this public, unauthenticated route that
 * context is never populated by `authPlugin`, so it must be established
 * explicitly from the request's own `tenantId` before opening the
 * transaction, exactly as the read path does.
 */
async function scopedWriteForTenant<T>(tenantId: string, fn: Parameters<typeof scopedRead<T>>[0]): Promise<T> {
  return runWithTenant(tenantId, () => scopedRead(fn));
}

const SYSTEM_ACTOR = "00000000-0000-0000-0000-000000000000";
const CAND_TOKEN_TTL = 7 * 24 * 60 * 60; // 7 days in seconds

// SEC-003: CANDIDATE_JWT_SECRET must be injected from the secret manager in
// any environment other than a genuinely-declared local dev/test process
// (see ecosystem.config.js's CANDIDATE_JWT_SECRET / requireSecret()). The
// string below is a source-visible dev-only fallback -- this is a PUBLIC
// careers-portal route, and before the first SEC-003 fix the fallback was
// also silently used in production (CANDIDATE_JWT_SECRET was never wired
// into ecosystem.config.js/docker-compose/infra/.env, so every real
// deployment that didn't explicitly export it fell back to this same
// hardcoded value). Anyone who reads this open-source-visible repo could
// forge a cand_token for an arbitrary tenantId/candidateId/email -- no OTP
// required -- and read that candidate's application history via
// candidate-public-portal-routes.ts.
//
// FAIL CLOSED BY ALLOW-LIST, NOT DENY-LIST. Only NODE_ENV === "development"
// (a genuinely-declared local dev process) or "test" (vitest/CI, which sets
// this by default) get the convenience fallback below; every other value --
// unset, "staging", "uat", "qa", or anything else that isn't explicitly
// declared dev/test -- refuses to boot without a real secret. The first cut
// of this fix only checked `NODE_ENV === "production"` (a deny-list), which
// left every deployment path that isn't launched with NODE_ENV=production
// via PM2 (staging, UAT, QA, a container started with plain `node`/`docker
// run`, etc.) still silently signing with this same hardcoded literal --
// the original vulnerability, unpatched, everywhere except the one
// explicitly-hardened path. The literal itself is also rotated here (from
// the historic "dev-cand-secret-not-for-production", which shipped
// source-visible in a public commit and could plausibly still be relied on
// by an attacker who read the old source) so the "convenience" dev fallback
// is no longer a value anyone outside this codebase has ever seen used as a
// real signing secret.
//
// NOTE: resolveQrSecret() (modules/id-cards/routes.ts) and IS_PROD's
// `NODE_ENV === "production"` check (ecosystem.config.js) still use the
// deny-list form and carry this identical residual gap. That is a separate,
// pre-existing, broader pattern issue -- tracked, not fixed here, to keep
// this change scoped to SEC-003 (candidate portal tokens).
//
// Evaluated once at module load (not lazily per-call) so the refusal
// happens at startup, not on the first request.
const CAND_SECRET_FALLBACK_ALLOWED_ENVS = new Set(["development", "test"]);

function resolveCandSecret(): string {
  const configured = process.env.CANDIDATE_JWT_SECRET;
  if (configured && configured.length > 0) {
    return configured;
  }
  const nodeEnv = process.env.NODE_ENV;
  if (!CAND_SECRET_FALLBACK_ALLOWED_ENVS.has(nodeEnv ?? "")) {
    throw new Error(
      `SEC: CANDIDATE_JWT_SECRET is required outside a declared development/test ` +
        `environment (NODE_ENV was ${JSON.stringify(nodeEnv ?? null)}). Inject it from the ` +
        `secret manager (do not hardcode). Refusing to start -- the hardcoded fallback is ` +
        `source-visible and would let anyone who can read this repo forge a valid ` +
        `candidate portal token for any tenant.`,
    );
  }
  // SEC: dev/test convenience ONLY. A per-boot random secret is NOT
  // source-visible, so it can't be forged from the repo. Trade-off:
  // cand_tokens don't survive an hrms restart or span instances — inject
  // a real CANDIDATE_JWT_SECRET for durable/multi-instance use.
  return randomBytes(32).toString("hex");
}

const candSigningKey = resolveCandSecret();

export function signCandToken(payload: { candidateId: string; tenantId: string; email: string; exp: number }): string {
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createHmac("sha256", candSigningKey).update(data).digest("base64url");
  return `${data}.${sig}`;
}

export function verifyCandToken(token: string): { candidateId: string; tenantId: string; email: string; exp: number } | null {
  const dot = token.lastIndexOf(".");
  if (dot < 0) return null;
  const data = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = createHmac("sha256", candSigningKey).update(data).digest("base64url");
  try {
    if (!timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  } catch { return null; }
  try {
    const payload = JSON.parse(Buffer.from(data, "base64url").toString());
    if (typeof payload.exp !== "number" || payload.exp < Date.now() / 1000) return null;
    return payload as { candidateId: string; tenantId: string; email: string; exp: number };
  } catch { return null; }
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * These routes are public (`config: { public: true }`) — there is no
 * `resolveContext(req)`/`RequestContext` to hand `publishF3Write`, the same
 * way `recruitment/commands.ts`'s `submitPublicApplication` bypasses it for
 * the (also unauthenticated) public job-application submission. Mirror that
 * precedent: publish the `f3RouteWrite` envelope directly with the SYSTEM
 * actor, using the request's correlation header (falling back to the
 * Fastify request id) as `correlationId`.
 */
async function publishPublicF3Write(
  correlationId: string, op: string, id: string, payload: Record<string, unknown>,
): Promise<void> {
  await queue.publish(COMMANDS.f3RouteWrite, {
    messageId: randomUUID(),
    type: COMMANDS.f3RouteWrite,
    tenantId: payload.tenantId as string,
    actorId: SYSTEM_ACTOR,
    correlationId,
    schemaVersion: "1.0",
    payload: { op, id, ...payload },
  });
}

/** Minimum seconds between OTP requests for the same candidate. */
export const OTP_REQUEST_COOLDOWN_SECONDS = 30;

/**
 * devCode echo gate: requires ALLOW_DEV_OTP_ECHO=true AND a non-production NODE_ENV.
 * Exported for the unit test.
 */
export { devOtpEchoEnabled };

export async function candidatePublicAuthRoutes(app: FastifyInstance): Promise<void> {
  // POST /v1/careers/auth/otp-request
  // Accepts { email, tenantId }. Finds or creates the candidate, issues a 6-digit OTP.
  // In dev mode the OTP is echoed in the response. In prod it would be dispatched
  // via the notification service (external seam — not yet wired).
  app.post("/v1/careers/auth/otp-request", { config: { public: true } }, async (req, reply) => {
    const body = z.object({
      email: z.string().email().max(200),
      tenantId: z.string().uuid(),
    }).parse(req.body);

    const email = normalizeEmail(body.email);
    const tenantId = body.tenantId;

    // Find or create candidate by normalized email.
    const existing = await scopedReadForTenant(tenantId, (tx) =>
      tx.select({ id: hrmsCandidates.id, fullName: hrmsCandidates.fullName })
        .from(hrmsCandidates)
        .where(and(eq(hrmsCandidates.tenantId, tenantId), eq(hrmsCandidates.normalizedEmail, email)))
        .limit(1)
    );

    const isNewCandidate = existing.length === 0;

    // GAP-RECRUITMENT-CAREERS-PORTAL-LOGIN-03 / L6: the code is now really e-mailed, so an unknown address must not
    // be bombable either. Single source of truth per case, same 429 either way (no account enumeration):
    //  - known email: the latest challenge's created_at (DB, below);
    //  - unknown email: no row exists yet (the consumer creates it asynchronously), so an atomic short-lived cache key
    //    stands in until the row exists. Fails open if the store is down.
    if (isNewCandidate) {
      try {
        const n = await cache.incr(`otp-req:${tenantId}:${email}`, OTP_REQUEST_COOLDOWN_SECONDS);
        if (n > 1) {
          void reply.header("retry-after", String(OTP_REQUEST_COOLDOWN_SECONDS));
          throw new HttpError(429, "OTP_COOLDOWN", `a code was sent recently; try again in ${OTP_REQUEST_COOLDOWN_SECONDS}s`);
        }
      } catch (err) {
        if (err instanceof HttpError) throw err;
      }
    }

    // Server-side resend cooldown: the web form's 30s timer is cosmetic on its own.
    if (!isNewCandidate) {
      const latest = await scopedReadForTenant(tenantId, (tx) => otpRepo.findLatestChallengeTx(tx, tenantId, existing[0]!.id, "email"));
      const ageMs = latest ? Date.now() - new Date(latest.createdAt).getTime() : Infinity;
      if (ageMs < OTP_REQUEST_COOLDOWN_SECONDS * 1000) {
        const retryAfter = Math.ceil((OTP_REQUEST_COOLDOWN_SECONDS * 1000 - ageMs) / 1000);
        void reply.header("retry-after", String(retryAfter));
        throw new HttpError(429, "OTP_COOLDOWN", `a code was sent recently; try again in ${retryAfter}s`);
      }
    }
    const candidateId = isNewCandidate ? randomUUID() : existing[0]!.id;

    const code = generateOtp(randomBytes);
    const expiresAt = new Date(Date.now() + OTP_TTL_SECONDS * 1000);
    const challengeId = randomUUID();

    // Async write: create-candidate-if-new + insert the OTP challenge. The
    // code/expiry are generated here (synchronously, so they can be echoed
    // in dev mode below) and forwarded on the payload — the consumer must
    // persist the SAME code that was (or will be) delivered, not a new one.
    const correlationId = (req.headers["x-correlation-id"] as string) ?? req.id;
    await publishPublicF3Write(correlationId, "recruitment_candidate_public_auth_routes__0", challengeId, {
      tenantId, candidateId, isNewCandidate, email, code, expiresAt: expiresAt.toISOString(),
    });

    // The code is e-mailed by the F3 consumer (notification.send, hrms.candidate.login_otp).
    // GAP-RECRUITMENT-CAREERS-PORTAL-LOGIN-03: echoing it in the response is an explicit,
    // opt-in local/E2E convenience -- never implied by NODE_ENV (staging/UAT are not
    // "production" but must not hand a login code to whoever can type an email address).
    const isDev = devOtpEchoEnabled(process.env);
    return reply.code(202).send({
      challengeId,
      candidateId,
      channel: "email",
      expiresIn: OTP_TTL_SECONDS,
      ...(isDev ? { devCode: code } : {}),
    }) as any;
  });

  // POST /v1/careers/auth/otp-verify
  // Accepts { email, code, tenantId }. Verifies the latest OTP challenge and
  // returns a signed cand_token the client stores as an httpOnly cookie.
  app.post("/v1/careers/auth/otp-verify", { config: { public: true } }, async (req, reply) => {
    const body = z.object({
      email: z.string().email().max(200),
      code: z.string().length(6).regex(/^\d{6}$/),
      tenantId: z.string().uuid(),
    }).parse(req.body);

    const email = normalizeEmail(body.email);
    const tenantId = body.tenantId;

    const candidates = await scopedReadForTenant(tenantId, (tx) =>
      tx.select({ id: hrmsCandidates.id, fullName: hrmsCandidates.fullName })
        .from(hrmsCandidates)
        .where(and(eq(hrmsCandidates.tenantId, tenantId), eq(hrmsCandidates.normalizedEmail, email)))
        .limit(1)
    );
    if (candidates.length === 0) throw new HttpError(404, "NOT_FOUND", "no account found for this email");
    const { id: candidateId, fullName } = candidates[0]!;

    // SECURITY: the challenge row is read+checked+conditionally-incremented
    // inside ONE transaction, with the row locked (`FOR UPDATE`) via
    // otpRepo.lockLatestChallenge. This closes a brute-force race on this
    // PUBLIC, unauthenticated careers-portal endpoint: concurrent otp-verify
    // requests against the SAME challenge could each read a stale
    // (pre-increment) `attempts` count and slip past the MAX_ATTEMPTS gate
    // before an earlier failed attempt's increment had landed — the
    // increment used to be a DEFERRED async publish (queue-processed), so
    // the race window could be as wide as the queue's processing lag under
    // load, and trivially widened further by firing many concurrent guesses.
    // Locking the row here forces concurrent requests to serialize: each
    // sees the previous request's already-committed attempts count, so at
    // most MAX_ATTEMPTS guesses can ever be admitted per challenge,
    // regardless of concurrency. A correct code on a fresh challenge still
    // succeeds exactly as before — `attempts` is left untouched on success.
    //
    // CORRECTNESS (not security): this used to select the OLDEST pending
    // challenge (`lockOldestChallenge`), not the newest. otp-request never
    // invalidates a candidate's prior challenge when it issues a new one —
    // it only inserts a new row — so a candidate who requests a second code
    // (e.g. hits "resend") has TWO non-expired, unverified challenges on
    // file. "Oldest" matched the STALE code the candidate no longer has, so
    // submitting the fresh code they actually received failed with a
    // spurious `OTP_INVALID` (and burned one of their 5 attempts) instead of
    // succeeding. Switched to `lockLatestChallenge` — same function the
    // HR-authenticated sibling route already used — which matches the code
    // that was actually delivered. See otp-verify-repo.ts's docstring for
    // the full writeup.
    //
    // Also extends that same lock/transaction to the SUCCESS path: on a
    // valid code, `otpRepo.markVerified` runs synchronously here too (see
    // below), closing a second, independent race — see that call's comment.
    const outcome = await scopedWriteForTenant(tenantId, async (tx) => {
      const challenge = await otpRepo.lockLatestChallenge(tx, tenantId, candidateId, "email");
      if (!challenge) return { kind: "no_challenge" as const };
      if (challenge.attempts >= MAX_ATTEMPTS) return { kind: "locked" as const };
      const result = verifyOtp(challenge, body.code, Date.now());
      if (!result.valid) {
        // Every wrong-code / already-locked-out / expired guess still counts
        // against the lockout budget — matches existing behaviour (and
        // otp-verify-route.test.ts's "rejects once the challenge has hit
        // MAX_ATTEMPTS" case, which asserts incrementAttempts is STILL
        // called on a repeat guess against an already-exhausted challenge).
        // The ONE exception: `already_verified`. That reason means someone
        // ELSE already won the race for this challenge (see markVerified
        // below) — the current request never got a chance to guess right or
        // wrong at all, so charging it an attempt would let concurrent
        // duplicate submissions of the CORRECT code burn through
        // MAX_ATTEMPTS and flip into a spurious 429 MAX_ATTEMPTS instead of
        // a stable 422 already_verified — turning the double-issuance fix
        // into a self-inflicted lockout under exactly the concurrency it was
        // meant to make safe.
        if (result.reason !== "already_verified") {
          await otpRepo.incrementAttempts(tx, tenantId, challenge.id);
        }
        return { kind: "invalid" as const, reason: result.reason, challengeId: challenge.id };
      }
      // SECURITY/CORRECTNESS: mark verified SYNCHRONOUSLY, still holding the
      // row's FOR UPDATE lock, instead of deferring it via a queued async
      // write. Before this, two concurrent otp-verify requests submitting
      // the SAME correct code against the SAME not-yet-verified challenge
      // could each pass `verifyOtp` (it only rejects an already-`verified`
      // challenge) before either write landed, and each independently mint
      // a cand_token below — a double-token-issuance race. Writing
      // `verified = true` here, before the lock releases, forces a second
      // concurrent request to block on the lock, then observe
      // `verified = true` once it acquires it and fail with a normal
      // `already_verified` 422 instead of also succeeding. See
      // otpRepo.markVerified's docstring for the full writeup.
      await otpRepo.markVerified(tx, tenantId, challenge.id, candidateId, "email");
      // SEC-003: return the challenge's OWN tenantId column (read back from
      // the locked DB row), not the outer `tenantId` closure var that came
      // straight from the request body, as the value the token gets minted
      // with. lockLatestChallenge's WHERE clause already filters on
      // `tenantId` so today the two values coincide whenever a row is
      // found — but the signed token should be built from server-verified
      // state, not by re-emitting client input, so a future change to that
      // filter (or a query path that stops requiring an exact tenant match)
      // can't silently start signing an attacker-chosen tenantId into a
      // trusted token again.
      return { kind: "valid" as const, challengeId: challenge.id, tenantId: challenge.tenantId };
    });

    if (outcome.kind === "no_challenge") throw new HttpError(404, "NO_CHALLENGE", "request an OTP first");
    if (outcome.kind === "locked") throw new HttpError(429, "MAX_ATTEMPTS", "too many incorrect attempts; request a new OTP");

    if (outcome.kind === "invalid") {
      throw new HttpError(422, "OTP_INVALID", outcome.reason ?? "invalid code");
    }

    // `challenge.verified` + `candidate.emailVerified` are now set
    // synchronously above, inside the same locked transaction — no async
    // publish needed for this write any more (see the `markVerified` call
    // above). recruitment_candidate_public_auth_routes__2's f3-consumer
    // case is kept (idempotent) for any in-flight messages published by a
    // pre-fix instance during a rolling deploy, but this route no longer
    // emits new ones — same precedent as
    // recruitment_candidate_public_auth_routes__1 / otp_verify_routes__1
    // going unused when their write became synchronous.
    const exp = Math.floor(Date.now() / 1000) + CAND_TOKEN_TTL;
    // SEC-003: outcome.tenantId is the OTP challenge row's own tenantId
    // column (server-verified), not the raw request-body tenantId.
    const token = signCandToken({ candidateId, tenantId: outcome.tenantId, email, exp });

    return reply.code(200).send({ candidateId, name: fullName ?? email.split("@")[0], token });
  });

  app.setErrorHandler(errHandler);
}

function errHandler(err: unknown, req: any, reply: any): void {
  const correlationId = (req.headers["x-correlation-id"] as string) ?? req.id;
  if (err instanceof ZodError) {
    void reply.code(400).send({ code: "VALIDATION_FAILED", message: "invalid request", correlationId, fieldErrors: err.issues.map((i) => ({ field: i.path.join("."), message: i.message })) });
    return;
  }
  if (err instanceof HttpError) {
    void reply.code((err as { status: number }).status).send({ code: (err as { code: string }).code, message: err.message, correlationId });
    return;
  }
  (req as { log: { error: (args: Record<string, unknown>, msg: string) => void } }).log.error({ err }, "candidate auth error");
  void reply.code(500).send({ code: "INTERNAL", message: "internal error", correlationId });
}
