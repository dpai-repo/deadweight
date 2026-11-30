/* M2: contracts — the bounty board and the run lifecycle.

   Three types, and the distinction is economic, not cosmetic:

     DEAD ONLY      no pilot aboard. Kill pays full. Capture is impossible.
     DEAD OR ALIVE  kill pays base, capture pays ~2x. The core decision.
     WANTED ALIVE   kill pays SCRAP ONLY. Capture pays full + a module.

   A run is: accept -> jump in -> resolve the bounty -> extract to bank.
   Until you extract, everything you earned is HAUL and dies with you. */

import { rand } from './math.js';
import { BARKS } from './config.js';
import { bark } from './barks.js';
import { blip } from './audio.js';
import { WALLET, earn, bankHaul, ejectPenalty } from './economy.js';

export const CONTRACT_TYPES = {
  deadOnly: {
    key: 'deadOnly', label: 'DEAD ONLY', color: '#ff5a5a',
    killMul: 1.0, captureMul: 0, scrapMul: 1.0,
    canCapture: false,
    rule: 'No pilot aboard. Destroy the target.',
    hint: 'BOLTS. Ion is wasted here.',
  },
  deadOrAlive: {
    key: 'deadOrAlive', label: 'DEAD OR ALIVE', color: '#ffb347',
    killMul: 1.0, captureMul: 2.0, scrapMul: 1.0,
    canCapture: true,
    rule: 'Alive pays double. Dead pays base.',
    hint: 'ION to disable, then clamp — if you can afford the handling.',
  },
  wantedAlive: {
    key: 'wantedAlive', label: 'WANTED ALIVE', color: '#7dffa8',
    killMul: 0.25, captureMul: 2.6, scrapMul: 0.25,
    canCapture: true,
    rule: 'Client wants the pilot breathing. Scrap value if killed.',
    hint: 'ION only. Bolts will cost you three quarters of the fee.',
  },
};

const CALLSIGNS = ['KESTREL', 'MARROW', 'HALYARD', 'SIXPENCE', 'TALLOW', 'CINDER',
  'BRACKEN', 'QUARTZ', 'VESPER', 'SCRIVEN', 'MERIDIAN', 'OSSUARY', 'LANTERN',
  'GRAVEL', 'PALLID', 'WINNOW', 'TARE', 'SODIUM', 'HOLLOW', 'FESCUE'];

const POCKETS = ['K-7 DRIFTWOOD', 'B-2 LONG SPILL', 'R-9 TALLOW FIELD',
  'M-4 COLD ANVIL', 'V-1 SCRATCH', 'D-8 NINE BELLS', 'H-3 PALE REACH'];

const MODIFIERS = [
  { key: 'none', label: '', desc: '', escorts: 0, pay: 1.0 },
  { key: 'escorted', label: 'ESCORTED', desc: 'Additional hostiles on station', escorts: 1, pay: 1.25 },
  { key: 'heavy', label: 'HEAVY ESCORT', desc: 'Multiple hostiles, aggressive', escorts: 2, pay: 1.55 },
  { key: 'runner', label: 'RUNNER', desc: 'Target flees when wounded', escorts: 0, pay: 1.2 },
];

export const BOARD = { offers: [], serial: 0 };

export const RUN = {
  active: null,          // the accepted contract
  phase: 'board',        // board | inflight | resolved | extracted | ejected
  bountyId: null,
  outcome: null,         // killed | captured | null
  earned: 0,
  payout: 0,
  message: '',
  extractReady: false,
};

function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

/* Risk tier drives payout, escort count, and bounty toughness together,
   so a bigger fee always means a worse fight. */
export function makeContract(tier) {
  const t = tier ?? (1 + Math.floor(Math.random() * 3));
  const roll = Math.random();
  const type = roll < 0.22 ? CONTRACT_TYPES.deadOnly
             : roll < 0.82 ? CONTRACT_TYPES.deadOrAlive
             : CONTRACT_TYPES.wantedAlive;
  const mod = t >= 3 ? pick(MODIFIERS.slice(1))
            : t === 2 ? pick(MODIFIERS.slice(0, 3))
            : pick(MODIFIERS.slice(0, 2));
  const base = Math.round((260 + t * 190) * mod.pay / 10) * 10;
  BOARD.serial++;
  return {
    id: 'CW-' + String(BOARD.serial).padStart(4, '0'),
    callsign: pick(CALLSIGNS),
    pocket: pick(POCKETS),
    type, tier: t, mod,
    base,
    killPay: Math.round(base * type.killMul),
    capturePay: Math.round(base * type.captureMul),
    escorts: Math.max(0, t - 1) + mod.escorts,
    hull: 60 + t * 22,
    engines: 40 + t * 10,
  };
}

export function generateBoard(n = 3) {
  BOARD.offers = [];
  // guarantee variety: one of each tier, then let the types fall where they may
  for (let i = 0; i < n; i++) BOARD.offers.push(makeContract(i + 1));
  return BOARD.offers;
}

export function acceptContract(c) {
  if (!c) return false;
  RUN.active = c;
  RUN.phase = 'inflight';
  RUN.bountyId = null;
  RUN.outcome = null;
  RUN.earned = 0;
  RUN.payout = 0;
  RUN.extractReady = false;
  RUN.message = '';
  bark('Contract ' + c.id + ' accepted. ' + c.type.rule, 'accept', 0);
  blip(760, 0.10, 0.05, 'sine');
  return true;
}

export function contractType() { return RUN.active ? RUN.active.type : null; }
export function captureAllowed() { return !!RUN.active && RUN.active.type.canCapture; }
export function inFlight() { return RUN.phase === 'inflight'; }

/* Resolve the bounty. `captured` picks the payout branch; killing a
   WANTED ALIVE target pays scrap, which is the intended punishment. */
export function resolveBounty(captured) {
  const c = RUN.active;
  if (!c || RUN.phase !== 'inflight') return 0;
  if (captured && !c.type.canCapture) return 0;
  RUN.outcome = captured ? 'captured' : 'killed';
  const pay = captured ? c.capturePay : c.killPay;
  RUN.payout = pay;
  earn(pay, 'bounty');
  RUN.earned = WALLET.haul;
  RUN.phase = 'resolved';
  RUN.extractReady = true;
  RUN.message = captured
    ? 'BOUNTY SECURED ALIVE — ' + pay + ' cr'
    : (c.type.killMul < 1 ? 'TARGET KILLED — SCRAP VALUE ONLY — ' + pay + ' cr'
                          : 'BOUNTY KILLED — ' + pay + ' cr');
  bark(captured ? BARKS.contractCaptured
       : (c.type.killMul < 1 ? BARKS.contractScrapped : BARKS.contractKilled), 'resolve', 0);
  return pay;
}

/* Small pickups/kill credit during the run — also at risk until extraction. */
export function creditSalvage(amount) {
  if (RUN.phase !== 'inflight' && RUN.phase !== 'resolved') return 0;
  const n = earn(amount, 'salvage');
  RUN.earned = WALLET.haul;
  return n;
}

export function extract() {
  if (RUN.phase !== 'resolved') return 0;
  const n = bankHaul();
  RUN.phase = 'extracted';
  RUN.message = 'EXTRACTED — ' + n + ' cr BANKED';
  bark(BARKS.extracted, 'extract', 0);
  generateBoard();          // fresh offers for the next run
  return n;
}

export function failRun() {
  if (RUN.phase === 'ejected' || RUN.phase === 'extracted') return 0;
  const n = ejectPenalty();
  RUN.phase = 'ejected';
  RUN.payout = 0;
  RUN.message = 'EJECTED — ' + n + ' cr HAUL LOST';
  RUN.extractReady = false;
  return n;
}

export function returnToBoard() {
  RUN.active = null; RUN.phase = 'board'; RUN.bountyId = null;
  RUN.outcome = null; RUN.earned = 0; RUN.payout = 0;
  RUN.message = ''; RUN.extractReady = false;
  generateBoard();
}

export function resetContracts() {
  BOARD.offers = []; BOARD.serial = 0;
  RUN.active = null; RUN.phase = 'board'; RUN.bountyId = null;
  RUN.outcome = null; RUN.earned = 0; RUN.payout = 0;
  RUN.message = ''; RUN.extractReady = false;
}
