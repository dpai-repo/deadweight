/* Input, tuning panel, overlays, loadout selection. */

import { DEFAULTS, WEAPONS } from './config.js';
import { S, params } from './state.js';
import { toggleMute } from './audio.js';
import { bark } from './barks.js';
import { C, resetCombat } from './combat.js';

export const I = { mouseX:0, mouseY:0 };

export const keys={};

export function swapGun(){
  S.loadout=S.loadout==='bolts'?'ion':'bolts';
  C.heat=0; C.overheated=false;
  const b=document.getElementById('b_gun'); if(b)b.textContent=WEAPONS[S.loadout].name;
  document.querySelectorAll('.lo').forEach(el=>{
    el.classList.toggle('sel',el.dataset.gun===S.loadout);
  });
  bark(S.loadout==='ion'?'Ion coils armed. Aim for the engines, not the hull.'
                     :'Bolts armed. Hull work.','swap',2);
}

export function toggleHelp(force){
  const el=document.getElementById('help');
  const show=force!==undefined?force:el.classList.contains('hidden');
  el.classList.toggle('hidden',!show);
}

export function togglePanel(){document.getElementById('panel').classList.toggle('hidden');}

export function bindSlider(id,vid,key,fmt,parse){
  const el=document.getElementById(id),lab=document.getElementById(vid);
  el.value=String(params[key]); lab.textContent=fmt(params[key]);
  el.addEventListener('input',()=>{
    params[key]=parse(el.value); lab.textContent=fmt(params[key]);
  });
  return ()=>{el.value=String(params[key]);lab.textContent=fmt(params[key]);};
}

export const syncers=[
  bindSlider('s_drift','v_drift','drift',v=>v.toFixed(1),parseFloat),
  bindSlider('s_corner','v_corner','cornerPct',v=>v+'%',parseFloat),
  bindSlider('s_turn','v_turn','turnRate',v=>v+'°/s',parseFloat),
  bindSlider('s_sens','v_sens','sens',v=>'×'+v.toFixed(2),parseFloat),
  bindSlider('s_strafe','v_strafe','strafe',v=>v+' u/s',parseFloat),
  bindSlider('s_pers','v_pers','pers',v=>v.toFixed(2),parseFloat),
  bindSlider('s_darts','v_darts','darts',v=>String(v),parseFloat),
];

document.querySelectorAll('.lo').forEach(el=>{
  el.addEventListener('click',ev=>{
    ev.stopPropagation();
    S.loadout=el.dataset.gun;
    document.querySelectorAll('.lo').forEach(o=>o.classList.toggle('sel',o===el));
    const b=document.getElementById('b_gun'); if(b)b.textContent=WEAPONS[S.loadout].name;
  });
});

document.getElementById('b_gun').addEventListener('click',swapGun);

document.getElementById('b_respawn').addEventListener('click',()=>{if(S.state==='play')resetCombat();});

document.getElementById('b_solid').addEventListener('click',e=>{
  params.solid=!params.solid; e.target.textContent=params.solid?'SOLID':'WIRE';
});

document.getElementById('b_reset').addEventListener('click',()=>{
  Object.assign(params,DEFAULTS); syncers.forEach(f=>f());
  document.getElementById('b_solid').textContent='SOLID';
});

document.getElementById('b_mute').addEventListener('click',toggleMute);
