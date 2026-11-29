/* M2: the capture verb — hold-to-clamp channel on a disabled hulk, then tow.
   Deliberately decoupled from input: main passes the key state in, so this
   module owns only capture rules, not bindings. */

import { V, vadd, vsub, vscale, vlen, vnorm, lerp, qrot } from './math.js';
import { ship, basis } from './state.js';
import { currentTarget } from './combat.js';
import { BARKS } from './config.js';
import { bark } from './barks.js';
import { blip } from './audio.js';
import { upgradeMods } from './economy.js';
import { captureAllowed, creditSalvage, resolveBounty, RUN } from './contracts.js';

export const CLAMP_RANGE = 48;     // m — must get genuinely close
export const CLAMP_SPEED = 26;     // u/s — relative speed must be matched
export const CLAMP_TIME  = 4.0;    // s  — channel length, under fire
export const TOW_DIST    = 30;     // m  — hulk trails this far behind
export const TOW_VALUE   = 150;    // salvage credited on a live capture

/* Tow penalties: the captured ship wrecks your handling, not your guns.
   Boost is inhibited entirely — you cannot run from a fight carrying a hulk. */
export const TOW_TURN = 0.60, TOW_SPEED = 0.70;

export const CLAMP = {
  progress: 0, target: null, towed: null,
  captures: 0, salvage: 0, breaking: false,
};

export function towing() { return !!CLAMP.towed; }
export function towPenalty() {
  if (!CLAMP.towed) return { turn: 1, speed: 1, boost: true };
  const u = upgradeMods();
  // the winch eases the penalty but never removes it — towing always costs
  return { turn: Math.min(0.92, TOW_TURN * u.towTurn),
           speed: Math.min(0.94, TOW_SPEED * u.towSpeed), boost: false };
}
export function clampTime() { return CLAMP_TIME * upgradeMods().clampTime; }

/* Why can't we clamp right now? Returned for the HUD prompt. */
export function clampInfo() {
  if (CLAMP.towed) return { ok: false, e: null, reason: 'TOW ACTIVE — [X] RELEASE' };
  const e = currentTarget();
  if (!e) return { ok: false, e: null, reason: 'NO TARGET' };
  if (e.state === 'towed') return { ok: false, e, reason: 'ALREADY TOWED' };
  if (e.state !== 'disabled') return { ok: false, e, reason: 'ENGINES LIVE — USE ION' };
  if (e.bounty && RUN.active && !RUN.active.type.canCapture)
    return { ok: false, e, reason: 'DEAD ONLY — NO PILOT ABOARD' };
  const dist = vlen(vsub(e.pos, ship.pos));
  const rel = vlen(vsub(e.vel, ship.vel));
  if (dist > CLAMP_RANGE) return { ok: false, e, dist, rel, reason: 'CLOSING — ' + Math.round(dist) + 'm / ' + CLAMP_RANGE + 'm' };
  if (rel > CLAMP_SPEED) return { ok: false, e, dist, rel, reason: 'MATCH SPEED — ' + Math.round(rel) + ' u/s' };
  if (ship.boosting) return { ok: false, e, dist, rel, reason: 'DISENGAGE AFTERBURNER' };
  return { ok: true, e, dist, rel, reason: 'HOLD [C] TO CLAMP' };
}

function capture(e) {
  e.state = 'towed'; e.stateT = 0;
  CLAMP.towed = e; CLAMP.target = null; CLAMP.progress = 0;
  CLAMP.captures++; CLAMP.salvage += TOW_VALUE;
  /* a captured bounty settles the contract at the alive rate; a lesser
     hulk is just towage credit. Either way it is HAUL until extraction. */
  if (e.bounty) resolveBounty(true);
  else creditSalvage(TOW_VALUE);
  bark(BARKS.clampDone, 'clampDone', 4);
  blip(660, 0.10, 0.06, 'sine'); blip(990, 0.22, 0.05, 'sine');
}

export function releaseTow() {
  const e = CLAMP.towed;
  if (!e) return false;
  e.state = 'disabled'; e.stateT = 0;
  e.vel = vscale(ship.vel, 0.85);
  CLAMP.towed = null; CLAMP.progress = 0;
  bark(BARKS.towRelease, 'towRelease', 4);
  blip(300, 0.16, 0.05, 'sine');
  return true;
}

export function resetClamp() {
  CLAMP.progress = 0; CLAMP.target = null; CLAMP.towed = null;
  CLAMP.captures = 0; CLAMP.salvage = 0; CLAMP.breaking = false;
}

/* Keep the hulk station behind us, with a little lag so it feels heavy. */
function updateTow(dt) {
  const e = CLAMP.towed;
  if (!e || e.dead) { CLAMP.towed = null; return; }
  const B = basis();
  const want = vadd(ship.pos, vscale(B.f, -TOW_DIST));
  const k = 1 - Math.exp(-6 * dt);
  // feedforward our own velocity, then correct the residual error.
  // Without this the hulk lags by v/rate (~24m at tow speed) and the
  // cable stretches; with it the hulk holds station at TOW_DIST.
  e.pos = vadd(vadd(e.pos, vscale(ship.vel, dt)), vscale(vsub(want, e.pos), k));
  e.vel = vscale(ship.vel, 1);
  // yaw the hulk toward our heading so the tow line reads cleanly
  const f = qrot(e.q, V(0, 0, 1));
  const target = vnorm(B.f);
  e.q = e.q; // orientation handled by steer in combat for live darts
  const blended = vnorm(vadd(f, vscale(vsub(target, f), k)));
  // rebuild a look-rotation from the blended forward vector
  const z = blended;
  const up = Math.abs(z.y) > 0.99 ? V(1, 0, 0) : V(0, 1, 0);
  const x = vnorm(V(up.y * z.z - up.z * z.y, up.z * z.x - up.x * z.z, up.x * z.y - up.y * z.x));
  const y = V(z.y * x.z - z.z * x.y, z.z * x.x - z.x * x.z, z.x * x.y - z.y * x.x);
  // rotation matrix -> quaternion
  const m00 = x.x, m01 = y.x, m02 = z.x;
  const m10 = x.y, m11 = y.y, m12 = z.y;
  const m20 = x.z, m21 = y.z, m22 = z.z;
  const tr = m00 + m11 + m22;
  let q;
  if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; q = { w: 0.25 * s, x: (m21 - m12) / s, y: (m02 - m20) / s, z: (m10 - m01) / s }; }
  else if (m00 > m11 && m00 > m22) { const s = Math.sqrt(1 + m00 - m11 - m22) * 2; q = { w: (m21 - m12) / s, x: 0.25 * s, y: (m01 + m10) / s, z: (m02 + m20) / s }; }
  else if (m11 > m22) { const s = Math.sqrt(1 + m11 - m00 - m22) * 2; q = { w: (m02 - m20) / s, x: (m01 + m10) / s, y: 0.25 * s, z: (m12 + m21) / s }; }
  else { const s = Math.sqrt(1 + m22 - m00 - m11) * 2; q = { w: (m10 - m01) / s, x: (m02 + m20) / s, y: (m12 + m21) / s, z: 0.25 * s }; }
  const L = Math.hypot(q.w, q.x, q.y, q.z) || 1;
  e.q = { w: q.w / L, x: q.x / L, y: q.y / L, z: q.z / L };
}

export function updateClamp(dt, wantClamp) {
  if (CLAMP.towed) { updateTow(dt); CLAMP.progress = 0; return; }
  const info = clampInfo();
  if (wantClamp && info.ok) {
    if (CLAMP.target !== info.e) { CLAMP.target = info.e; CLAMP.progress = 0; bark(BARKS.clampStart, 'clampStart', 8); }
    const before = CLAMP.progress;
    CLAMP.progress = Math.min(1, CLAMP.progress + dt / clampTime());
    // ticking feedback each quarter of the channel
    if (Math.floor(before * 4) !== Math.floor(CLAMP.progress * 4)) blip(520 + CLAMP.progress * 400, 0.04, 0.03);
    if (CLAMP.progress >= 1) capture(info.e);
    CLAMP.breaking = false;
  } else {
    if (CLAMP.progress > 0.05 && wantClamp && !info.ok) {
      if (!CLAMP.breaking) { bark(BARKS.clampBreak, 'clampBreak', 6); CLAMP.breaking = true; }
    }
    if (!wantClamp) CLAMP.breaking = false;
    // channel collapses if you drift out, overspeed, or light the burner
    CLAMP.progress = Math.max(0, CLAMP.progress - dt * 1.6);
    if (CLAMP.progress === 0) CLAMP.target = null;
  }
}
