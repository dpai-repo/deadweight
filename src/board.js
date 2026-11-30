/* M2: the contract board / hangar overlay. DOM, not canvas — this is a
   menu you read, not a sensor picture.

   Owns no game logic: it renders BOARD/RUN/WALLET and calls back into
   main via setBoardActions(), which keeps the module graph acyclic
   (board never imports main). */

import { WEAPONS } from './config.js';
import { S } from './state.js';
import { BOARD, CONTRACT_TYPES, RUN, acceptContract, generateBoard, returnToBoard } from './contracts.js';
import { UPGRADES, WALLET, buyUpgrade, canBuy, owned, upgradeCost } from './economy.js';
import { bark } from './barks.js';
import { LIEN, LIEN_TIERS, SAVE } from './save.js';

const actions = { launch: () => {}, continueRun: () => {} };
export function setBoardActions(a) { Object.assign(actions, a); }

let selected = 0;

const $ = (id) => document.getElementById(id);

export function boardVisible() {
  const el = $('board');
  return !!el && !el.classList.contains('hidden');
}

export function showBoard() {
  const el = $('board'); if (!el) return;
  if (!BOARD.offers.length) generateBoard();
  selected = 0;
  el.classList.remove('hidden');
  syncBoard();
}

export function hideBoard() {
  const el = $('board'); if (el) el.classList.add('hidden');
}

export function selectOffer(i) {
  if (i < 0 || i >= BOARD.offers.length) return;
  selected = i;
  syncBoard();
}

export function moveSelection(d) {
  if (!BOARD.offers.length) return;
  selected = (selected + d + BOARD.offers.length) % BOARD.offers.length;
  syncBoard();
}

export function selectedContract() { return BOARD.offers[selected] || null; }

export function acceptSelected() {
  const c = selectedContract();
  if (!c) return null;
  acceptContract(c);
  syncBoard();
  return c;
}

export function launchSelected() {
  const c = RUN.active || acceptSelected();
  if (!c) return;
  hideBoard();
  actions.launch(c);
}

function tierPips(t) { return '◆'.repeat(t) + '◇'.repeat(Math.max(0, 3 - t)); }

/* One offer card. The payout line is the decision: it shows exactly what
   killing versus capturing is worth, so the loadout choice is informed. */
function offerHTML(c, i) {
  const sel = i === selected ? ' sel' : '';
  const t = c.type;
  const cap = t.canCapture
    ? `<div class="pay"><span>CAPTURE</span><b class="grn">${c.capturePay} cr</b></div>`
    : `<div class="pay"><span>CAPTURE</span><b class="dim">NOT POSSIBLE</b></div>`;
  const killCls = t.killMul < 1 ? 'red' : 'amb';
  return `<div class="offer${sel}" data-i="${i}">
    <div class="oh">
      <span class="cid">${c.id}</span>
      <span class="ctype" style="color:${t.color}">${t.label}</span>
      <span class="tier">${tierPips(c.tier)}</span>
    </div>
    <div class="cname">${c.callsign}</div>
    <div class="cpocket">${c.pocket}${c.mod.label ? ' · <span class="amb">' + c.mod.label + '</span>' : ''}</div>
    <div class="crule">${t.rule}</div>
    <div class="pays">
      <div class="pay"><span>KILL</span><b class="${killCls}">${c.killPay} cr</b></div>
      ${cap}
    </div>
    <div class="cmeta">ESCORTS ${c.escorts} · HULL ${c.hull}${c.mod.desc ? ' · ' + c.mod.desc : ''}</div>
    <div class="chint">${t.hint}</div>
  </div>`;
}

function upgradeHTML(key) {
  const u = UPGRADES[key], lvl = owned[key], cost = upgradeCost(key);
  const maxed = lvl >= u.max;
  const afford = canBuy(key);
  const pips = '■'.repeat(lvl) + '□'.repeat(u.max - lvl);
  return `<div class="upg${maxed ? ' maxed' : afford ? ' afford' : ''}" data-u="${key}">
    <div class="uh"><span>${u.name}</span><span class="pips">${pips}</span></div>
    <div class="ud">${u.desc}</div>
    <div class="ub">${maxed ? 'MAX' : cost + ' cr'}</div>
  </div>`;
}

export function syncBoard() {
  const el = $('board'); if (!el) return;
  const offers = $('b_offers');
  if (offers) {
    offers.innerHTML = BOARD.offers.map(offerHTML).join('');
    offers.querySelectorAll('.offer').forEach(card => {
      card.addEventListener('click', () => selectOffer(Number(card.dataset.i)));
      card.addEventListener('dblclick', () => { selectOffer(Number(card.dataset.i)); launchSelected(); });
    });
  }
  const ups = $('b_upgrades');
  if (ups) {
    ups.innerHTML = Object.keys(UPGRADES).map(upgradeHTML).join('');
    ups.querySelectorAll('.upg').forEach(row => {
      row.addEventListener('click', () => { buyUpgrade(row.dataset.u); syncBoard(); });
    });
  }
  const bank = $('b_bank'); if (bank) bank.textContent = WALLET.salvage + ' cr';
  const haul = $('b_haul');
  if (haul) {
    haul.textContent = WALLET.haul + ' cr';
    haul.className = WALLET.haul > 0 ? 'amb' : 'dim';
  }
  const stats = $('b_stats');
  if (stats) stats.textContent = `RUNS ${WALLET.runs} · EJECTS ${WALLET.ejects} · LOST ${WALLET.lost} cr`;

  const lien = $('b_lien');
  if (lien) {
    const t = LIEN_TIERS[LIEN.tier];
    const owed = Math.max(0, LIEN.principal - LIEN.paid);
    const clear = owed <= 0;
    lien.innerHTML = `<span class="lholder">${LIEN.holder}</span>`
      + `<span class="ltag">${LIEN.tagline}</span>`
      + `<span class="lbal">ACCT ${LIEN.acct} · BALANCE ${owed} cr · <b class="${clear ? 'grn' : (LIEN.tier ? 'amb' : 'grn')}">${clear ? 'TITLE CLEAR' : t.label}</b></span>`
      + (clear ? '' : `<span class="ldiv">${t.division}</span>`);
  }
  const saved = $('b_saved');
  if (saved) {
    saved.textContent = SAVE.available
      ? (SAVE.lastLoad === 'loaded' ? 'CAREER RESTORED' : 'CAREER SAVED')
      : 'STORAGE UNAVAILABLE — SESSION ONLY';
    saved.className = SAVE.available ? 'dim' : 'amb';
  }

  // loadout selection mirrors the in-flight gun
  el.querySelectorAll('.lo').forEach(o => o.classList.toggle('sel', o.dataset.gun === S.loadout));

  const c = RUN.active || selectedContract();
  const loadHint = $('b_loadhint');
  if (loadHint && c) {
    loadHint.textContent = c.type.hint;
    loadHint.style.color = c.type.color;
  }
  const btn = $('b_launch');
  if (btn) btn.textContent = RUN.active && RUN.phase === 'resolved' ? 'EXTRACT' : 'ACCEPT & JUMP';

  const result = $('b_result');
  if (result) {
    if (RUN.message && RUN.phase !== 'inflight' && RUN.phase !== 'board') {
      result.textContent = RUN.message;
      result.classList.remove('hidden');
      result.className = RUN.phase === 'ejected' ? 'red' : 'grn';
    } else {
      result.classList.add('hidden');
    }
  }
}

export function bindBoard() {
  const launch = $('b_launch');
  if (launch) launch.addEventListener('click', () => {
    if (RUN.phase === 'resolved') { actions.continueRun(); return; }
    launchSelected();
  });
  const reroll = $('b_reroll');
  if (reroll) reroll.addEventListener('click', () => { generateBoard(); selected = 0; syncBoard(); });
  const back = $('b_back');
  if (back) back.addEventListener('click', () => { returnToBoard(); syncBoard(); });
}
