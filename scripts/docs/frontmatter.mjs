// Minimal front-matter parser shared by the docs tooling (no deps).
// Handles the subset used by docs/standards/DOC-STANDARD.md section 4:
// top-level `key: value`, inline `[a, b]` arrays, and `- item` block lists.
export function parseFrontMatter(text) {
  const src = text.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  if (!src.startsWith('---\n')) return { present: false, data: {}, error: 'line 1 is not "---"' };
  const end = src.indexOf('\n---', 4);
  if (end === -1) return { present: false, data: {}, error: 'front-matter block is not closed with "---"' };
  const lines = src.slice(4, end).split('\n');
  const data = {};
  let listKey = null;
  for (const raw of lines) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    const item = raw.match(/^\s+-\s+(.*)$/);
    if (item && listKey) { data[listKey].push(unquote(item[1])); continue; }
    const kv = raw.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!kv) continue;
    const [, key, valRaw] = kv;
    const val = valRaw.replace(/\s+#.*$/, '').trim();
    if (val === '') { data[key] = []; listKey = key; continue; }
    listKey = null;
    if (val.startsWith('[') && val.endsWith(']')) {
      const inner = val.slice(1, -1).trim();
      data[key] = inner ? inner.split(',').map((s) => unquote(s.trim())) : [];
    } else data[key] = unquote(val);
  }
  return { present: true, data, error: null };
}

function unquote(s) {
  const m = s.match(/^(["'])(.*)\1$/);
  return m ? m[2] : s;
}
