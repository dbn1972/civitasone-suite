#!/usr/bin/env node
// Advisory staleness report (CONTRIBUTING-DOCS 7.2/7.3). ALWAYS exits 0.
// Scans docs/**/*.md that have front-matter; legacy docs without it are counted as "unmanaged".
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseFrontMatter } from './frontmatter.mjs';

const DEFAULT_DAYS = 180; // DEFAULT: used where the SLA is release/event-driven or unspecified
// Calendar approximations of the CONTRIBUTING-DOCS 7.2 intervals.
const SLA = {
  catalogue: [90, 'quarterly'], reference: [90, 'quarterly'],
  architecture: [90, 'quarterly'], explanation: [90, 'quarterly'],
  runbook: [180, 'semi-annual'], ops_guide: [180, 'semi-annual'], 'how-to': [180, 'semi-annual'],
  register: [30, 'monthly check'], standard: [365, 'annual'],
  frs: [DEFAULT_DAYS, 'per release (default)'], brd: [DEFAULT_DAYS, 'per release (default)'],
  compliance: [DEFAULT_DAYS, 'per audit cycle (default)'], manual: [DEFAULT_DAYS, 'per UI release (default)'],
  tutorial: [DEFAULT_DAYS, 'per UI release (default)'],
  'release-notes': [null, 'not re-reviewed'],
};

function walk(dir, out = []) {
  for (const e of readdirSync(dir)) {
    if (e === 'node_modules' || e.startsWith('.')) continue;
    const p = join(dir, e);
    const s = statSync(p);
    if (s.isDirectory()) walk(p, out); else if (e.endsWith('.md')) out.push(p);
  }
  return out;
}

try {
  const now = Date.now();
  const rows = [];
  let managed = 0;
  let unmanaged = 0;
  for (const f of walk('docs')) {
    const fm = parseFrontMatter(readFileSync(f, 'utf8'));
    if (!fm.present) { unmanaged++; continue; }
    managed++;
    const d = fm.data;
    if (d.status === 'superseded') continue;
    const sla = SLA[d.doc_type] || [DEFAULT_DAYS, 'unknown type (default)'];
    const t = Date.parse(d.last_updated);
    if (sla[0] === null || Number.isNaN(t)) continue;
    const age = Math.floor((now - t) / 86400000);
    if (age > sla[0]) rows.push({ f, type: d.doc_type, owner: d.owner || '?', last: d.last_updated, label: sla[1], over: age - sla[0] });
  }
  rows.sort((a, b) => b.over - a.over);
  console.log('Docs staleness report (advisory) - managed: ' + managed + ', unmanaged (no front-matter): ' + unmanaged + ', stale: ' + rows.length);
  console.log('Intervals per CONTRIBUTING-DOCS 7.2; entries marked "(default)" use a 180d default, not a defined SLA.\n');
  for (const r of rows) console.log([r.f, r.type, r.owner, 'last_updated=' + r.last, r.label, r.over + 'd overdue'].join('\t'));
  if (!rows.length) console.log('No managed docs are past SLA.');
} catch (e) {
  console.log('staleness report failed (advisory, ignoring): ' + e.message);
}
process.exit(0);
