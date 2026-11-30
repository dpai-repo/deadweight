/* Bootstrap: engage, reset, flight update, main loop, debug hooks. */

import { Q, V, clamp, lerp, qint, qrot, rand, vadd, vdot, vlen, vnorm, vscale, vsub } from './math.js';
import { ACCEL, BARKS, BOOSTSPD, BOOST_ACCEL, BRAKE, DECEL, HULLS, MAXSPD, UI, WEAPONS } from './config.js';
import { S, basis, cornerSpeed, params, rcsLimit, rcsLocked, ship, strafeAuthority, turnFactor } from './state.js';
import { BOUNDARY, DUST_H, buoys, dust, planet, rocks, stars, wreck } from './world.js';
import { audioFrame, initAudio, setTimeoutSafe, thud, timers, toggleMute } from './audio.js';
import { bark, barkState } from './barks.js';
import { C, currentTarget, cycleTarget, debris, enemies, enginePos, killDart, leadTime, resetCombat, segSphere, shots, spawnDart, steerToward, updateCombat } from './combat.js';
import { NEAR, VIEW, bucketSeg, buckets, canvas, ctx, drawSolid, drawWire, flushBuckets, proj, renderBoot, renderCockpit, renderCombat, renderEngageBackdrop, renderLienStamp, seg3, setBootHandler, toCam, vtext } from './render.js';
import { renderHUD } from './hud.js';
import { I, keys, swapGun, toggleHelp, togglePanel } from './ui.js';
import { CLAMP, CLAMP_RANGE, CLAMP_SPEED, CLAMP_TIME, TOW_DIST, clampInfo, clampTime, releaseTow, resetClamp, towPenalty, towing, updateClamp } from './clamp.js';
import { POWER, PIP_MAX, PIP_TOTAL, SYSTEMS, addPip, balancePips, powerMods, resetPower } from './power.js';
import { WALLET, UPGRADES, owned, upgradeCost, canBuy, buyUpgrade, earn, bankHaul, ejectPenalty, upgradeMods, hullMax, resetEconomy, resetRun } from './economy.js';
import { BOARD, CONTRACT_TYPES, RUN, makeContract, generateBoard, acceptContract, contractType, captureAllowed, inFlight, resolveBounty, creditSalvage, extract, failRun, returnToBoard, resetContracts } from './contracts.js';
import { CLASSES, spawnContract, spawnEnemy } from './combat.js';
import { setBoardActions, bindBoard, boardVisible, hideBoard, launchSelected, moveSelection, selectOffer, selectedContract, acceptSelected, showBoard, syncBoard } from './board.js';
import { HITS, noteHit, renderHits, resetHits, updateHits, DAMAGE_KINDS, HIT_LIFE, MERGE_DEG } from './damage.js';
import { LIEN, LIEN_TIERS, SAVE, careerSummary, loadCareer, persist, saveAvailable, saveCareer, serialize, applySave, wipeCareer, SAVE_KEY } from './save.js';
import { contactRows } from './hud.js';

;

window.addEventListener('keydown',e=>{
  if(e.target&&(e.target.tagName==='INPUT'||e.target.tagName==='BUTTON'))return;
  if(['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Tab'].includes(e.code))e.preventDefault();
  keys[e.code]=true;
  if(e.repeat)return;
  if(e.code==='KeyT')togglePanel();
  if(e.code==='KeyH')toggleHelp();
  if(e.code==='KeyM')toggleMute();
  if(e.code==='KeyR'&&S.state==='play')resetShip();
  if(e.code==='KeyF'&&S.state==='play')C.firing=true;
  if(e.code==='Tab'&&S.state==='play')cycleTarget();
  if(e.code==='KeyG'&&S.state==='play')swapGun();
  if(e.code==='KeyX'&&S.state==='play')releaseTow();
  if(S.state==='play'){
    if(e.code==='Digit1')addPip('guns');
    if(e.code==='Digit2')addPip('shields');
    if(e.code==='Digit3')addPip('engines');
    if(e.code==='Digit0')balancePips();
    if(e.code==='KeyJ')tryExtract();
    if(e.code==='KeyB'&&RUN.phase!=='inflight')openBoard();
  }
  if(boardVisible()){
    if(e.code==='ArrowDown'||e.code==='KeyS')moveSelection(1);
    if(e.code==='ArrowUp'||e.code==='KeyW')moveSelection(-1);
    if(e.code==='Enter')launchSelected();
    if(e.code==='Escape'&&RUN.phase==='inflight')hideBoard();
  }
  if(S.state==='boot')S.bootT=Math.max(S.bootT,2.3);
});

window.addEventListener('keyup',e=>{keys[e.code]=false;if(e.code==='KeyF')C.firing=false;});

canvas.addEventListener('mousemove',e=>{
  const r=canvas.getBoundingClientRect();
  I.mouseX=e.clientX-r.left; I.mouseY=e.clientY-r.top; ship.mouseIn=true;
});

canvas.addEventListener('mouseleave',()=>{ship.mouseIn=false;C.firing=false;});

canvas.addEventListener('mousedown',e=>{canvas.focus();if(S.state==='play'&&e.button===0)C.firing=true;});

window.addEventListener('mouseup',()=>{C.firing=false;});

window.addEventListener('blur',()=>{C.firing=false;for(const k in keys)keys[k]=false;});

document.getElementById('engage').addEventListener('click',engage);

/* Load the career before the board renders, so bank/upgrades are correct on
   the first frame. Fail-soft: a blocked or corrupt save starts a fresh
   career rather than throwing. */
saveAvailable();
loadCareer();
if(SAVE.lastLoad==='loaded')
  bark('Career restored. '+WALLET.salvage+' cr banked. The lien remembers.','restore',0);
else if(SAVE.lastLoad==='corrupt')
  bark('Career record unreadable. Starting a fresh ledger. Regrettable.','badsave',0);
else if(SAVE.lastLoad==='blocked')
  bark('Storage unavailable. This career will not survive the session.','nosave',0);
/* Meridian speaks on boot when the account is not current. Relentlessly
   professional: the division owns the file, the tone never changes. */
if(LIEN.tier>0){
  const t=LIEN_TIERS[LIEN.tier];
  setTimeoutSafe(()=>bark(t.division+': '+t.voice,'meridian',0),2600);
}

setBootHandler(()=>{ openBoard(); });
setBoardActions({
  launch:(c)=>jumpIn(c),
  continueRun:()=>{ extract(); returnToBoard(); syncBoard(); },
});
bindBoard();

document.getElementById('help').addEventListener('click',()=>toggleHelp(false));

export function engage(){
  if(S.state!=='engage')return;
  document.getElementById('engage').classList.add('hidden');
  S.state='boot'; S.bootT=0; initAudio(); canvas.focus();
}

/* ---- M2 run lifecycle ---- */

export function openBoard(){
  if(RUN.phase==='inflight')return;      // no board mid-fight
  /* Keep the resolved/extracted/ejected phase so the result banner survives;
     accepting a new contract is what actually clears the run. */
  if(!BOARD.offers.length)generateBoard();
  showBoard();
}

/* Jump in: build the authored pocket, reset the hold, keep bank + upgrades. */
export function jumpIn(c){
  const contract=c||RUN.active;
  if(!contract)return;
  resetRun();
  ship.pos=V(0,0,-420); ship.q=Q(); ship.vel=V(); ship.w=V();
  ship.throttle=0.5; ship.speed=0; ship.cap=1; ship.hull=hullMax(); ship.strafe=0;
  resetClamp();
  spawnContract(contract);
  S.state='play'; S.playT=2; S.glitchT=0.5;
  hideBoard(); canvas.focus();
  bark('Jump complete. '+contract.callsign+' is on scope. '+contract.type.hint,'jump',0);
}

/* Extraction is only allowed once the bounty is resolved, and only near a
   nav buoy — you have to actually fly the tow home. */
export const EXTRACT_RANGE=260;

export function nearestBuoy(){
  let best=null,bd=1e9;
  for(const b of buoys){const d=vlen(vsub(b.pos,ship.pos));if(d<bd){bd=d;best=b;}}
  return {buoy:best,dist:bd};
}

export function canExtract(){
  return RUN.phase==='resolved'&&nearestBuoy().dist<EXTRACT_RANGE;
}

export function tryExtract(){
  if(RUN.phase!=='resolved')return false;
  if(!canExtract()){
    bark(BARKS.extractPrompt,'extractHint',8);
    return false;
  }
  extract();
  S.state='play';
  openBoard();
  return true;
}

/* Hull zero: eject. Lose the haul, keep upgrades and banked salvage. */
export function doEject(){
  failRun();
  releaseTow();
  ship.hull=hullMax()*0.55; ship.vel=V(); ship.speed=0; ship.cap=1;
  ship.pos=V(0,0,-420); ship.q=Q();
  S.glitchT=1.4; S.shake=18;
  resetClamp();
  enemies.length=0; shots.length=0;
  openBoard();
}

export function resetShip(){
  ship.pos=V(0,0,-420); ship.q=Q(); ship.vel=V(); ship.w=V();
  ship.throttle=0.5; ship.speed=0; ship.cap=1; ship.hull=hullMax(); ship.strafe=0;
  resetCombat(); resetClamp();
  bark('Reset. The lien survives everything.');
}

export function update(dt){
  S.simT+=dt;
  for(let i=timers.length-1;i>=0;i--)if(S.simT>=timers[i].t){const f=timers[i].fn;timers.splice(i,1);f();}
  barkState.t+=dt;
  if(S.state!=='play')return;
  S.playT+=dt;

  /* stick: mouse offset from center, deadzone + expo */
  const cssW=VIEW.W/VIEW.DPR, cssH=VIEW.H/VIEW.DPR;
  let sx=0,sy=0;
  if(ship.mouseIn){
    sx=clamp((I.mouseX-cssW/2)/(cssW*0.42),-1,1);
    sy=clamp((I.mouseY-cssH/2)/(cssH*0.42),-1,1);
  }
  const dz=0.05, expo=x=>{
    const a=Math.max(0,Math.abs(x)-dz)/(1-dz);
    return Math.sign(x)*Math.pow(a,1.5)*params.sens;
  };
  ship.stick.x=clamp(expo(sx),-1,1); ship.stick.y=clamp(expo(sy),-1,1);

  /* throttle & speed */
  if(keys.KeyW)ship.throttle=clamp(ship.throttle+dt*0.7,0,1);
  if(keys.KeyS)ship.throttle=clamp(ship.throttle-dt*0.7,0,1);
  const wantBoost=!!keys.ShiftLeft||!!keys.ShiftRight;
  const pm=powerMods(), um=upgradeMods();
  const capMax=um.boostCap;
  if(ship.boosting&&(!wantBoost||ship.cap<=0||!towPenalty().boost))ship.boosting=false;
  if(!ship.boosting&&wantBoost&&ship.cap>0.08&&towPenalty().boost){ship.boosting=true;bark(BARKS.boost,'boost',14);}
  else if(wantBoost&&!towPenalty().boost)bark(BARKS.towHint,'towHint',12);
  if(ship.boosting)ship.cap=clamp(ship.cap-dt/3,0,capMax);
  else ship.cap=clamp(ship.cap+dt/6,0,capMax);
  const braking=!!keys.Space;
  const tow=towPenalty();
  let target=(ship.boosting?BOOSTSPD:ship.throttle*MAXSPD)*tow.speed*pm.speed;
  if(braking)target=0;
  const rate=target>ship.speed?(ship.boosting?BOOST_ACCEL:ACCEL):(braking?BRAKE:DECEL);
  ship.speed+=clamp(target-ship.speed,-rate*dt,rate*dt);

  /* angular command: stick * max rate * corner-speed authority */
  const tf=turnFactor(ship.speed);
  const maxR=params.turnRate*Math.PI/180*tow.turn*pm.turn;
  const cmd=V(ship.stick.y*maxR*tf, ship.stick.x*maxR*0.8*tf,
              ((keys.KeyA?1:0)-(keys.KeyD?1:0))*maxR*1.15);
  const resp=1-Math.exp(-10*dt);
  ship.w=vadd(ship.w,vscale(vsub(cmd,ship.w),resp));
  qint(ship.q,ship.w,dt);

  /* lateral RCS (Q/E): finesse layer, authority fades with speed */
  ship.strafe=(keys.KeyE?1:0)-(keys.KeyQ?1:0);
  const sa=strafeAuthority(ship.speed);
  if(ship.strafe&&sa>0.05)bark(BARKS.strafe,'strafe',999);
  if(ship.strafe&&rcsLocked())bark(BARKS.lockout,'lock',14);

  /* velocity chases nose + lateral command — the drift dial */
  const B=basis();
  const targetVel=vadd(vscale(B.f,ship.speed),vscale(B.r,ship.strafe*params.strafe*sa));
  const chase=1-Math.exp(-params.drift*dt);
  ship.vel=vadd(ship.vel,vscale(vsub(targetVel,ship.vel),chase));
  ship.pos=vadd(ship.pos,vscale(ship.vel,dt));

  /* soft sector boundary */
  const distC=vlen(ship.pos);
  S.boundaryWarn=distC>BOUNDARY;
  if(S.boundaryWarn){
    const over=distC-BOUNDARY;
    ship.vel=vadd(ship.vel,vscale(vnorm(ship.pos),-over*0.9*dt));
    bark(BARKS.boundary,'bound',12);
  }

  /* collisions: rocks + wreck colliders */
  let hitSomething=false;
  const collide=(center,r)=>{
    const d=vsub(ship.pos,center), L=vlen(d);
    if(L<r+4&&L>0.001){
      const n=vscale(d,1/L);
      ship.pos=vadd(center,vscale(n,r+4.01));
      const vn=vdot(ship.vel,n);
      if(vn<0){
        ship.vel=vsub(ship.vel,vscale(n,vn*1.35));
        const impact=-vn;
        if(impact>6){
          noteHit(center,'crash',Math.min(2.5,impact/18));
          ship.hull=clamp(ship.hull-Math.max(4,impact*0.55)*pm.resist,0,hullMax());
          ship.lastHit=S.simT; S.glitchT=Math.max(S.glitchT,0.22); S.shake=Math.min(S.shake+impact*0.12,14);
          thud(); hitSomething=true;
        }
      }
    }
  };
  for(const rk of rocks)collide(rk.pos,rk.r*0.92);
  for(const c of wreck.colliders)collide(vadd(wreck.pos,c.off),c.r);
  if(hitSomething)bark(BARKS.hit[Math.floor(Math.random()*BARKS.hit.length)],'hit',5);
  if(ship.hull<=0){
    /* Under a contract, hull zero is a real eject: the hold is lost.
       In practice mode it stays the forgiving M1 reboot. */
    if(RUN.active&&(RUN.phase==='inflight'||RUN.phase==='resolved')){
      doEject();
      return;
    }
    ship.hull=hullMax()*0.55; S.glitchT=1.1; S.shake=16;
    bark(BARKS.reboot);
  }
  if(ship.hull<hullMax()*0.3)bark(BARKS.hull,'hull',20);
  if(vlen(vsub(ship.pos,wreck.pos))<220)bark(BARKS.wreck,'wreck',45);
  if(S.simT>barkState.idleAt){
    barkState.idleAt=S.simT+rand(26,44);
    if(barkState.t>6)bark(BARKS.idle[Math.floor(Math.random()*BARKS.idle.length)]);
  }
  if(S.simT-ship.lastHit>5)ship.hull=clamp(ship.hull+2*dt*pm.regen,0,hullMax());

  /* rock tumble */
  for(const rk of rocks)qint(rk.q,rk.spin,dt);

  /* dust recycle around ship (world-axis relative positions) */
  const dp=vscale(ship.vel,dt);
  for(const p of dust){
    p.x-=dp.x; p.y-=dp.y; p.z-=dp.z;
    if(p.x>DUST_H)p.x-=2*DUST_H; if(p.x<-DUST_H)p.x+=2*DUST_H;
    if(p.y>DUST_H)p.y-=2*DUST_H; if(p.y<-DUST_H)p.y+=2*DUST_H;
    if(p.z>DUST_H)p.z-=2*DUST_H; if(p.z<-DUST_H)p.z+=2*DUST_H;
  }

  updateCombat(dt);
  updateClamp(dt,!!keys.KeyC);
  updateHits(dt);
  if(RUN.phase==='resolved')bark(BARKS.extractPrompt,'extractPrompt',18);
  if(WALLET.haul>0&&ship.hull<hullMax()*0.35)bark(BARKS.needExtract,'needExtract',22);

  S.glitchT=Math.max(0,S.glitchT-dt);
  S.shake*=Math.exp(-6*dt);
  S.fovKick=lerp(S.fovKick,ship.boosting?1:0,1-Math.exp(-5*dt));
  audioFrame();
}

export function render(dt){
  /* phosphor persistence: fade instead of clear */
  ctx.globalCompositeOperation='source-over';
  ctx.fillStyle='rgba(0,0,0,'+(1-params.pers)+')';
  ctx.fillRect(0,0,VIEW.W,VIEW.H);

  if(S.state==='engage'){renderEngageBackdrop();return;}
  if(S.state==='boot'){renderBoot(dt);return;}
  if(S.state==='board'){renderEngageBackdrop();return;}

  VIEW.camB=basis();
  VIEW.camPos=ship.pos;
  VIEW.shX=(Math.random()*2-1)*S.shake*VIEW.DPR; VIEW.shY=(Math.random()*2-1)*S.shake*VIEW.DPR;
  const fov=(70+S.fovKick*9)*Math.PI/180;
  VIEW.focal=(VIEW.H/2)/Math.tan(fov/2);

  /* stars: rotation only */
  ctx.globalCompositeOperation='lighter';
  for(const s of stars){
    const c=V(vdot(s.d,VIEW.camB.r),vdot(s.d,VIEW.camB.u),vdot(s.d,VIEW.camB.f));
    if(c.z<0.05)continue;
    const p=proj(c);
    if(p.x<0||p.x>VIEW.W||p.y<0||p.y>VIEW.H)continue;
    ctx.globalAlpha=s.m*0.8; ctx.fillStyle=s.c;
    const sz=s.m>0.8?1.6*VIEW.DPR:1*VIEW.DPR;
    ctx.fillRect(p.x,p.y,sz,sz);
  }
  ctx.globalAlpha=1; ctx.globalCompositeOperation='source-over';

  /* planet limb */
  drawSolid(planet,planet.pos,planet.r,'#2a4a66','#020507',1,0.55,Q());
  flushBuckets();

  /* rocks + wreck, far to near */
  const drawList=[];
  for(const rk of rocks){
    const d=vlen(vsub(rk.pos,VIEW.camPos));
    if(d>2300)continue;
    const c=toCam(rk.pos);
    if(c.z<-rk.r)continue;
    drawList.push({type:'rock',obj:rk,d});
  }
  drawList.push({type:'wreck',d:vlen(vsub(wreck.pos,VIEW.camPos))});
  drawList.sort((a,b)=>b.d-a.d);
  for(const it of drawList){
    if(it.type==='rock'){
      const rk=it.obj;
      const fade=clamp(1-(it.d-1400)/900,0.15,1);
      if(params.solid&&it.d<1500)
        drawSolid(rk,rk.pos,rk.r,'#6a8f7a','#040806',1,0.8*fade,rk.q);
      else
        drawWire(rk,rk.pos,rk.r,'#6a8f7a',1,0.7*fade,rk.q);
    }else{
      for(const [a,b] of wreck.segs)
        seg3(vadd(wreck.pos,a),vadd(wreck.pos,b),'#5f7f8a',1,0.85);
      // blinking beacon
      if(Math.sin(S.simT*4)>0){
        const bp=vadd(wreck.pos,V(-58,26,0));
        const c=toCam(bp);
        if(c.z>NEAR){const p=proj(c);
          bucketSeg(p.x-4*VIEW.DPR,p.y,p.x+4*VIEW.DPR,p.y,'#ffb347',1.4,0.9);
          bucketSeg(p.x,p.y-4*VIEW.DPR,p.x,p.y+4*VIEW.DPR,'#ffb347',1.4,0.9);}
      }
    }
    flushBuckets();
  }

  /* nav buoys: amber diamonds */
  for(const b of buoys){
    const s=14;
    const pts=[V(0,s,0),V(s,0,0),V(0,-s,0),V(-s,0,0)].map(p=>vadd(b.pos,p));
    for(let i=0;i<4;i++)seg3(pts[i],pts[(i+1)%4],'#ffb347',1.2,0.9);
    const c=toCam(b.pos);
    if(c.z>NEAR){
      const p=proj(c);
      vtext(b.name,p.x+10*VIEW.DPR,p.y-10*VIEW.DPR,10,'#ffb347',0.75);
    }
  }

  /* dust: motion-blur streaks along velocity */
  const streakT=0.05*clamp(ship.speed/MAXSPD,0,1.6);
  for(const p of dust){
    const wp=vadd(VIEW.camPos,p);
    const c=toCam(wp);
    if(c.z<NEAR)continue;
    const depthFade=clamp(1-vlen(p)/DUST_H,0.1,0.9);
    if(ship.speed>4){
      const c2=toCam(vadd(wp,vscale(ship.vel,streakT)));
      if(c2.z<NEAR)continue;
      const a=proj(c),b2=proj(c2);
      bucketSeg(a.x,a.y,b2.x,b2.y,'#8fb8c4',1,depthFade*0.7);
    }else{
      const a=proj(c);
      bucketSeg(a.x,a.y,a.x+VIEW.DPR,a.y,'#8fb8c4',1,depthFade*0.7);
    }
  }
  flushBuckets();

  renderCombat();
  renderCockpit();
  if(S.state!=='board')renderHUD();

  /* vignette */
  ctx.globalCompositeOperation='source-over';
  ctx.fillStyle=VIEW.vignette; ctx.fillRect(0,0,VIEW.W,VIEW.H);

  /* damage glitch: slice displacement + ghost double-image */
  if(S.glitchT>0.01){
    const g=S.glitchT;
    for(let i=0;i<3;i++){
      const sy=Math.random()*VIEW.H, h=(4+Math.random()*18)*VIEW.DPR;
      const dx=(Math.random()*2-1)*20*g*VIEW.DPR;
      ctx.drawImage(canvas,0,sy,VIEW.W,h,dx,sy,VIEW.W,h);
    }
    ctx.globalCompositeOperation='lighter'; ctx.globalAlpha=0.22*g;
    ctx.drawImage(canvas,3*g*VIEW.DPR,0);
    ctx.globalAlpha=1; ctx.globalCompositeOperation='source-over';
  }
}

export let lastT=performance.now();

export function loop(now){
  const dt=clamp((now-lastT)/1000,0.001,1/30);
  lastT=now;
  S.fps=lerp(S.fps,1/dt,0.05);
  update(dt);
  render(dt);
  readoutAcc+=dt;
  if(readoutAcc>0.25){
    readoutAcc=0;
    const rs=document.getElementById('r_spd');
    if(rs){
      rs.textContent=String(Math.round(ship.speed));
      document.getElementById('r_turn').textContent=Math.round(turnFactor(ship.speed)*100)+'%';
      document.getElementById('r_fps').textContent=String(Math.round(S.fps));
    }
  }
  requestAnimationFrame(loop);
}

export let readoutAcc=0;

requestAnimationFrame(loop);

window.__dw={
  ship,params,rocks,wreck,buoys,turnFactor,cornerSpeed,strafeAuthority,basis,
  enemies,shots,debris,HULLS,WEAPONS,
  spawnDart,killDart,resetCombat,cycleTarget,swapGun,leadTime,segSphere,enginePos,
  rcsLimit,rcsLocked,steerToward,qrot,
  CLAMP,CLAMP_RANGE,CLAMP_SPEED,CLAMP_TIME,TOW_DIST,clampInfo,clampTime,releaseTow,resetClamp,towPenalty,towing,updateClamp,
  POWER,PIP_MAX,PIP_TOTAL,SYSTEMS,addPip,balancePips,resetPower,powerMods,
  WALLET,UPGRADES,owned,upgradeCost,canBuy,buyUpgrade,earn,bankHaul,ejectPenalty,upgradeMods,hullMax,resetEconomy,resetRun,
  BOARD,RUN,CONTRACT_TYPES,makeContract,generateBoard,acceptContract,contractType,captureAllowed,inFlight,
  resolveBounty,creditSalvage,extract,failRun,returnToBoard,resetContracts,
  CLASSES,spawnEnemy,spawnContract,C,
  jumpIn,openBoard,tryExtract,canExtract,doEject,nearestBuoy,EXTRACT_RANGE,
  showBoard,hideBoard,boardVisible,selectOffer,moveSelection,selectedContract,acceptSelected,launchSelected,syncBoard,
  HITS,noteHit,updateHits,resetHits,renderHits,DAMAGE_KINDS,HIT_LIFE,MERGE_DEG,
  LIEN,LIEN_TIERS,SAVE,SAVE_KEY,saveCareer,loadCareer,serialize,applySave,wipeCareer,careerSummary,saveAvailable,persist,
  contactRows,UI,VIEW,renderHUD,I,buckets,renderLienStamp,
  get state(){return S.state;},
  get kills(){return C.kills;},
  get disabledCount(){return C.disabledCount;},
  get heat(){return C.heat;},
  get overheated(){return C.overheated;},
  get loadout(){return S.loadout;},
  set loadout(v){S.loadout=v;},
  get hull(){return S.activeHull;},
  set hull(v){if(HULLS[v])S.activeHull=v;},
  get target(){return currentTarget();},
  set firing(v){C.firing=!!v;},
  get firing(){return C.firing;},
  skipBoot(){S.state='play';S.playT=2;S.bootT=3;resetCombat();
    document.getElementById('engage').classList.add('hidden');},
  bark,
};
