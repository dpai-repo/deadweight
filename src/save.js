/* Save / persistence. localStorage, versioned, fail-soft.

   Persists the CAREER (bank, upgrades, lien ledger, stats), never the
   in-flight run: reloading mid-fight should not let you bank a haul you
   hadn't extracted, and should not let you dodge an eject either. The hold
   is deliberately volatile — that is what makes extraction mean something.

   Every read is defensive. A corrupt or foreign blob must never brick the
   game; it falls back to a fresh career and reports why. */

import { WALLET, UPGRADES, owned, upgradeMods } from './economy.js';
import { S } from './state.js';
import { bark } from './barks.js';

export const SAVE_KEY = 'deadweight.career.v1';
export const SAVE_VERSION = 1;

export const SAVE = {
  available: false,
  lastLoad: null,     // 'loaded' | 'fresh' | 'corrupt' | 'version' | 'blocked'
  lastSave: 0,
  error: null,
};

/* Lien ledger. Delinquency is the M3 driver; it lives here from the start so
   the save format doesn't need migrating when recovery squads land.

   MERIDIAN ACCEPTANCE CORPORATION — "Your future, secured."
   The lender is an institution, not a villain. Four divisions own the
   account as it escalates; the letterhead changes, the tone never does.
   Comms style (binding for every Meridian string in the game):
     1. Never angry, never emotional. Threats are procedures, not intent.
     2. Passive voice for harm ("your balance has been adjusted"),
        active voice for benefits ("we are pleased to credit").
     3. Euphemism: repossession = "asset return", repo squad = "field
        specialist", penalty = "adjustment", hunting you = "visiting
        your operating area".
     4. Everything carries a reference number (ACCT DW-0001).
     5. Gratitude scales with hostility. No exclamation points — Pell
        is the sole exception, and Pell is not in this file. */
export const LIEN = {
  holder: 'MERIDIAN ACCEPTANCE CORP',
  tagline: 'Your future, secured.',
  acct: 'DW-0001',
  principal: 12000,      // what the hull cost them
  paid: 0,
  missed: 0,
  tier: 0,               // 0 current … 4 repossession
  runsSinceContact: 0,
};

/* Each tier: the division that owns the file, the cockpit-stamp line,
   and the short comms voice used for barks/notices. */
export const LIEN_TIERS = [
  { key: 'current', label: 'CURRENT',
    division: 'MERIDIAN ACCEPTANCE CORP',
    stamp: 'LIEN RECORDED',
    voice: 'Thank you for your continued partnership.' },
  { key: 'late', label: 'LATE',
    division: 'MERIDIAN ACCOUNTS DIVISION',
    stamp: 'NOTICE ISSUED',
    voice: 'Our records indicate an installment has not yet been received. No action is required at this time. This notice has been added to your file.' },
  { key: 'delinquent', label: 'DELINQUENT',
    division: 'MERIDIAN ASSET RECOVERY',
    stamp: 'RECOVERY PENDING',
    voice: 'A field specialist may visit your operating area. Cooperation reduces processing costs, which may be reflected in your balance.' },
  { key: 'recovery', label: 'RECOVERY',
    division: 'MERIDIAN ASSET RECOVERY',
    stamp: 'RECOVERY AUTHORIZED',
    voice: 'Your account has been escalated within Asset Recovery. Please hold position for collection. We appreciate your patience.' },
  { key: 'repossession', label: 'REPOSSESSION',
    division: 'MERIDIAN SPECIAL ASSETS',
    stamp: 'SPECIAL ASSETS REFERRAL',
    voice: 'Account DW-0001 has been referred to Special Assets. Please do not maneuver aggressively. It complicates the paperwork.' },
];

function storage() {
  try {
    const s = window.localStorage;
    if (!s) return null;
    const k = '__dw_probe';
    s.setItem(k, '1'); s.removeItem(k);
    return s;
  } catch (e) { SAVE.error = String(e && e.message || e); return null; }
}

export function saveAvailable() {
  const s = storage();
  SAVE.available = !!s;
  if (!s && !SAVE.lastLoad) SAVE.lastLoad = 'blocked';
  return !!s;
}

export function serialize() {
  return {
    version: SAVE_VERSION,
    at: Date.now(),
    wallet: {
      salvage: WALLET.salvage, lifetime: WALLET.lifetime,
      lost: WALLET.lost, ejects: WALLET.ejects, runs: WALLET.runs,
    },
    owned: { ...owned },
    lien: { ...LIEN },
    prefs: { loadout: S.loadout, hull: S.activeHull },
  };
}

export function saveCareer() {
  const s = storage();
  if (!s) { SAVE.available = false; SAVE.lastLoad = 'blocked'; return false; }
  try {
    s.setItem(SAVE_KEY, JSON.stringify(serialize()));
    SAVE.available = true; SAVE.lastSave = Date.now(); SAVE.error = null;
    return true;
  } catch (e) {
    SAVE.error = String(e && e.message || e);
    return false;
  }
}

/* Clamp every numeric field: a hand-edited save must not produce NaN hull
   maxima or negative credits that then propagate into the flight law. */
function num(v, def, lo, hi) {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.max(lo, Math.min(hi, n));
}

export function applySave(data) {
  if (!data || typeof data !== 'object') return false;
  if (data.version !== SAVE_VERSION) { SAVE.lastLoad = 'version'; return false; }
  const w = data.wallet || {};
  WALLET.salvage = num(w.salvage, 0, 0, 1e9);
  WALLET.lifetime = num(w.lifetime, 0, 0, 1e9);
  WALLET.lost = num(w.lost, 0, 0, 1e9);
  WALLET.ejects = num(w.ejects, 0, 0, 1e6);
  WALLET.runs = num(w.runs, 0, 0, 1e6);
  WALLET.haul = 0;                       // never restored — see header
  const o = data.owned || {};
  for (const k of Object.keys(UPGRADES))
    owned[k] = Math.floor(num(o[k], 0, 0, UPGRADES[k].max));
  const l = data.lien || {};
  LIEN.paid = num(l.paid, 0, 0, 1e9);
  LIEN.missed = Math.floor(num(l.missed, 0, 0, 1e6));
  LIEN.tier = Math.floor(num(l.tier, 0, 0, LIEN_TIERS.length - 1));
  LIEN.runsSinceContact = Math.floor(num(l.runsSinceContact, 0, 0, 1e6));
  LIEN.principal = num(l.principal, LIEN.principal, 1, 1e9);
  const p = data.prefs || {};
  if (p.loadout === 'bolts' || p.loadout === 'ion') S.loadout = p.loadout;
  return true;
}

export function loadCareer() {
  const s = storage();
  if (!s) { SAVE.available = false; SAVE.lastLoad = 'blocked'; return false; }
  SAVE.available = true;
  const raw = s.getItem(SAVE_KEY);
  if (!raw) { SAVE.lastLoad = 'fresh'; return false; }
  let data;
  try { data = JSON.parse(raw); }
  catch { SAVE.lastLoad = 'corrupt'; return false; }
  const ok = applySave(data);
  if (ok) SAVE.lastLoad = 'loaded';
  else if (SAVE.lastLoad !== 'version') SAVE.lastLoad = 'corrupt';
  return ok;
}

export function wipeCareer() {
  const s = storage();
  if (s) { try { s.removeItem(SAVE_KEY); } catch {} }
  WALLET.salvage = 0; WALLET.haul = 0; WALLET.lifetime = 0;
  WALLET.lost = 0; WALLET.ejects = 0; WALLET.runs = 0;
  for (const k of Object.keys(UPGRADES)) owned[k] = 0;
  LIEN.paid = 0; LIEN.missed = 0; LIEN.tier = 0; LIEN.runsSinceContact = 0;
  SAVE.lastLoad = 'fresh';
  return true;
}

/* Called on every bank / eject / purchase — the moments that change the
   career. Cheap enough to call directly; no debounce needed at this scale. */
export function persist(reason) {
  const ok = saveCareer();
  if (!ok && SAVE.available === false && reason === 'boot')
    bark('Storage unavailable. This career will not survive the session.', 'nosave', 0);
  return ok;
}

export function careerSummary() {
  return {
    bank: WALLET.salvage, runs: WALLET.runs, ejects: WALLET.ejects,
    upgrades: Object.values(owned).reduce((a, b) => a + b, 0),
    lienTier: LIEN_TIERS[LIEN.tier].label,
    hullMax: upgradeMods().hullMax,
  };
}
