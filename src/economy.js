/* M2: the salvage economy. Two pools, and the difference is the whole point:

     HAUL    — earned this run, unbanked, riding in the hold. Lost on eject.
     SALVAGE — banked. Survives eject. Spent on upgrades.

   Money only becomes real when you extract. That is what makes the tow back
   to the jump point a decision instead of a victory lap. */

import { BARKS } from './config.js';
import { bark } from './barks.js';
import { blip } from './audio.js';
import { persist } from './save.js';

export const WALLET = {
  haul: 0,        // at risk this run
  salvage: 0,     // banked, spendable
  lifetime: 0,    // total ever earned, for the record
  lost: 0,        // total ever lost to eject
  ejects: 0,
  runs: 0,
};

/* Upgrades are permanent and survive eject — the design's "stakes without
   permadeath rage". Costs rise per level; effects are read via upgradeMods(). */
export const UPGRADES = {
  clampServo: {
    name: 'CLAMP SERVO', max: 3, base: 180, step: 140,
    desc: 'Faster clamp channel',
    blurb: 'The servo is off a loading dock. It was never meant to catch a ship.',
  },
  towWinch: {
    name: 'TOW WINCH', max: 3, base: 220, step: 170,
    desc: 'Less handling loss under tow',
    blurb: 'A stronger cable does not make the hulk lighter. It helps anyway.',
  },
  hullPlate: {
    name: 'HULL PLATING', max: 3, base: 200, step: 160,
    desc: 'More hull integrity',
    blurb: 'Bolted-on freighter plate. The insurer has stopped returning calls.',
  },
  gunCoolant: {
    name: 'GUN COOLANT', max: 3, base: 160, step: 130,
    desc: 'Slower heat build-up',
    blurb: 'Coolant loop rerouted from the cabin. The cabin was optional.',
  },
  boostCell: {
    name: 'BOOST CELL', max: 3, base: 190, step: 150,
    desc: 'Larger afterburner capacitor',
    blurb: 'Second-hand cell. Holds charge. Mostly. Do not shake it.',
  },
};

export const owned = {};
for (const k of Object.keys(UPGRADES)) owned[k] = 0;

export function upgradeCost(key) {
  const u = UPGRADES[key];
  if (!u) return Infinity;
  const lvl = owned[key];
  if (lvl >= u.max) return Infinity;
  return u.base + u.step * lvl;
}

export function canBuy(key) {
  return owned[key] < (UPGRADES[key]?.max ?? 0) && WALLET.salvage >= upgradeCost(key);
}

export function buyUpgrade(key) {
  if (!canBuy(key)) { blip(180, 0.08, 0.05); return false; }
  const cost = upgradeCost(key);
  WALLET.salvage -= cost;
  owned[key]++;
  blip(880, 0.10, 0.05, 'sine'); blip(1320, 0.16, 0.04, 'sine');
  bark(UPGRADES[key].name + ' fitted. ' + UPGRADES[key].blurb, 'buy', 0);
  persist('buy');
  return true;
}

/* Credit earnings to the at-risk haul, never straight to the bank. */
export function earn(amount, why) {
  if (!(amount > 0)) return 0;
  WALLET.haul += amount;
  WALLET.lifetime += amount;
  return amount;
}

/* Extraction: the haul becomes money. Called on a successful jump out. */
export function bankHaul() {
  const n = WALLET.haul;
  WALLET.salvage += n;
  WALLET.haul = 0;
  WALLET.runs++;
  if (n > 0) { blip(660, 0.12, 0.05, 'sine'); blip(990, 0.20, 0.05, 'sine'); }
  persist('bank');
  return n;
}

/* Eject: the hold is gone. Upgrades and banked salvage are not. */
export function ejectPenalty() {
  const n = WALLET.haul;
  WALLET.lost += n;
  WALLET.haul = 0;
  WALLET.ejects++;
  bark(BARKS.eject, 'eject', 0);
  blip(200, 0.4, 0.06, 'sawtooth');
  persist('eject');
  return n;
}

export function upgradeMods() {
  return {
    clampTime: 1 - 0.15 * owned.clampServo,    // 4.0s -> 2.2s at max
    towTurn:   1 + 0.10 * owned.towWinch,      // penalties ease, never vanish
    towSpeed:  1 + 0.07 * owned.towWinch,
    hullMax:   100 + 20 * owned.hullPlate,
    heat:      1 - 0.12 * owned.gunCoolant,
    boostCap:  1 + 0.25 * owned.boostCell,
  };
}

export function hullMax() { return upgradeMods().hullMax; }

export function resetEconomy() {
  WALLET.haul = 0; WALLET.salvage = 0; WALLET.lifetime = 0;
  WALLET.lost = 0; WALLET.ejects = 0; WALLET.runs = 0;
  for (const k of Object.keys(owned)) owned[k] = 0;
}

/* Between-run reset: keep the bank and upgrades, clear the hold. */
export function resetRun() { WALLET.haul = 0; }
