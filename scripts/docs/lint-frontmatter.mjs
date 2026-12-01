#!/usr/bin/env node
// Front-matter lint per docs/standards/DOC-STANDARD.md section 4.
// Usage: node scripts/docs/lint-frontmatter.mjs <files...>
// Lints ONLY the files passed (CI passes PR-changed docs). No args => exit 0.
import { readFileSync, existsSync } from 'node:fs';
import { parseFrontMatter } from './frontmatter.mjs';

const DOC_TYPES = ['brd', 'frs', 'catalogue', 'architecture', 'compliance', 'runbook', 'ops_guide', 'manual', 'register', 'standard', 'tutorial', 'how-to', 'reference', 'explanation', 'release-notes'];
const STATUSES = ['draft', 'in-review', 'approved', 'superseded'];
const SEGMENTS = ['govt_dept', 'psu', 'section8', 'msme', 'education'];
const REQUIRED = ['title', 'doc_type', 'status', 'owner', 'segments', 'version', 'last_updated', 'grounded_in'];

export function lintText(text) {
  const errs = [];
  const fm = parseFrontMatter(text);
  if (!fm.present) return ['missing front-matter: ' + fm.error];
  const d = fm.data;
  for (const k of REQUIRED) if (!(k in d)) errs.push('missing required field "' + k + '"');
  if (d.doc_type && !DOC_TYPES.includes(d.doc_type)) errs.push('doc_type "' + d.doc_type + '" not in: ' + DOC_TYPES.join('|'));
  if (d.status && !STATUSES.includes(d.status)) errs.push('status "' + d.status + '" not in: ' + STATUSES.join('|'));
  if ('title' in d && !String(d.title).trim()) errs.push('title is empty');
  if ('owner' in d && !String(d.owner).trim()) errs.push('owner is empty (use a role, not a person)');
  if ('segments' in d) {
    if (!Array.isArray(d.segments)) errs.push('segments must be an array ([] if segment-agnostic)');
    else for (const s of d.segments) if (!SEGMENTS.includes(s)) errs.push('segment "' + s + '" not in: ' + SEGMENTS.join('|'));
  }
  if (d.version && !/^\d+\.\d+\.\d+([-+][\w.]+)?$/.test(d.version)) errs.push('version "' + d.version + '" is not semver');
  if (d.last_updated) {
    const ok = /^\d{4}-\d{2}-\d{2}$/.test(d.last_updated) && !Number.isNaN(Date.parse(d.last_updated)) && new Date(d.last_updated).toISOString().slice(0, 10) === d.last_updated;
    if (!ok) errs.push('last_updated "' + d.last_updated + '" is not a valid YYYY-MM-DD date');
  }
  if ('grounded_in' in d && d.doc_type !== 'standard' && (!Array.isArray(d.grounded_in) || d.grounded_in.length === 0)) {
    errs.push('grounded_in must be a non-empty list (only procedural standards may be empty)');
  }
  if (d.status === 'superseded' && !d.superseded_by) errs.push('status is superseded but superseded_by is not set');
  return errs;
}

const files = process.argv.slice(2).filter((f) => f.endsWith('.md'));
if (files.length === 0) {
  console.log('docs front-matter lint: no markdown files given, nothing to lint.');
  process.exit(0);
}
let bad = 0;
for (const f of files) {
  if (!existsSync(f)) { console.log('SKIP ' + f + ' (not found, e.g. deleted in this PR)'); continue; }
  const errs = lintText(readFileSync(f, 'utf8'));
  if (errs.length) {
    bad++;
    console.error('FAIL ' + f);
    for (const e of errs) console.error('  - ' + e);
  } else console.log('ok   ' + f);
}
if (bad) {
  console.error('\n' + bad + ' file(s) violate DOC-STANDARD section 4 (docs/standards/DOC-STANDARD.md).');
  process.exit(1);
}
