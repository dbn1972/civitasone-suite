/**
 * post-register - server-side loaders (Server Components only).
 *
 * Every loader returns LoaderResult<T> = { data, source } and never throws (src/app/_data/apiClient.ts).
 * Gateway path /api/v1/estab/post-register/... -> estab-service /v1/estab/post-register/... (envelope { data }).
 */
import { fetchJson, type LoaderResult } from "@/app/_data/apiClient";
import type {
  BudgetReport,
  Cadre,
  GroupBy,
  Post,
  PostsPage,
  Proposal,
  ReportData,
  ReportKind,
  Roster,
  RosterDetail,
  StrengthReport,
  VacancyReport,
} from "./types";

const BASE = "/api/v1/estab/post-register";

function obj(x: unknown): Record<string, unknown> | null {
  return x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null;
}

/** The rows of a `{ data: [...] }` envelope or a bare array; null when neither. */
function rows<T>(payload: unknown): T[] | null {
  if (Array.isArray(payload)) return payload as T[];
  const o = obj(payload);
  return o && Array.isArray(o.data) ? (o.data as T[]) : null;
}

/** The record of a `{ data: {...} }` envelope or a bare record; null when neither. */
function record(payload: unknown): Record<string, unknown> | null {
  const o = obj(payload);
  if (!o) return null;
  const inner = obj(o.data);
  return inner ?? o;
}

export function getCadres(): Promise<LoaderResult<Cadre[]>> {
  return fetchJson<unknown, Cadre[]>(`${BASE}/cadres`, [], {
    telemetryKey: "estab.posts.cadres",
    mapResponse: (p) => rows<Cadre>(p),
  });
}

export function getPosts(opts: { cadreId?: string; asOf?: string } = {}): Promise<LoaderResult<PostsPage>> {
  const qs = new URLSearchParams({ limit: "200" });
  if (opts.cadreId) qs.set("cadreId", opts.cadreId);
  if (opts.asOf) qs.set("asOf", opts.asOf);
  return fetchJson<unknown, PostsPage>(
    `${BASE}/posts?${qs.toString()}`,
    { posts: [], total: 0, hasMore: false },
    {
      telemetryKey: "estab.posts.list",
      mapResponse: (p) => {
        const list = rows<Post>(p);
        if (!list) return null;
        const pg = obj(obj(p)?.pagination);
        return {
          posts: list,
          total: typeof pg?.total === "number" ? pg.total : list.length,
          hasMore: pg?.hasMore === true,
        };
      },
    },
  );
}

export function getPost(id: string): Promise<LoaderResult<Post | null>> {
  return fetchJson<unknown, Post | null>(`${BASE}/posts/${encodeURIComponent(id)}`, null, {
    telemetryKey: "estab.posts.detail",
    mapResponse: (p) => {
      const r = record(p);
      return r && typeof r.id === "string" ? (r as unknown as Post) : null;
    },
  });
}

export function getProposals(status?: string): Promise<LoaderResult<Proposal[]>> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : "";
  return fetchJson<unknown, Proposal[]>(`${BASE}/proposals${qs}`, [], {
    telemetryKey: "estab.posts.proposals",
    mapResponse: (p) => rows<Proposal>(p),
  });
}

export function getProposal(id: string): Promise<LoaderResult<Proposal | null>> {
  return fetchJson<unknown, Proposal | null>(`${BASE}/proposals/${encodeURIComponent(id)}`, null, {
    telemetryKey: "estab.posts.proposal",
    mapResponse: (p) => {
      const r = record(p);
      return r && typeof r.id === "string" ? (r as unknown as Proposal) : null;
    },
  });
}

const EMPTY_REPORT: Record<ReportKind, (asOf: string, groupBy: GroupBy) => ReportData> = {
  strength: (asOf, groupBy) => ({ asOf, groupBy, rows: [], totalSanctioned: 0 }) as StrengthReport,
  vacancies: (asOf, groupBy) =>
    ({ asOf, groupBy, rows: [], totals: { sanctioned: 0, filled: 0, vacant: 0, excess: 0, unreportedLines: 0 } }) as VacancyReport,
  budget: (asOf, groupBy) => ({ asOf, groupBy, rows: [], totalPaise: "0" }) as BudgetReport,
};

export function getReport(kind: ReportKind, asOf: string, groupBy: GroupBy): Promise<LoaderResult<ReportData>> {
  const qs = new URLSearchParams({ asOf, groupBy });
  return fetchJson<unknown, ReportData>(`${BASE}/${kind}?${qs.toString()}`, EMPTY_REPORT[kind](asOf, groupBy), {
    telemetryKey: `estab.posts.report.${kind}`,
    mapResponse: (p) => {
      const r = record(p);
      return r && Array.isArray(r.rows) ? (r as unknown as ReportData) : null;
    },
  });
}

export function getRosters(): Promise<LoaderResult<Roster[]>> {
  return fetchJson<unknown, Roster[]>(`${BASE}/rosters`, [], {
    telemetryKey: "estab.posts.rosters",
    mapResponse: (p) => rows<Roster>(p),
  });
}

export function getRoster(id: string): Promise<LoaderResult<RosterDetail | null>> {
  return fetchJson<unknown, RosterDetail | null>(`${BASE}/rosters/${encodeURIComponent(id)}`, null, {
    telemetryKey: "estab.posts.roster",
    mapResponse: (p) => {
      const r = record(p);
      return r && obj(r.roster) && Array.isArray(r.points) ? (r as unknown as RosterDetail) : null;
    },
  });
}
