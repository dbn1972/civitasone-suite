import type { FastifyInstance } from "fastify";
import { ZodError } from "zod";
import { z } from "zod";
import { hasAnyRole } from "@civitasone/auth";
import { resolveContext, requireSuperAdmin, requireRole, TENANT_ADMIN_ROLES, HttpError } from "../../shared/context.js";
import * as queries from "./queries.js";
import { computeProductionReadiness } from "./readiness.js";
import { getOperationsSnapshot } from "./operations.js";
import { getSaDashboardSnapshot } from "./sa-dashboard.js";
import { DEFAULT_SERVICES } from "./domain.js";

const serviceParam = z.object({ service: z.string().min(1) });

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/admin/health", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, [...TENANT_ADMIN_ROLES]);
    return reply.send(await queries.getAggregateHealth());
  });

  // GAP2-TENANT-ADMIN-READINESS-07: readiness is computed from the live
  // per-service health rollup (not a frozen 100/true constant); a null result
  // means it cannot be computed at runtime, which the web renders as its honest
  // "not available" state.
  // GAP2-TENANT-ADMIN-READINESS-08: this route is consumed by the tenant-admin
  // dashboard and readiness page (role `tenant_admin`), so it must be gated to
  // TENANT_ADMIN_ROLES — consistent with GET /v1/admin/health above. Under the
  // previous requireSuperAdmin gate a tenant_admin got 403, which flipped the
  // whole dashboard loader to source:"error" and blanked the home KPIs.
  app.get("/v1/admin/health/readiness", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, [...TENANT_ADMIN_ROLES]);
    const readiness = await computeProductionReadiness();
    if (!readiness) {
      return reply.send({ available: false, checkedAt: new Date().toISOString() });
    }
    // B28 / HIGH-3: the per-gate engineering detail is platform-only; tenant roles get the overall score.
    if (!hasAnyRole(ctx, ["platform_admin", "super_admin"])) {
      return reply.send({ overall: readiness.overall, checkedAt: readiness.checkedAt });
    }
    return reply.send(readiness);
  });

  app.get("/v1/admin/operations", async (req, reply) => {
    const ctx = resolveContext(req);
    requireSuperAdmin(ctx);
    return reply.send(await getOperationsSnapshot());
  });

  // Frontend (apps/web/.../admin/sa-dashboard/page.tsx via getSADashboard())
  // has called this route since it was built; it never existed here, so every
  // request 404'd. Real activeTenants count + metrics reused from the same
  // OperationsSnapshot as /v1/admin/operations above; totalUsers is an
  // honest `null` — see sa-dashboard.ts's file doc for why no cross-tenant
  // user count exists anywhere in this codebase to source it from.
  app.get("/v1/admin/sa-dashboard", async (req, reply) => {
    const ctx = resolveContext(req);
    requireSuperAdmin(ctx);
    return reply.send(await getSaDashboardSnapshot());
  });

  // GAP-ADMIN-TECH-ADMIN-03: the Tech Admin page reads this list. Registered BEFORE
  // /v1/admin/health/:service so "services" is not looked up as a service name.
  app.get("/v1/admin/health/services", async (req, reply) => {
    const ctx = resolveContext(req);
    requireSuperAdmin(ctx);
    const agg = await queries.getAggregateHealth();
    if (!agg) throw new HttpError(503, "UNAVAILABLE", "health snapshot unavailable");
    const data = agg.services.map((s) => ({
      serviceName: s.service,
      port: DEFAULT_SERVICES.find((d) => d.name === s.service)?.port ?? null,
      status: s.status,
      httpStatus: s.httpStatus,
    }));
    return reply.send({ data, checkedAt: agg.checkedAt });
  });

  app.get("/v1/admin/health/:service", async (req, reply) => {
    const ctx = resolveContext(req);
    requireSuperAdmin(ctx);
    const { service } = serviceParam.parse(req.params);
    const result = await queries.getServiceHealth(service);
    if (!result) throw new HttpError(404, "NOT_FOUND", "service not in registry");
    return reply.send(result);
  });

  app.get("/v1/admin/queue-metrics", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, [...TENANT_ADMIN_ROLES]);
    // Return queue metrics from env/config — actual SQS metrics come from CloudWatch/Prometheus
    return reply.send({
      driver: process.env.QUEUE_DRIVER ?? "memory",
      visibilityTimeout: Number(process.env.SQS_VISIBILITY_TIMEOUT ?? 60),
      metrics: {
        note: "Real-time queue depth available at /metrics (Prometheus scrape) and Grafana dashboards",
        prometheusEndpoint: "/metrics",
        grafanaDashboard: "/grafana/d/queue-overview",
      },
    });
  });

  app.setErrorHandler((err, req, reply) => {
    const correlationId = (req.headers["x-correlation-id"] as string) ?? req.id;
    if (err instanceof ZodError) {
      return reply.code(400).send({ code: "VALIDATION_FAILED", message: "Please correct the highlighted fields and try again.", correlationId, retryable: false });
    }
    if (err instanceof HttpError) {
      return reply.code(err.status).send({ code: err.code, message: err.message, correlationId, retryable: false });
    }
    req.log.error({ err }, "unhandled error");
    return reply.code(500).send({ code: "INTERNAL", message: "internal error", correlationId, retryable: true });
  });
}
