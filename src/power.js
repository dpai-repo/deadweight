/* M2: reactor pips — Elite-style power allocation across three systems.
   Six pips, max four in any one system. Adding to a system takes from the
   fullest other one, so this is always a trade, never a free upgrade.

   Baseline is 2/2/2, where every modifier is exactly 1.0 — the flight and
   gun laws are unchanged until the pilot starts moving pips. */

import { blip } from './audio.js';

export const PIP_TOTAL = 6, PIP_MAX = 4;
export const SYSTEMS = ['guns', 'shields', 'engines'];

export const POWER = { guns: 2, shields: 2, engines: 2 };

/* Move one pip into `sys`, taking it from the fullest other system. */
export function addPip(sys) {
  if (!SYSTEMS.includes(sys)) return false;
  if (POWER[sys] >= PIP_MAX) { blip(180, 0.06, 0.04); return false; }
  let donor = null;
  for (const s of SYSTEMS) {
    if (s === sys || POWER[s] <= 0) continue;
    if (!donor || POWER[s] > POWER[donor]) donor = s;
  }
  if (!donor) return false;
  POWER[donor]--; POWER[sys]++;
  blip(700 + POWER[sys] * 90, 0.05, 0.04, 'sine');
  return true;
}

export function balancePips() {
  POWER.guns = 2; POWER.shields = 2; POWER.engines = 2;
  blip(520, 0.08, 0.04, 'sine');
}

export function resetPower() { balancePips(); }

/* Multipliers consumed by the gun, damage, and flight laws.
   guns    -> heat per shot, cooldown rate
   shields -> incoming damage, passive hull repair
   engines -> top speed, turn authority */
export function powerMods() {
  const g = POWER.guns - 2, s = POWER.shields - 2, e = POWER.engines - 2;
  return {
    heat:   1 - 0.13 * g,
    cool:   1 + 0.22 * g,
    resist: 1 - 0.10 * s,
    regen:  Math.max(0, 1 + 0.5 * s),
    speed:  1 + 0.06 * e,
    turn:   1 + 0.08 * e,
  };
}
