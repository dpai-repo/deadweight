/* Static check: every identifier a module *uses* from a sibling must be
 * imported (or defined locally). The bundle flattens all modules into one
 * scope, so a missing import silently works there and only explodes in the
 * real ES module graph. This catches that at build time.
 *
 *   node tools/check-imports.mjs
 */
import fs from 'node:fs';

const ROOT = new URL('../src/', import.meta.url);
const files = fs.readdirSync(ROOT).filter(f => f.endsWith('.js'));

const exportsOf = new Map();
const fnExports = new Map();
const importsOf = new Map();
const localsOf = new Map();
const srcOf = new Map();

for (const f of files) {
  const src = fs.readFileSync(new URL(f, ROOT), 'utf8');
  srcOf.set(f, src);
  const ex = new Set();
  const exFn = new Set();   // exported functions + SCREAMING_CASE constants only
  for (const m of src.matchAll(/^export\s+function\s+([A-Za-z_$][\w$]*)/gm)) { ex.add(m[1]); exFn.add(m[1]); }
  for (const m of src.matchAll(/^export\s+(?:const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm)) ex.add(m[1]);
  // multi-declarator exports: export const A=1, B=2
  for (const m of src.matchAll(/^export\s+(?:const|let|var)\s+([^;\n]+)/gm)) {
    for (const part of m[1].split(',')) {
      const n = part.trim().match(/^([A-Za-z_$][\w$]*)/);
      if (n) ex.add(n[1]);
    }
  }
  for (const m of src.matchAll(/^export\s*\{([^}]*)\}/gm))
    for (const n of m[1].split(',')) { const t = n.trim().split(/\s+as\s+/).pop(); if (t) ex.add(t); }
  for (const n of ex) if (/^[A-Z][A-Z0-9_]{3,}$/.test(n)) exFn.add(n);
  exportsOf.set(f, ex);
  fnExports.set(f, exFn);

  const im = new Map();
  for (const m of src.matchAll(/^import\s*\{([^}]*)\}\s*from\s*'\.\/([\w.]+)'/gm)) {
    const from = m[2];
    for (const n of m[1].split(',')) {
      const t = n.trim().split(/\s+as\s+/).pop();
      if (t) im.set(t, from);
    }
  }
  importsOf.set(f, im);

  const loc = new Set();
  for (const m of src.matchAll(/^(?:export\s+)?(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/gm)) loc.add(m[1]);
  for (const m of src.matchAll(/^(?:export\s+)?(?:const|let|var)\s+([^;\n]+)/gm)) {
    for (const part of m[1].split(',')) {
      const n = part.trim().match(/^([A-Za-z_$][\w$]*)/);
      if (n) loc.add(n[1]);
    }
  }
  localsOf.set(f, loc);
}

/* Remove comments and string/template literals with a real scanner.
 * A regex alternation mis-pairs quotes when a string contains an apostrophe
 * ("POCKET K-7 'DRIFTWOOD'"), which left fragments of prose in the "code" and
 * produced false positives. Blanking rather than deleting keeps line/column
 * offsets stable for the reference test below. */
function stripLiterals(src) {
  let out = '', i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (c === '/' && d === '/') { while (i < n && src[i] !== '\n') { out += ' '; i++; } continue; }
    if (c === '/' && d === '*') {
      out += '  '; i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { out += src[i] === '\n' ? '\n' : ' '; i++; }
      out += '  '; i += 2; continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      const q = c; out += ' '; i++;
      while (i < n) {
        if (src[i] === '\\') { out += '  '; i += 2; continue; }
        if (src[i] === q) { out += ' '; i++; break; }
        out += src[i] === '\n' ? '\n' : ' '; i++;
      }
      continue;
    }
    out += c; i++;
  }
  return out;
}

let errors = 0;
for (const f of files) {
  const im = importsOf.get(f);
  // verify each imported name actually exists in the source module
  for (const [name, from] of im) {
    if (!exportsOf.has(from)) { console.log(`${f}: imports from unknown module ./${from}`); errors++; continue; }
    if (!exportsOf.get(from).has(name)) {
      console.log(`${f}: '${name}' is not exported by ./${from}`); errors++;
    }
  }
  // find identifiers used from a sibling's export set but never imported
  const body = stripLiterals(srcOf.get(f).replace(/^import[^;]*;/gm, ''));
  const used = new Set();
  for (const m of body.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)) used.add(m[1]);
  for (const m of body.matchAll(/\b([A-Z][A-Z0-9_]{2,})\b/g)) used.add(m[1]);
  // bare references (object shorthand like `__dw={selectOffer,}` counts too),
  // excluding property access and object-literal keys
  for (const m of body.matchAll(/(^|[^.\w$'"])([A-Za-z_$][\w$]*)\s*(?![\w$]*\s*:)/g)) used.add(m[2]);
  const local = localsOf.get(f);
  for (const other of files) {
    if (other === f) continue;
    for (const name of fnExports.get(other)) {
      if (!used.has(name) || local.has(name) || im.has(name)) continue;
      // only flag if it looks like a real call/reference, not a property
      const re = new RegExp(`(^|[^.\\w$])${name.replace(/\$/g, '\\$')}\\b`, 'm');
      if (re.test(body)) {
        console.log(`${f}: uses '${name}' from ./${other} without importing it`);
        errors++;
      }
    }
  }
}

if (errors) { console.log(`\n${errors} import problem(s)`); process.exit(1); }
console.log(`imports OK across ${files.length} modules`);
