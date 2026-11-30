/* Directional incoming-damage indicators.

   A hit records the attacker's bearing in the ship's LOCAL frame at the moment
   of impact, not a screen angle. Storing it in body axes means the arc stays
   pinned to the direction the shot actually came from as you turn — a screen
   angle computed once would slide around the ring as the nose moves and lie
   about the threat bearing.

   Types are distinct because the responses differ: kinetic hurts the hull,
   ion stalls the drive (M3). Colour + shape, so it reads without text. */

import { UI } from './config.js';
import { ship, basis } from './state.js';
import { vsub, vnorm, vdot, vlen } from './math.js';

export const HIT_LIFE = 0.65;      // s, linear alpha fade
export const MERGE_DEG = 15;       // hits inside this sector refresh, not stack
export const MAX_HITS = 12;        // ring clutter ceiling

export const HITS = { list: [] };

export const DAMAGE_KINDS = {
  kinetic: { color: UI.threat, glow: UI.impact, label: 'HULL' },
  ion:     { color: UI.ion,    glow: UI.ionPulse, label: 'ION' },
  crash:   { color: UI.impact, glow: UI.threat, label: 'IMPACT' },
};

/* Record a hit from a world position (or an explicit direction). */
export function noteHit(fromPos, kind = 'kinetic', strength = 1) {
  const B = basis();
  const d = vsub(fromPos, ship.pos);
  const L = vlen(d);
  if (L < 1e-6) return null;
  const n = vscaleSafe(d, 1 / L);
  // body-frame components: x right, y up, z forward
  const lx = vdot(n, B.r), ly = vdot(n, B.u), lz = vdot(n, B.f);
  /* atan2(ly, lx) is the bearing in the screen plane. A hit from directly
     ahead/behind has lx=ly=0; keep the forward sign so the arc still lands
     somewhere sensible (top for ahead, bottom for behind) instead of NaN. */
  let ang;
  if (Math.abs(lx) < 1e-6 && Math.abs(ly) < 1e-6) ang = lz >= 0 ? -Math.PI / 2 : Math.PI / 2;
  else ang = Math.atan2(-ly, lx);   // screen y is inverted
  const hit = { ang, kind, strength, t: 0, life: HIT_LIFE, behind: lz < 0, lz };
  mergeOrPush(hit);
  return hit;
}

function vscaleSafe(v, s) { return { x: v.x * s, y: v.y * s, z: v.z * s }; }

function angDist(a, b) {
  let d = Math.abs(a - b) % (Math.PI * 2);
  return d > Math.PI ? Math.PI * 2 - d : d;
}

/* Merge within a sector so a 4-round burst pulses one bright arc instead of
   four overlapping ones. Refreshes lifetime and keeps the stronger hit. */
function mergeOrPush(hit) {
  const tol = MERGE_DEG * Math.PI / 180;
  for (const h of HITS.list) {
    if (h.kind === hit.kind && angDist(h.ang, hit.ang) < tol) {
      h.t = 0; h.life = HIT_LIFE;
      h.strength = Math.min(2.5, Math.max(h.strength, hit.strength) + 0.35);
      h.behind = hit.behind; h.lz = hit.lz;
      return h;
    }
  }
  HITS.list.push(hit);
  if (HITS.list.length > MAX_HITS) HITS.list.shift();
  return hit;
}

export function updateHits(dt) {
  for (let i = HITS.list.length - 1; i >= 0; i--) {
    const h = HITS.list[i];
    h.t += dt;
    if (h.t >= h.life) HITS.list.splice(i, 1);
  }
}

export function resetHits() { HITS.list.length = 0; }

/* Render the ring. Called from the HUD with the reticle centre. */
export function renderHits(seg, cx, cy, radius, A, u) {
  for (const h of HITS.list) {
    const k = DAMAGE_KINDS[h.kind] || DAMAGE_KINDS.kinetic;
    const fade = 1 - h.t / h.life;                 // linear
    const pulse = h.kind === 'ion' ? 0.75 + 0.25 * Math.sin(h.t * 34) : 1;
    const a = A(Math.min(1, fade * pulse * 0.95));
    if (a <= 0.01) continue;
    /* Half-width grows with strength; a heavy hit reads as a wider bracket. */
    const half = (0.10 + 0.05 * Math.min(h.strength, 2.5));
    const r = radius * (h.behind ? 1.10 : 1.0);    // behind sits slightly out
    const n = 7;
    for (let i = 0; i < n; i++) {
      const a1 = h.ang - half + (i / n) * half * 2;
      const a2 = h.ang - half + ((i + 0.62) / n) * half * 2;
      seg(cx + Math.cos(a1) * r, cy + Math.sin(a1) * r,
          cx + Math.cos(a2) * r, cy + Math.sin(a2) * r,
          k.color, 2.6 * Math.min(1.6, h.strength), a);
    }
    /* chevron tip pointing outward — the bearing cue */
    const tip = r + 9 * u, base = r + 2 * u, spread = 0.055;
    seg(cx + Math.cos(h.ang - spread) * base, cy + Math.sin(h.ang - spread) * base,
        cx + Math.cos(h.ang) * tip, cy + Math.sin(h.ang) * tip, k.glow, 2.2, a);
    seg(cx + Math.cos(h.ang + spread) * base, cy + Math.sin(h.ang + spread) * base,
        cx + Math.cos(h.ang) * tip, cy + Math.sin(h.ang) * tip, k.glow, 2.2, a);
    /* rear hits get a dashed inner tick so front/back is distinguishable */
    if (h.behind) {
      const ri = radius * 0.90;
      seg(cx + Math.cos(h.ang - 0.04) * ri, cy + Math.sin(h.ang - 0.04) * ri,
          cx + Math.cos(h.ang + 0.04) * ri, cy + Math.sin(h.ang + 0.04) * ri,
          k.color, 1.6, a * 0.7);
    }
  }
}
