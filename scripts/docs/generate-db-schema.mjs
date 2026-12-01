#!/usr/bin/env node
/**
 * Generates docs/DATABASE-SCHEMA.md from source of truth (no new deps).
 *
 * Sources:
 *   - services/*-service dirs           -> service inventory
 *   - ecosystem.config.js               -> svc()/worker() entries: port, DB role, DB name (civitas_<x>)
 *   - services/<svc>/src/index.ts       -> fallback port (process.env.PORT ?? N)
 *   - services/<svc>/migrations/*.sql   -> migration file counts
 *   - services/<svc>/src/**\/*.ts       -> Drizzle `pgSchema("x")` + `<schemaVar>.table("name", {...})`
 *                                         / `pgTable("name", {...})`; column names counted per table
 *   - docs/DATABASE-SCHEMA.curated.md   -> hand-maintained prose, appended verbatim (optional)
 *
 * Run:  node scripts/docs/generate-db-schema.mjs > docs/DATABASE-SCHEMA.md
 * Nothing is invented: tables are emitted only when matched in source. Column NAMES are not
 * listed (only counts) - the migrations under services/<svc>/migrations are the DDL truth.
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..");
const SERVICES_DIR = join(ROOT, "services");

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "dist") continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith(".ts") && !e.name.endsWith(".d.ts") && !/\.(test|spec)\.ts$/.test(e.name)) out.push(p);
  }
  return out;
}

function stripComments(s) {
  return s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

/** Returns the balanced `{...}` body starting at the first "{" at/after idx, or null. */
function balanced(src, idx) {
  const start = src.indexOf("{", idx);
  if (start < 0) return null;
  let depth = 0;
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return src.slice(start + 1, i);
  }
  return null;
}

/** Count top-level column entries: `key: fn("col"` at brace depth 0 of the body. */
function countColumns(body) {
  let depth = 0, paren = 0, line = "", n = 0;
  const lines = [];
  for (const c of body) {
    if (c === "{" ) depth++;
    if (c === "(" ) paren++;
    if (c === ")" ) paren--;
    if (c === "}" ) depth--;
    line += c;
    if (c === "\n" && depth === 0 && paren === 0) { lines.push(line); line = ""; }
  }
  lines.push(line);
  for (const l of lines) if (/^\s*[A-Za-z_$][\w$]*\s*:\s*[\w$.]+\(\s*["'`][\w]+["'`]/.test(l)) n++;
  return n;
}

// ── ecosystem.config.js ─────────────────────────────────────────────────────
const eco = readFileSync(join(ROOT, "ecosystem.config.js"), "utf8");
const ecoSvc = new Map(); // name -> {port, role, db}
for (const m of eco.matchAll(/\bsvc\(\s*"([\w-]+)"\s*,\s*(\d+)\s*,\s*"(\w+)"\s*,\s*"(civitas_\w+)"/g))
  ecoSvc.set(m[1], { port: Number(m[2]), role: m[3], db: m[4], via: "svc" });
for (const m of eco.matchAll(/\bworker\(\s*"([\w-]+)"\s*,\s*"(\w+)"\s*,\s*"(civitas_\w+)"/g)) {
  const e = ecoSvc.get(m[1]) ?? { port: null, role: m[2], db: m[3], via: "worker" };
  ecoSvc.set(m[1], e);
}

// ── services ────────────────────────────────────────────────────────────────
const svcNames = readdirSync(SERVICES_DIR, { withFileTypes: true })
  .filter((d) => d.isDirectory() && d.name.endsWith("-service"))
  .map((d) => d.name.replace(/-service$/, ""))
  .sort();

const rows = [];
let totalTables = 0, totalMig = 0;
for (const name of svcNames) {
  const dir = join(SERVICES_DIR, `${name}-service`);
  const eEntry = ecoSvc.get(name);
  let port = eEntry?.port ?? null, portSrc = port ? "ecosystem.config.js" : "";
  if (!port) {
    const idx = join(dir, "src", "index.ts");
    if (existsSync(idx)) {
      const m = readFileSync(idx, "utf8").match(/process\.env\.PORT\s*\?\?\s*(\d+)/);
      if (m) { port = Number(m[1]); portSrc = `src/index.ts default`; }
    }
  }
  const migDir = join(dir, "migrations");
  const migs = existsSync(migDir) ? readdirSync(migDir).filter((f) => f.endsWith(".sql")).length : 0;
  totalMig += migs;

  // Drizzle parse
  const files = walk(join(dir, "src"));
  const schemaVars = new Map(); // var -> pg schema name
  const texts = new Map();
  for (const f of files) {
    const t = stripComments(readFileSync(f, "utf8"));
    texts.set(f, t);
    for (const m of t.matchAll(/(?:const|let)\s+([\w$]+)\s*=\s*pgSchema\(\s*["'`](\w+)["'`]\s*\)/g)) schemaVars.set(m[1], m[2]);
  }
  const tables = new Map(); // "schema.table" -> {file, cols}
  let unresolved = 0;
  for (const [f, t] of texts) {
    const rel = relative(dir, f);
    for (const m of t.matchAll(/([\w$]+)\.table\(\s*["'`](\w+)["'`]\s*,/g)) {
      const schema = schemaVars.get(m[1]);
      if (!schema) { unresolved++; continue; }
      const key = `${schema}.${m[2]}`;
      if (tables.has(key)) continue;
      const body = balanced(t, m.index + m[0].length);
      tables.set(key, { file: rel, cols: body ? countColumns(body) : null });
    }
    for (const m of t.matchAll(/\bpgTable\(\s*["'`](\w+)["'`]\s*,/g)) {
      const key = `public.${m[1]}`;
      if (tables.has(key)) continue;
      const body = balanced(t, m.index + m[0].length);
      tables.set(key, { file: rel, cols: body ? countColumns(body) : null });
    }
  }
  totalTables += tables.size;
  const hasDbDecl = Boolean(eEntry);
  rows.push({ name, port, portSrc, db: eEntry?.db ?? null, role: eEntry?.role ?? null, via: eEntry?.via ?? null, migs, tables, unresolved, hasDbDecl, hasMigDir: existsSync(migDir) });
}

const owners = rows.filter((r) => r.db);
const nonOwners = rows.filter((r) => !r.db);
let sha = "unknown", date = new Date().toISOString().slice(0, 10);
try { sha = execSync("git rev-parse --short HEAD", { cwd: ROOT }).toString().trim(); } catch {}
const curatedPath = join(ROOT, "docs", "DATABASE-SCHEMA.curated.md");
const curated = existsSync(curatedPath) ? readFileSync(curatedPath, "utf8").trimEnd() : "";

let o = `---
title: "CivitasOne Suite — Database Schema"
doc_type: reference
status: draft
owner: Platform Docs
segments: []
version: 0.2.0
last_updated: ${date}
grounded_in:
  - ecosystem.config.js
  - services/*/src/**/*.ts (Drizzle pgSchema / .table declarations)
  - services/*/migrations/*.sql
  - scripts/docs/generate-db-schema.mjs
  - packages/outbox/src/index.ts
---

# CivitasOne Suite — Database Schema

> **Auto-generated** by \`scripts/docs/generate-db-schema.mjs\` from origin/main @ \`${sha}\`. Do not hand-edit Parts 1–2; edit \`docs/DATABASE-SCHEMA.curated.md\` for Part 3 prose and re-run \`node scripts/docs/generate-db-schema.mjs > docs/DATABASE-SCHEMA.md\`.
>
> PostgreSQL 16 · Drizzle ORM · database-per-service. **${owners.length} service databases** named \`civitas_<service>\` across **${rows.length} service directories**; ${nonOwners.map((r) => `\`${r.name}\``).join(", ") || "none"} declare${nonOwners.length === 1 ? "s" : ""} no database. ${totalTables} Drizzle tables parsed; ${totalMig} migration files.

---

## 1. Database Inventory

Derived from \`ecosystem.config.js\` (\`svc(name, port, role, db)\` / \`worker(name, role, db)\` entries). A service is listed as owning a DB when ecosystem.config.js declares a \`civitas_*\` database for it.

| # | Service | Port | Database | DB role | Drizzle tables | Migrations |
|---|---|---|---|---|---|---|
`;
owners.forEach((r, i) => {
  o += `| ${i + 1} | ${r.name} | ${r.port ?? "⚠ unknown"}${r.portSrc === "src/index.ts default" ? " (default in src/index.ts)" : ""} | \`${r.db}\` | \`${r.role}\` | ${r.tables.size} | ${r.migs} |\n`;
});
o += `\n### Services with no database

| Service | Port | Evidence | Drizzle tables | Migrations |
|---|---|---|---|---|
`;
for (const r of nonOwners) {
  o += `| ${r.name} | ${r.port ?? "—"} | no \`svc()\`/\`worker()\` DB entry in ecosystem.config.js; ${r.hasMigDir ? "has a migrations dir" : "no migrations dir"} | ${r.tables.size} | ${r.migs} |\n`;
}
o += `
⚠ ASSUMPTION: "no database" means ecosystem.config.js declares none and no migrations exist. \`queue\` is described in earlier revisions as an embedded library; this generator only verifies the absence of a DB declaration, not its runtime topology.

Every service database additionally carries the infrastructure schemas \`_outbox\` and \`_inbox\` (see Part 3, "Common infra tables"); those are created by SQL migrations, not Drizzle table declarations, and are **not** counted in the Drizzle table totals above.

---

## 2. Table Catalogue (parsed from Drizzle schema)

Each table below was matched as \`<pgSchema var>.table("name", {...})\` or \`pgTable("name", ...)\` in the service's \`src/\`. "Cols" is the count of column declarations parsed (column names/types: see the source file). Where a table is also created or altered by SQL migrations, the migrations in \`services/<svc>/migrations/\` remain the DDL authority; Drizzle declarations can lag or lead them (⚠ ASSUMPTION: no automated drift check was run by this generator).

`;
for (const r of rows) {
  if (r.tables.size === 0) {
    o += `### ${r.name}${r.db ? ` — \`${r.db}\`` : ""}\n\nNo Drizzle table declarations parsed.${r.unresolved ? ` (${r.unresolved} \`.table(\` call(s) with an unresolved schema variable skipped.)` : ""}\n\n`;
    continue;
  }
  const bySchema = new Map();
  for (const [k, v] of r.tables) {
    const [s, t] = [k.slice(0, k.indexOf(".")), k.slice(k.indexOf(".") + 1)];
    if (!bySchema.has(s)) bySchema.set(s, []);
    bySchema.get(s).push({ t, ...v });
  }
  o += `### ${r.name}${r.db ? ` — \`${r.db}\`` : ""}\n\n${r.tables.size} tables in ${bySchema.size} schema(s): ${[...bySchema.keys()].sort().map((s) => `\`${s}\``).join(", ")}.${r.unresolved ? ` ⚠ ${r.unresolved} \`.table(\` call(s) with an unresolved schema variable skipped.` : ""}\n\n| Schema.table | Cols | Source |\n|---|---|---|\n`;
  for (const s of [...bySchema.keys()].sort())
    for (const x of bySchema.get(s).sort((a, b) => a.t.localeCompare(b.t)))
      o += `| \`${s}.${x.t}\` | ${x.cols ?? "?"} | \`${x.file}\` |\n`;
  o += "\n";
}
o += `---\n\n`;
if (curated) {
  o += `## 3. Hand-maintained reference (curated prose)\n\n> ⚠ ASSUMPTION: Part 3 is hand-written prose carried forward from v0.1.0 (kept in \`docs/DATABASE-SCHEMA.curated.md\`). It was NOT regenerated and may lag the source; where it conflicts with Parts 1–2 (e.g. database/service counts), Parts 1–2 win. In particular, v0.1.0's statement that \`gateway\` owns no database is superseded: ecosystem.config.js declares \`civitas_gateway\` and \`services/gateway-service/migrations\` exists.\n\n${curated}\n`;
}
process.stdout.write(o);
process.stderr.write(`✓ ${owners.length} DBs / ${rows.length} services / ${totalTables} tables / ${totalMig} migrations\n`);
