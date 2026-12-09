#!/usr/bin/env node
/**
 * Verifica as fronteiras definidas em ARCHITECTURE.md §3.
 * Roda na CI (deploy e release) e localmente com `npm run check:arch`.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC = 'src';
const IMPORT_RE = /import\s+(type\s+)?([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/g;
const SIDE_EFFECT_RE = /import\s+['"]([^'"]+)['"]/g;

/** @type {Array<{ dir: string; rule: (spec: string, typeOnly: boolean) => string | null }>} */
const RULES = [
  {
    dir: 'src/core',
    rule: (spec) => {
      if (/(^|\/)(graphics|ui)(\/|$)/.test(spec)) return 'core NÃO pode importar de graphics/ ou ui/';
      if (/^three\/(addons|examples)/.test(spec)) return 'core NÃO pode importar three/addons (é território de graphics)';
      return null;
    },
  },
  {
    dir: 'src/graphics',
    rule: (spec, typeOnly) => {
      if (/(^|\/)ui(\/|$)/.test(spec)) return 'graphics NÃO pode importar de ui/';
      if (/(^|\/)core(\/|$)/.test(spec) && !typeOnly) return 'graphics só pode usar `import type` do core/';
      return null;
    },
  },
  {
    dir: 'src/ui',
    rule: (spec, typeOnly) => {
      if (/(^|\/)graphics(\/|$)/.test(spec)) return 'ui NÃO pode importar de graphics/';
      if (/(^|\/)core(\/|$)/.test(spec) && !typeOnly) return 'ui só pode usar `import type` do core/';
      return null;
    },
  },
];

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : /\.(ts|tsx|js|mjs)$/.test(name) ? [path] : [];
  });
}

const violations = [];
for (const file of walk(SRC)) {
  const normalized = file.split('\\').join('/');
  const rules = RULES.filter((r) => normalized.startsWith(`${r.dir}/`));
  if (rules.length === 0) continue;

  const code = readFileSync(file, 'utf8');
  const imports = [];
  for (const m of code.matchAll(IMPORT_RE)) {
    // `import { type A, type B }` também conta como type-only.
    const names = m[2] ?? '';
    const inlineTypeOnly = /^\{[\s\S]*\}$/.test(names) && names.slice(1, -1).split(',').filter((s) => s.trim()).every((s) => /^\s*type\s/.test(s));
    imports.push({ spec: m[3], typeOnly: Boolean(m[1]) || inlineTypeOnly });
  }
  for (const m of code.matchAll(SIDE_EFFECT_RE)) imports.push({ spec: m[1], typeOnly: false });

  for (const { spec, typeOnly } of imports) {
    for (const { rule } of rules) {
      const problem = rule(spec, typeOnly);
      if (problem) violations.push(`${relative('.', file)}: "${spec}" → ${problem}`);
    }
  }
}

if (violations.length > 0) {
  console.error('✖ Violações de arquitetura (ver ARCHITECTURE.md):\n  ' + violations.join('\n  '));
  process.exit(1);
}
console.log('✔ Fronteiras de arquitetura respeitadas.');
