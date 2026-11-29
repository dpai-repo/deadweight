/* Split the M1 monolith into ES modules.
 * Strategy:
 *  - parse top-level units, assign each to a module by declared name / section
 *  - move cross-module mutable scalars into shared containers (S, VIEW, C, I)
 *  - rewrite bare identifier references to container properties (string/comment safe)
 *  - auto-generate imports/exports
 *  - emit src/*.js + dev.html + build.mjs; build.mjs re-inlines to one file
 */
import fs from 'node:fs';

const ROOT = new URL('../', import.meta.url);
const bak = new URL('index.monolith.bak', ROOT);
const html = fs.readFileSync(fs.existsSync(bak) ? bak : new URL('index.html', ROOT), 'utf8');
const js = html.match(/<script>([\s\S]*)<\/script>/)[1];
const shellTop = html.slice(0, html.indexOf('<script>'));
const shellBottom = html.slice(html.indexOf('</script>') + '</script>'.length);

/* ---------- mask strings / comments so rewrites never touch them ---------- */
function mask(src) {
  const m = new Uint8Array(src.length);
  let i = 0;
  while (i < src.length) {
    const c = src[i], d = src[i + 1];
    if (c === '/' && d === '/') { while (i < src.length && src[i] !== '\n') { m[i] = 1; i++; } continue; }
    if (c === '/' && d === '*') { m[i] = m[i + 1] = 1; i += 2; while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) { m[i] = 1; i++; } m[i] = m[i + 1] = 1; i += 2; continue; }
    if (c === '"' || c === "'" || c === '`') {
      const q = c; m[i] = 1; i++;
      while (i < src.length) { if (src[i] === '\\') { m[i] = m[i + 1] = 1; i += 2; continue; } m[i] = 1; if (src[i] === q) { i++; break; } i++; }
      continue;
    }
    i++;
  }
  return m;
}

/* ---------- split into top-level units, tracking the current section ---------- */
const GM = mask(js);
// section boundaries by line, independent of unit parsing
const secAt = [];
{
  let off = 0;
  for (const L of js.split('\n')) {
    const sm = L.match(/^\/\* -+ (.+?) -+ \*\//);
    if (sm) secAt.push([off, sm[1]]);
    if (L.includes('M1 COMBAT —')) secAt.push([off, 'combat']);
    off += L.length + 1;
  }
}
const sectionFor = pos => {
  let s = 'header';
  for (const [p, name] of secAt) { if (p <= pos) s = name; else break; }
  return s;
};
// walk chars; break units only at newlines outside strings/comments at depth 0
const units = [];
let depth = 0, start = null;
for (let i = 0; i < js.length; i++) {
  const ch = js[i];
  if (!GM[i]) {
    if (start === null && !/\s/.test(ch)) start = i;
    if (ch === '{' || ch === '(' || ch === '[') depth++;
    else if (ch === '}' || ch === ')' || ch === ']') depth--;
    else if (ch === '\n' && depth <= 0 && start !== null) {
      const text = js.slice(start, i).trimEnd();
      if (text) {
        const nm = text.match(/^(?:function\s+(\w+)|(?:const|let|var)\s+(\w+))/);
        units.push({ name: nm ? (nm[1] || nm[2]) : null, section: sectionFor(start), text, line: start });
      }
      start = null; depth = 0;
    }
  }
}
if (start !== null) {
  const text = js.slice(start).trim();
  const nm = text.match(/^(?:function\s+(\w+)|(?:const|let|var)\s+(\w+))/);
  if (text) units.push({ name: nm ? (nm[1] || nm[2]) : null, section: sectionFor(start), text });
}

/* ---------- module assignment ---------- */
const BY_NAME = {};
const put = (mod, names) => names.split(/\s+/).forEach(n => BY_NAME[n] = mod);
put('math', 'V vadd vsub vscale vdot vcross vlen vnorm clamp lerp rand Q qnorm qmul qrot qint');
put('config', 'DEFAULTS HULLS WEAPONS BARKS MAXSPD');
put('state', 'activeHull loadout params cornerSpeed turnFactor rcsLimit strafeAuthority rcsLocked ship state simT basis');
put('world', 'PHI icoMesh subdivide finalize makeRockMesh rocks planet boxLines wreck buoys stars DUST_N dust BOUNDARY makeDartMesh DART_MESH');
put('audio', 'audio initAudio timers setTimeoutSafe blip thud laserSound hitSound boomSound toggleMute audioFrame');
put('barks', 'barkState bark');
put('combat', 'enemies kills firing dartSerial spawnDart steerToward segSphere leadTime currentTarget pickTarget cycleTarget enginePos noteDisabled spawnDebris killDart updateGuns updateEnemy updateCombat resetCombat');
put('render', 'canvas ctx W resize camB NEAR toCam proj seg3 buckets bucketSeg flushBuckets vtext drawSolid drawWire renderCockpit renderCombat renderEngageBackdrop BOOT_LINES renderBoot');
put('hud', 'renderHUD renderCombatHUD');
put('ui', 'keys mouseX swapGun toggleHelp togglePanel bindSlider syncers');
put('main', 'engage resetShip update lastT loop readoutAcc render');
/* DOM/event wiring lives in main so ui never imports main (breaks the
   render -> hud -> ui -> render evaluation cycle). */
const TO_MAIN = /^(window\.addEventListener\('(keydown|keyup|mouseup|blur)'|canvas\.addEventListener|document\.getElementById\('(engage|help)'\)\.addEventListener)/;
const BY_SECTION = {
  'tiny vector / quat math': 'math', 'tunable flight law': 'state',
  'weapons: the pre-jump loadout choice': 'state', 'ship state': 'state',
  'world generation': 'world', 'canvas': 'render', 'input': 'ui',
  'tuning panel wiring': 'ui', 'audio (all synth, created on user gesture)': 'audio',
  'ship AI barks (tone preview)': 'barks', 'combat': 'combat',
  'combat rendering (world space)': 'render', 'combat HUD': 'hud',
  'flight update': 'main', 'render helpers': 'render', 'scene render': 'render',
  'cockpit (ship-fixed struts + dash, lags the turn)': 'render', 'HUD': 'hud',
  'engage backdrop + boot sequence': 'render', 'main loop': 'main',
  'debug / test hooks (also handy for tuning)': 'main', 'header': 'main',
};
const ORDER = ['math', 'config', 'state', 'world', 'audio', 'barks', 'combat', 'render', 'hud', 'ui', 'main'];
const mods = {}; ORDER.forEach(m => mods[m] = []);
for (const u of units) {
  const mod = TO_MAIN.test(u.text.trim())
    ? 'main'
    : ((u.name && BY_NAME[u.name]) || BY_SECTION[u.section] || 'main');
  mods[mod].push(u);
}

/* ---------- shared mutable containers ---------- */
const CONTAINER = {
  S: ['state', 'bootT', 'playT', 'glitchT', 'shake', 'fovKick', 'simT', 'fps', 'boundaryWarn', 'activeHull', 'loadout'],
  VIEW: ['W', 'H', 'DPR', 'focal', 'vignette', 'camB', 'camPos', 'shX', 'shY'],
  C: ['kills', 'disabledCount', 'targetId', 'nextId', 'firing', 'fireCool', 'heat', 'overheated', 'gunSide', 'respawnT', 'dartSerial'],
  I: ['mouseX', 'mouseY'],
};
const OWNER = { S: 'state', VIEW: 'render', C: 'combat', I: 'ui' };
const DECL = {
  S: `export const S = {
  state:'engage', bootT:0, playT:0, glitchT:0, shake:0, fovKick:0,
  simT:0, fps:60, boundaryWarn:false, activeHull:'tug', loadout:'bolts',
};`,
  VIEW: `export const VIEW = {
  W:1280, H:720, DPR:1, focal:500, vignette:null,
  camB:null, camPos:null, shX:0, shY:0,
};`,
  C: `export const C = {
  kills:0, disabledCount:0, targetId:null, nextId:1,
  firing:false, fireCool:0, heat:0, overheated:false, gunSide:1,
  respawnT:0, dartSerial:0,
};`,
  I: `export const I = { mouseX:0, mouseY:0 };`,
};
const scalarToContainer = {};
for (const [k, list] of Object.entries(CONTAINER)) list.forEach(n => scalarToContainer[n] = k);

/* declarations that become container initialisers must be dropped */
const DROP_FIRST = new Set(['state', 'simT', 'activeHull', 'loadout', 'W', 'camB', 'kills', 'firing', 'dartSerial', 'mouseX']);

/* ---------- rewrite scalar references ---------- */
function rewrite(src) {
  const mk = mask(src);
  const names = Object.keys(scalarToContainer);
  // not a property access, but spread (...NAME) is a real reference
  const re = new RegExp('(?<![\\w$])(?:(?<=\\.\\.\\.)|(?<!\\.))(' + names.join('|') + ')\\b', 'g');
  let out = '', last = 0, m;
  while ((m = re.exec(src))) {
    const at = m.index;
    if (mk[at]) continue;
    const after = src.slice(at + m[1].length);
    const before = src.slice(0, at);
    // object literal key only when the previous non-space char opens a
    // property position ({ or ,) — otherwise it's a ternary ':'
    if (/^\s*:/.test(after) && /[{,]\s*$/.test(before)) continue;
    if (/\b(get|set|function)\s+$/.test(before)) continue; // accessor / fn name
    out += src.slice(last, at) + scalarToContainer[m[1]] + '.' + m[1];
    last = at + m[1].length;
  }
  return out + src.slice(last);
}

/* ---------- emit modules ---------- */
/* all names introduced by a top-level declaration (handles `const a=1, b=2`) */
function declaredNames(text) {
  const fn = text.match(/^function\s+(\w+)/);
  if (fn) return [fn[1]];
  const d = text.match(/^(?:const|let|var)\s+/);
  if (!d) return [];
  const rest = text.slice(d[0].length);
  const mk = mask(rest);
  const names = []; let depth = 0, segStart = 0;
  for (let i = 0; i <= rest.length; i++) {
    const ch = rest[i];
    if (i === rest.length || (ch === ',' && depth === 0 && !mk[i])) {
      const seg = rest.slice(segStart, i).trim();
      const nm = seg.match(/^(\w+)/);
      if (nm && !/^(const|let|var)$/.test(nm[1])) names.push(nm[1]);
      segStart = i + 1;
      if (i === rest.length) break;
      continue;
    }
    if (mk[i]) continue;
    if (ch === '{' || ch === '(' || ch === '[') depth++;
    else if (ch === '}' || ch === ')' || ch === ']') depth--;
    if (ch === ';' && depth === 0) {
      const seg = rest.slice(segStart, i).trim();
      const nm = seg.match(/^(\w+)/);
      if (nm) names.push(nm[1]);
      break;
    }
  }
  return names;
}

const declaredIn = {};   // name -> module
for (const [mod, us] of Object.entries(mods))
  for (const u of us) for (const n of declaredNames(u.text)) declaredIn[n] = mod;
for (const [k, owner] of Object.entries(OWNER)) declaredIn[k] = owner;
// scalars now live inside containers — they are not module exports
for (const n of Object.keys(scalarToContainer)) delete declaredIn[n];

const bodies = {};
for (const mod of ORDER) {
  let parts = [];
  for (const u of mods[mod]) {
    if (u.name && DROP_FIRST.has(u.name) && /^(let|var|const)\s/.test(u.text)) continue;
    parts.push(rewrite(u.text));
  }
  let body = parts.join('\n\n');
  // export top-level declarations
  body = body.replace(/^(const|let|function)\s+(\w+)/gm, (all, kw, name) =>
    declaredIn[name] === mod ? `export ${kw} ${name}` : all);
  bodies[mod] = body;
}

/* auto-imports: any referenced name declared elsewhere */
function importsFor(mod) {
  const src = bodies[mod];
  const mk = mask(src);
  const need = {};
  for (const [name, owner] of Object.entries(declaredIn)) {
    if (owner === mod) continue;
    const g = new RegExp('(?<![\\w$])(?:(?<=\\.\\.\\.)|(?<!\\.))' + name + '\\b', 'g');
    let m;
    while ((m = g.exec(src))) {
      if (mk[m.index]) continue;
      const after = src.slice(m.index + name.length);
      const before = src.slice(0, m.index);
      if (/^\s*:/.test(after) && /[{,]\s*$/.test(before)) continue;   // object key
      if (/\b(get|set|function)\s+$/.test(before)) continue;          // accessor name
      (need[owner] ||= []).push(name); break;
    }
  }
  return Object.entries(need).sort((a, b) => ORDER.indexOf(a[0]) - ORDER.indexOf(b[0]))
    .map(([o, ns]) => `import { ${[...new Set(ns)].sort().join(', ')} } from './${o}.js';`).join('\n');
}

const HEADERS = {
  math: 'Vector / quaternion maths. Pure — no game state.',
  config: 'Tuning defaults, hull manifest, weapons, AI bark text. Pure data.',
  state: 'Ship + sim state and the flight law (corner speed, drift, RCS interlock).',
  world: 'Procedural geometry: rocks, planet, derelict, buoys, starfield, dust, DART mesh.',
  audio: 'All-synth WebAudio. No assets. Created on first user gesture.',
  barks: 'Ship AI voice — dry, salvaged, wrong priorities.',
  combat: 'M1 combat: DART attack-run AI, guns, subsystem damage, shatter, population.',
  render: 'Canvas 2D vector pipeline: projection, clipping, glow buckets, solids, scene.',
  hud: 'Cockpit HUD and combat HUD (target box, lead pip, heat, interlock warning).',
  ui: 'Input, tuning panel, overlays, loadout selection.',
  main: 'Bootstrap: engage, reset, flight update, main loop, debug hooks.',
};

fs.mkdirSync(new URL('src/', ROOT), { recursive: true });
for (const mod of ORDER) {
  const decl = Object.entries(OWNER).filter(([, o]) => o === mod).map(([k]) => DECL[k]).join('\n\n');
  const imports = importsFor(mod);
  const out = `/* ${HEADERS[mod]} */\n\n${imports ? imports + '\n\n' : ''}${decl ? decl + '\n\n' : ''}${bodies[mod]}\n`;
  fs.writeFileSync(new URL(`src/${mod}.js`, ROOT), out);
}

/* dev.html loads real ES modules; index.html stays a built single file */
fs.writeFileSync(new URL('dev.html', ROOT),
  shellTop + '<script type="module" src="./src/main.js"></script>' + shellBottom);
fs.writeFileSync(new URL('index.monolith.bak', ROOT), html);

console.log('modules written:');
for (const mod of ORDER) {
  const s = fs.readFileSync(new URL(`src/${mod}.js`, ROOT), 'utf8');
  console.log(`  src/${mod}.js`.padEnd(20), String(s.length).padStart(6), 'bytes',
    String(s.split('\n').length).padStart(5), 'lines');
}


