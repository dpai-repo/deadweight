/* Build a single self-contained index.html from src/*.js.
 * The in-app file viewer runs in a sandbox with no network access, so the
 * deliverable must be one file with no module fetches. Dev uses dev.html
 * (real ES modules); this bundles the same sources for preview/shipping.
 *
 *   node build.mjs
 */
import fs from 'node:fs';

const ROOT = new URL('./', import.meta.url);
const ORDER = ['math', 'config', 'state', 'world', 'audio', 'barks', 'power', 'economy', 'save', 'contracts', 'combat', 'clamp', 'damage', 'render', 'hud', 'ui', 'board', 'main'];

const dev = fs.readFileSync(new URL('dev.html', ROOT), 'utf8');
const top = dev.slice(0, dev.indexOf('<script'));
const bottom = dev.slice(dev.indexOf('</script>') + '</script>'.length);

let out = '';
for (const mod of ORDER) {
  let src = fs.readFileSync(new URL(`src/${mod}.js`, ROOT), 'utf8');
  src = src.replace(/^import\s+\{[^}]*\}\s+from\s+'[^']+';\s*$/gm, '');
  src = src.replace(/^export\s+(const|let|var|function)\s/gm, '$1 ');
  src = src.replace(/^export\s+\{[^}]*\};\s*$/gm, '');
  out += `\n/* ==================== ${mod} ==================== */\n` + src.trim() + '\n';
}

const banner = `/* DEADWEIGHT — built bundle. Do not edit directly.
 * Sources live in src/*.js; run \`node build.mjs\` to regenerate.
 * Dev with real ES modules: open dev.html. */`;
const built = top + '<script>\n' + banner + '\n' + out + '</script>' + bottom;
fs.writeFileSync(new URL('index.html', ROOT), built);
console.log('built index.html:', built.length, 'bytes from', ORDER.length, 'modules');
