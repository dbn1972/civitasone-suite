#!/usr/bin/env node
/**
 * Regenerates the GENERATED blocks of docs/reference/CONFIGURATION-REFERENCE.md
 * (port + database map, per-process env-var NAMES, top services by env-var surface).
 *
 * Sources: ecosystem.config.js (evaluated with NODE_ENV=development so it does not
 * throw on unset prod secrets), services/<svc>/src/**\/*.ts (process.env.NAME sweep,
 * tests excluded), services/<svc>/.env.example (presence).
 *
 * SAFETY: emits env-var NAMES only. Env VALUES are never read into the output; the DB
 * DSN is reduced to role + database name (the password segment is dropped).
 *
 * Run:  node scripts/docs/generate-config-reference.mjs --write
 *       (without --write, prints the generated blocks to stdout)
 */
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..");
const DOC = join(ROOT, "docs/reference/CONFIGURATION-REFERENCE.md");
const require = createRequire(import.meta.url);

process.env.NODE_ENV = "development"; // ecosystem.config.js: dev/test => no fail-closed throws
const { apps } = require(join(ROOT, "ecosystem.config.js"));

function parseDsn(u) {
  const m = /^postgres(?:ql)?:\/\/([^:@/]+)(?::[^@]*)?@([^/]+)\/([^?]+)/.exec(u ?? "");
  return m ? { role: m[1], db: m[3] } : { role: "", db: "" };
}

// ---- 1. port + database map --------------------------------------------------
const bySvc = new Map(); // service -> {api, worker}
for (const a of apps) {
  const isWorker = a.name.endsWith("-worker");
  const svcName = isWorker ? a.name.slice(0, -"-worker".length) : a.name;
  const e = a.env ?? {};
  const { role, db } = parseDsn(e.DATABASE_URL);
  const rec = bySvc.get(svcName) ?? { name: svcName, port: "", role: "", db: "", api: false, worker: false, script: {}, apiEnv: [], workerEnv: [] };
  if (isWorker) { rec.worker = true; rec.script.worker = a.script; rec.workerEnv = Object.keys(e); }
  else { rec.api = true; rec.port = e.PORT ?? ""; rec.script.api = a.script; rec.apiEnv = Object.keys(e); }
  if (role) rec.role = role;
  if (db) rec.db = db;
  bySvc.set(svcName, rec);
}
const rows = [...bySvc.values()].sort((a, b) => (Number(a.port) || 1e9) - (Number(b.port) || 1e9) || a.name.localeCompare(b.name));
const portBlock = [
  "| Port | Service (PM2 name) | Database | DB role | Processes |",
  "|---:|---|---|---|---|",
  ...rows.map((r) => {
    const procs = [r.api ? "api" : null, r.worker ? "worker" : null].filter(Boolean).join(" + ");
    return `| ${r.port || "none (worker only)"} | \`${r.name}\` | ${r.db ? "`" + r.db + "`" : "none"} | ${r.role ? "`" + r.role + "`" : "none"} | ${procs} |`;
  }),
].join("\n");

const ports = rows.filter((r) => r.port).map((r) => String(r.port));
const dup = ports.filter((p, i) => ports.indexOf(p) !== i);
const stats = `Generated from \`ecosystem.config.js\`: ${apps.length} PM2 processes, ${rows.length} distinct service names, ${rows.filter((r) => r.port).length} listening ports (${dup.length ? "DUPLICATE PORTS: " + [...new Set(dup)].join(", ") : "no duplicate ports"}), ${rows.filter((r) => r.worker).length} with a \`-worker\` process, ${rows.filter((r) => r.db).length} database-backed.`;

// ---- 2. per-process env names (beyond the common baseline) ------------------
const common = new Set(["SERVICE_NAME", "NODE_ENV", "PORT", "JWT_ALGORITHM", "KEYCLOAK_URL", "KEYCLOAK_REALM", "DEVICE_TRUST_SECRET", "JWT_AUDIENCE", "NODE_EXTRA_CA_CERTS", "NODE_TLS_REJECT_UNAUTHORIZED", "JWT_SECRET", "INTERNAL_SERVICE_SECRET", "REDIS_URL", "BIND_HOST", "QUEUE_DRIVER", "AWS_ENDPOINT_URL", "AWS_DEFAULT_REGION", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "SQS_WAIT_TIME_SECONDS", "SQS_MAX_SOCKETS", "DATABASE_URL", "DB_VIA_PGBOUNCER", "DB_POOL_MAX"]);
const extra = rows
  .map((r) => ({ n: r.name, api: r.apiEnv.filter((k) => !common.has(k)), wk: r.workerEnv.filter((k) => !common.has(k)) }))
  .filter((x) => x.api.length || x.wk.length);
const extraBlock = [
  "| Service | Extra env on API process | Extra env on worker process |",
  "|---|---|---|",
  ...extra.map((x) => `| \`${x.n}\` | ${x.api.map((k) => "`" + k + "`").join(", ") || "-"} | ${x.wk.map((k) => "`" + k + "`").join(", ") || "-"} |`),
].join("\n");

// ---- 3. top services by process.env surface --------------------------------
function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "dist") continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|mjs|js)$/.test(e.name) && !/\.(test|spec)\.|\.d\.ts$/.test(e.name)) out.push(p);
  }
  return out;
}
const svcDir = join(ROOT, "services");
const surf = [];
for (const d of readdirSync(svcDir, { withFileTypes: true })) {
  if (!d.isDirectory()) continue;
  const names = new Set();
  for (const f of walk(join(svcDir, d.name, "src"))) {
    if (/__tests__|\/tests?\//.test(f)) continue;
    for (const m of readFileSync(f, "utf8").matchAll(/process\.env\.([A-Z_][A-Z0-9_]+)/g)) names.add(m[1]);
  }
  surf.push({ svc: d.name, n: names.size, ex: existsSync(join(svcDir, d.name, ".env.example")) });
}
surf.sort((a, b) => b.n - a.n || a.svc.localeCompare(b.svc));
const exCount = surf.filter((s) => s.ex).length;
const topBlock = [
  `Of ${surf.length} service directories, ${exCount} carry a service-level \`.env.example\`. Distinct \`process.env.NAME\` references in non-test source, top 20:`,
  "",
  "| Service dir | Distinct env vars in src | Own `.env.example` |",
  "|---|---:|---|",
  ...surf.slice(0, 20).map((s) => `| \`${s.svc}\` | ${s.n} | ${s.ex ? "yes: `services/" + s.svc + "/.env.example`" : "no"} |`),
].join("\n");

// ---- splice ----------------------------------------------------------------
const blocks = { PORT_MAP: stats + "\n\n" + portBlock, EXTRA_ENV: extraBlock, TOP_SURFACE: topBlock };
if (process.argv.includes("--write")) {
  let doc = readFileSync(DOC, "utf8");
  for (const [k, v] of Object.entries(blocks)) {
    const re = new RegExp(`(<!-- GENERATED:${k} START[^>]*-->)[\\s\\S]*?(<!-- GENERATED:${k} END -->)`);
    if (!re.test(doc)) throw new Error(`marker ${k} missing in ${DOC}`);
    doc = doc.replace(re, (_, a, b) => `${a}\n${v}\n${b}`);
  }
  writeFileSync(DOC, doc);
  console.error("updated " + DOC);
} else {
  for (const [k, v] of Object.entries(blocks)) console.log(`\n### ${k}\n${v}`);
}
