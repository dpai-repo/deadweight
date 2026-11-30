/* Cockpit HUD and combat HUD (target box, lead pip, heat, interlock warning). */

import { V, clamp, vadd, vdot, vlen, vnorm, vscale, vsub } from './math.js';
import { BOOSTSPD, HULLS, MAXSPD, UI, WEAPONS } from './config.js';
import { S, cornerSpeed, rcsLimit, rcsLocked, ship } from './state.js';
import { buoys, rocks, wreck } from './world.js';
import { blip } from './audio.js';
import { barkState } from './barks.js';
import { C, currentTarget, enemies, leadTime } from './combat.js';
import { ctx } from './render.js';
import { NEAR, VIEW, bucketSeg, flushBuckets, hudSeg, proj, toCam, vtext } from './render.js';
import { renderHits } from './damage.js';
import { I } from './ui.js';
import { CLAMP, CLAMP_RANGE, CLAMP_TIME, clampInfo, clampTime, towing } from './clamp.js';
import { POWER, PIP_MAX, powerMods } from './power.js';
import { WALLET, hullMax } from './economy.js';
import { RUN } from './contracts.js';

/* Contact roster. Ordered exactly as TAB traverses (the `enemies` array
   order that cycleTarget walks), so pressing TAB visibly steps the highlight
   down one row. Sorting by distance instead would desync the two. */
export function contactRows(){
  const rows=[];
  /* Resolve through currentTarget() rather than reading C.targetId directly:
     after a spawn/reset the id is null until the next combat tick, and the
     roster must agree with the target box, which already falls back to
     pickTarget(). Otherwise the highlight is missing for a frame. */
  const sel=currentTarget();
  const selId=sel?sel.id:C.targetId;
  for(const e of enemies){
    if(e.dead)continue;
    rows.push({
      e, dist:vlen(vsub(e.pos,ship.pos)),
      selected:selId===e.id,
      state:e.state==='towed'?'TOWED':e.state==='disabled'?'DISABLED'
            :e.state==='flee'?'FLEEING':e.bounty?'BOUNTY':'ACTIVE',
    });
  }
  return rows;
}

function renderContacts(A,cx){
  const rows=contactRows();
  if(!rows.length)return;
  const x=20*VIEW.u;
  let y=138*VIEW.u;
  const live=rows.filter(r=>r.state!=='TOWED').length;
  vtext('CONTACTS '+String(live).padStart(2,'0'),x,y,10,UI.secondary,A(0.9));
  y+=16*VIEW.u;
  const maxRows=6;
  for(let i=0;i<Math.min(rows.length,maxRows);i++){
    const r=rows[i], e=r.e;
    const idx=String(i+1).padStart(2,'0');
    const name=(e.name||'CONTACT').slice(0,9).padEnd(9,' ');
    const dist=(Math.round(r.dist)+'m').padStart(6,' ');
    /* state colour: capture-ready is the one you're hunting for */
    const sc=r.state==='DISABLED'?UI.ion
            :r.state==='TOWED'?UI.green
            :r.state==='FLEEING'?UI.impact
            :r.state==='BOUNTY'?UI.primary
            :(RUN.active&&!RUN.active.type.canCapture?UI.muted:UI.secondary);
    const firing=!e.dead&&e.state==='attack'&&e.fireCool<0.2;
    const col=r.selected?UI.primary:UI.secondary;
    if(r.selected){
      /* left accent bar + tinted fill: readable peripherally */
      const w=210*VIEW.u,h=13*VIEW.u;
      ctx.globalAlpha=A(1);ctx.fillStyle=UI.rowFill;
      ctx.fillRect(x-4*VIEW.u,y-h/2,w,h);ctx.globalAlpha=1;
      hudSeg(x-6*VIEW.u,y-h/2,x-6*VIEW.u,y+h/2,UI.ion,2,A(0.95));
    }
    vtext((r.selected?'>':' ')+idx+' '+name+dist,x,y,10,col,A(r.selected?1:0.8));
    vtext('['+(firing?'FIRING':r.state)+']',x+214*VIEW.u,y,9,firing?UI.threat:sc,A(0.9));
    y+=15*VIEW.u;
  }
  if(rows.length>maxRows)
    vtext('+'+(rows.length-maxRows)+' MORE',x,y,9,UI.muted,A(0.7));
  flushBuckets();
}

export function renderCombatHUD(A){
  const cx=VIEW.W/2+VIEW.shX, cy=VIEW.H/2+VIEW.shY;
  const white=UI.primary, cyan=UI.cyan, dim=UI.structure,
        amber=UI.amber, green=UI.green, red=UI.threat, orange='#ff8c3a';
  const e=currentTarget();

  if(e){
    const rel=vsub(e.pos,ship.pos), dist=vlen(rel);
    const c=toCam(e.pos);
    const dis=e.state==='disabled';
    const boxCol=dis?'#8fa3ad':orange;
    if(c.z>NEAR){
      const p=proj(c);
      const rad=clamp(e.r*VIEW.focal/c.z,9*VIEW.u,150*VIEW.u);
      const k=rad*0.55;
      /* corner brackets */
      for(const sx of[-1,1])for(const sy of[-1,1]){
        hudSeg(p.x+sx*rad,p.y+sy*rad,p.x+sx*rad-sx*k,p.y+sy*rad,boxCol,1.3,A(0.9));
        hudSeg(p.x+sx*rad,p.y+sy*rad,p.x+sx*rad,p.y+sy*rad-sy*k,boxCol,1.3,A(0.9));
      }
      flushBuckets();
      const tx=p.x+rad+8*VIEW.u, ty=p.y-rad;
      vtext(e.name+(dis?' · DISABLED':''),tx,ty,10,e.bounty?'#e8f6ff':boxCol,A(0.95));
      if(e.bounty)vtext('◆ BOUNTY',tx,ty-13*VIEW.u,9,'#e8f6ff',A(0.9));
      vtext(Math.round(dist)+'m',tx,ty+13*VIEW.u,10,UI.muted,A(0.85));
      /* hull + engine bars */
      const bw=54*VIEW.u;
      const hf=clamp(e.hull/e.hullMax,0,1), ef=clamp(e.engines/e.engMax,0,1);
      hudSeg(tx,ty+24*VIEW.u,tx+bw,ty+24*VIEW.u,dim,1,A(0.5));
      hudSeg(tx,ty+24*VIEW.u,tx+bw*hf,ty+24*VIEW.u,red,2,A(0.9));
      hudSeg(tx,ty+32*VIEW.u,tx+bw,ty+32*VIEW.u,dim,1,A(0.5));
      hudSeg(tx,ty+32*VIEW.u,tx+bw*ef,ty+32*VIEW.u,ef>0?'#7ab8ff':'#405060',2,A(0.9));
      flushBuckets();
      vtext('HUL',tx+bw+5*VIEW.u,ty+24*VIEW.u,8,UI.muted,A(0.7));
      vtext('ENG',tx+bw+5*VIEW.u,ty+32*VIEW.u,8,UI.muted,A(0.7));
      /* lead pip */
      if(!dis){
        const w=WEAPONS[S.loadout];
        const t=leadTime(rel,vsub(e.vel,ship.vel),w.speed);
        if(t!=null){
          const aim=vadd(e.pos,vscale(vsub(e.vel,ship.vel),t));
          const lc=toCam(aim);
          if(lc.z>NEAR){
            const lp=proj(lc), r=4.5*VIEW.u;
            hudSeg(lp.x-r,lp.y-r,lp.x+r,lp.y+r,green,1.4,A(0.9));
            hudSeg(lp.x-r,lp.y+r,lp.x+r,lp.y-r,green,1.4,A(0.9));
            flushBuckets();
          }
        }
      }
    }else{
      /* off-screen arrow toward target */
      const B=VIEW.camB;
      const rx=vdot(rel,B.r), ry=vdot(rel,B.u);
      const ang=Math.atan2(-ry,rx);
      const R=Math.min(VIEW.W,VIEW.H)*0.34;
      const ax=cx+Math.cos(ang)*R, ay=cy+Math.sin(ang)*R;
      const s=8*VIEW.u;
      hudSeg(ax,ay,ax-Math.cos(ang-0.4)*s,ay-Math.sin(ang-0.4)*s,boxCol,1.5,A(0.85));
      hudSeg(ax,ay,ax-Math.cos(ang+0.4)*s,ay-Math.sin(ang+0.4)*s,boxCol,1.5,A(0.85));
      flushBuckets();
    }
  }

  /* weapon + heat (right, under hull) */
  const w=WEAPONS[S.loadout];
  const wx=VIEW.W-64*VIEW.u, wy=VIEW.H*0.34+VIEW.H*0.24+40*VIEW.u;
  vtext(w.name,wx+6*VIEW.u,wy,15,C.overheated?red:w.color,A(1),'right','bold');
  vtext(w.desc.toUpperCase(),wx+6*VIEW.u,wy+17*VIEW.u,9,UI.sublabel,A(0.9),'right');
  const hw=54*VIEW.u, hx0=wx-hw+6*VIEW.u;
  /* visible track at zero heat, so the bar reads as a gauge not a gap */
  hudSeg(hx0,wy+30*VIEW.u,hx0+hw,wy+30*VIEW.u,UI.track,2.4,A(0.85));
  if(C.heat>0.001)
    hudSeg(hx0,wy+30*VIEW.u,hx0+hw*C.heat,wy+30*VIEW.u,C.overheated?red:(C.heat>0.75?amber:cyan),2.4,A(0.95));
  flushBuckets();
  vtext(C.overheated?'OVERHEAT':'HEAT',wx+6*VIEW.u,wy+44*VIEW.u,9,C.overheated?red:UI.muted,A(0.85),'right');

  /* tally */
  vtext('KILLS '+String(C.kills).padStart(2,'0')+'   DISABLED '+String(C.disabledCount).padStart(2,'0')
        +'   CAPTURED '+String(CLAMP.captures).padStart(2,'0'),
        20*VIEW.u,54*VIEW.u,11,(C.kills||C.disabledCount||CLAMP.captures)?green:UI.secondary,A(0.95));
  vtext('[LMB/F] FIRE  [TAB] TARGET  [G] SWAP GUN  [C] CLAMP  [X] RELEASE',20*VIEW.u,70*VIEW.u,11,UI.hint,A(0.9));
  /* wallet: banked vs at-risk haul. The distinction is the stake. */
  vtext('BANK '+WALLET.salvage+' cr',20*VIEW.u,88*VIEW.u,11,UI.primary,A(0.95));
  if(WALLET.haul>0){
    const pulse=0.75+0.25*Math.abs(Math.sin(S.simT*2));
    vtext('HAUL '+WALLET.haul+' cr  · AT RISK',20*VIEW.u,105*VIEW.u,11,amber,A(0.95)*pulse);
  }
  if(CLAMP.salvage>0)
    vtext('TOWED VALUE '+CLAMP.salvage+' cr',20*VIEW.u,121*VIEW.u,9,UI.muted,A(0.85));
  renderContacts(A,cx);

  /* ---- contract strip ---- */
  if(RUN.active){
    const c=RUN.active;
    vtext(c.id+' · '+c.type.label+' · '+c.callsign,
          cx,20*VIEW.u,11,c.type.color,A(0.9),'center');
    if(RUN.phase==='inflight'){
      const pay=c.type.canCapture
        ? ('KILL '+c.killPay+' cr   /   CAPTURE '+c.capturePay+' cr')
        : ('KILL '+c.killPay+' cr   /   NO PILOT ABOARD');
      vtext(pay,cx,36*VIEW.u,9,UI.muted,A(0.75),'center');
    }else if(RUN.phase==='resolved'){
      const blink=0.6+0.4*Math.abs(Math.sin(S.simT*4));
      vtext(RUN.message,cx,36*VIEW.u,11,green,A(0.95),'center');
      vtext('RETURN TO A NAV BUOY · HOLD [J] TO EXTRACT',cx,52*VIEW.u,9,amber,A(0.85)*blink,'center');
    }
  }

  /* ---- reactor pips (bottom centre-left) ---- */
  {
    const px=cx-108*VIEW.u, py=VIEW.H-96*VIEW.u;
    const cols={guns:'#ff5a5a',shields:'#7ab8ff',engines:'#7dffa8'};
    const labels={guns:'GUN',shields:'SHD',engines:'ENG'};
    let row=0;
    for(const sys of ['guns','shields','engines']){
      const y=py+row*13*VIEW.u;
      vtext(labels[sys],px,y,8,UI.muted,A(0.75));
      for(let i=0;i<PIP_MAX;i++){
        const on=i<POWER[sys];
        const bx=px+30*VIEW.u+i*9*VIEW.u;
        if(on){
          hudSeg(bx,y-4*VIEW.u,bx+6*VIEW.u,y-4*VIEW.u,cols[sys],3.4,A(0.98));
        }else{
          /* unallocated capacity must be visible peripherally: a filled
             dark pip with a lit edge, not a near-black gap */
          hudSeg(bx,y-4*VIEW.u,bx+6*VIEW.u,y-4*VIEW.u,UI.pipOff,3.4,A(0.95));
          hudSeg(bx,y-6*VIEW.u,bx+6*VIEW.u,y-6*VIEW.u,UI.pipEdge,1,A(0.7));
          hudSeg(bx,y-2*VIEW.u,bx+6*VIEW.u,y-2*VIEW.u,UI.pipEdge,1,A(0.7));
        }
      }
      row++;
    }
    flushBuckets();
    vtext('[1/2/3] POWER  [0] BALANCE',px,py+42*VIEW.u,9,UI.hint,A(0.8));
  }

  /* ---- clamp: eligibility prompt, channel ring, tow status ---- */
  const ci=clampInfo();
  if(towing()){
    vtext('TOWED · '+(CLAMP.towed?CLAMP.towed.name:''),cx,VIEW.H*0.13,12,green,A(0.9),'center');
    vtext('HANDLING -40% TURN / -30% SPEED · AFTERBURNER INHIBITED · [X] RELEASE',
          cx,VIEW.H*0.13+16*VIEW.u,8,UI.muted,A(0.75),'center');
  }else if(ci.e&&ci.e.state==='disabled'){
    const col=ci.ok?green:amber;
    vtext(ci.reason,cx,VIEW.H*0.76,12,col,A(0.9),'center');
    if(ci.ok&&ci.dist!=null)
      vtext(Math.round(ci.dist)+'m · REL '+Math.round(ci.rel)+' u/s',cx,VIEW.H*0.76+16*VIEW.u,9,UI.muted,A(0.75),'center');
  }
  if(CLAMP.progress>0){
    const rr=34*VIEW.u, segs=32, done=Math.floor(CLAMP.progress*segs);
    for(let i=0;i<segs;i++){
      const a1=(i/segs)*Math.PI*2-Math.PI/2, a2=((i+0.6)/segs)*Math.PI*2-Math.PI/2;
      hudSeg(cx+Math.cos(a1)*rr,cy+Math.sin(a1)*rr,
                cx+Math.cos(a2)*rr,cy+Math.sin(a2)*rr,
                i<done?green:dim,2,A(i<done?0.95:0.35));
    }
    flushBuckets();
    vtext('CLAMPING '+Math.round(CLAMP.progress*100)+'%',cx,cy+rr+16*VIEW.u,11,green,A(0.95),'center');
  }

  /* RCS interlock warning — the hull's own excuse */
  if(ship.strafe&&rcsLocked()){
    const blink=0.55+0.45*Math.abs(Math.sin(S.simT*7));
    vtext('RCS INTERLOCK',cx,VIEW.H*0.70,13,red,A(0.95)*blink,'center');
    vtext(HULLS[S.activeHull].reason,cx,VIEW.H*0.70+18*VIEW.u,9,amber,A(0.85),'center');
  }
  /* lockout band on the speed tape */
  const tx=64*VIEW.u, ty0=VIEW.H*0.30, th=VIEW.H*0.34;
  const lockY=ty0+th*(1-rcsLimit()/BOOSTSPD);
  hudSeg(tx-9*VIEW.u,lockY,tx+7*VIEW.u,lockY,red,1,A(0.55));
  flushBuckets();
  vtext('RCS',tx-12*VIEW.u,lockY,7,red,A(0.6),'right');
}

export function renderHUD(){
  const hudIn=clamp((S.playT-0.15)/1.1,0,1);
  const A=a=>a*hudIn;
  const flick=(Math.random()<0.02&&S.glitchT>0)?0.3:1;
  const cx=VIEW.W/2+VIEW.shX, cy=VIEW.H/2+VIEW.shY;
  const white=UI.primary, cyan=UI.cyan, dim=UI.structure,
        amber=UI.amber, green=UI.green, red=UI.threat;

  /* nose marker (where the ship points) */
  const nr=6*VIEW.u;
  hudSeg(cx-nr,cy,cx-nr*0.4,cy,white,1.3,A(0.9));
  hudSeg(cx+nr*0.4,cy,cx+nr,cy,white,1.3,A(0.9));
  hudSeg(cx,cy-nr,cx,cy-nr*0.4,white,1.3,A(0.9));
  hudSeg(cx,cy+nr*0.4,cx,cy+nr,white,1.3,A(0.9));

  /* RCS chevron: lit on the active strafe side */
  if(ship.strafe){
    const s=ship.strafe, ox=cx+s*26*VIEW.u, sz=5*VIEW.u;
    const ca=A(0.5+0.4*Math.abs(Math.sin(S.simT*8)));
    hudSeg(ox-s*sz,cy-sz,ox,cy,amber,1.4,ca);
    hudSeg(ox,cy,ox-s*sz,cy+sz,amber,1.4,ca);
  }

  /* mouse reticle (turn command) */
  if(ship.mouseIn){
    /* Mouse coords are CSS px; the backing store is CSS×DPR. Do NOT use
       VIEW.u here — the extra uiScale factor would slide the reticle off
       the cursor (worse the further right/down, worse at large uiScale).
       Only the reticle's SIZE scales with u. */
    const rx=I.mouseX*VIEW.DPR+VIEW.shX, ry=I.mouseY*VIEW.DPR+VIEW.shY, rr=10*VIEW.u;
    const n=10;
    for(let i=0;i<n;i++){
      const a1=(i/n)*Math.PI*2, a2=((i+0.55)/n)*Math.PI*2;
      hudSeg(rx+Math.cos(a1)*rr,ry+Math.sin(a1)*rr,
                rx+Math.cos(a2)*rr,ry+Math.sin(a2)*rr,cyan,1.2,A(0.8));
    }
    hudSeg(rx-1.5*VIEW.u,ry,rx+1.5*VIEW.u,ry,cyan,1.2,A(0.8));
    const dx=rx-cx,dy=ry-cy;
    if(Math.hypot(dx,dy)>60*VIEW.u)
      hudSeg(cx+dx*0.15,cy+dy*0.15,cx+dx*0.85,cy+dy*0.85,dim,1,A(0.35));
  }

  /* incoming-damage ring: bearing + type, pinned to the reticle so you can
     read a threat without looking away from where you're aiming */
  renderHits(hudSeg,cx,cy,110*VIEW.u,A,VIEW.u);
  flushBuckets();

  /* prograde marker: velocity vector — the drift telltale */
  if(ship.speed>5){
    const vd=vnorm(ship.vel), c=V(vdot(vd,VIEW.camB.r),vdot(vd,VIEW.camB.u),vdot(vd,VIEW.camB.f));
    if(c.z>0.1){
      const p=proj(c), r=5*VIEW.u;
      const n=8;
      for(let i=0;i<n;i++){
        const a1=(i/n)*Math.PI*2,a2=((i+0.6)/n)*Math.PI*2;
        hudSeg(p.x+Math.cos(a1)*r,p.y+Math.sin(a1)*r,
                  p.x+Math.cos(a2)*r,p.y+Math.sin(a2)*r,green,1.2,A(0.85));
      }
      hudSeg(p.x-r,p.y,p.x-r*1.8,p.y,green,1.2,A(0.85));
      hudSeg(p.x+r,p.y,p.x+r*1.8,p.y,green,1.2,A(0.85));
      hudSeg(p.x,p.y-r,p.x,p.y-r*1.8,green,1.2,A(0.85));
    }
  }
  flushBuckets();

  /* speed tape (left) with corner-speed band */
  const tx=64*VIEW.u, ty0=VIEW.H*0.30, th=VIEW.H*0.34;
  const spdFrac=clamp(ship.speed/BOOSTSPD,0,1);
  const cornerY=ty0+th*(1-cornerSpeed()/BOOSTSPD);
  const maxY=ty0+th*(1-MAXSPD/BOOSTSPD);
  hudSeg(tx,ty0,tx,ty0+th,dim,1.2,A(0.8));
  // corner band: bracket around corner speed
  hudSeg(tx-7*VIEW.u,cornerY-5*VIEW.u,tx-7*VIEW.u,cornerY+5*VIEW.u,cyan,1.4,A(0.9));
  hudSeg(tx-7*VIEW.u,cornerY-5*VIEW.u,tx-3*VIEW.u,cornerY-5*VIEW.u,cyan,1.4,A(0.9));
  hudSeg(tx-7*VIEW.u,cornerY+5*VIEW.u,tx-3*VIEW.u,cornerY+5*VIEW.u,cyan,1.4,A(0.9));
  hudSeg(tx-3*VIEW.u,cornerY,tx+3*VIEW.u,cornerY,cyan,1,A(0.5));
  // max-speed tick
  hudSeg(tx-3*VIEW.u,maxY,tx+5*VIEW.u,maxY,dim,1,A(0.7));
  // current speed fill
  const sy=ty0+th*(1-spdFrac);
  hudSeg(tx,sy,tx,ty0+th,white,2.2,A(0.9));
  hudSeg(tx-4*VIEW.u,sy,tx+4*VIEW.u,sy,white,1.6,A(1));
  // throttle setting caret (amber, right side)
  const thrY=ty0+th*(1-ship.throttle*MAXSPD/BOOSTSPD);
  hudSeg(tx+5*VIEW.u,thrY,tx+10*VIEW.u,thrY-4*VIEW.u,amber,1.4,A(0.9));
  hudSeg(tx+5*VIEW.u,thrY,tx+10*VIEW.u,thrY+4*VIEW.u,amber,1.4,A(0.9));
  // boost capacitor segments
  const by=ty0+th+18*VIEW.u;
  for(let i=0;i<8;i++){
    const on=ship.cap>i/8;
    const bx=tx-6*VIEW.u+i*5*VIEW.u;
    hudSeg(bx,by,bx,by+8*VIEW.u,on?(ship.boosting?amber:cyan):dim,2,A(on?0.9:0.35));
  }
  flushBuckets();
  vtext('SPD',tx-6*VIEW.u,ty0-26*VIEW.u,10,UI.secondary,A(0.95));
  vtext(String(Math.round(ship.speed)).padStart(3,'0'),tx-6*VIEW.u,ty0-12*VIEW.u,15,white,A(0.95));
  vtext('THR '+Math.round(ship.throttle*100)+'%',tx-6*VIEW.u,ty0+th+52*VIEW.u,10,amber,A(0.8));
  vtext('BOOST',tx-6*VIEW.u,by+16*VIEW.u,9,UI.secondary,A(0.85));

  /* hull bar (right) */
  const hx=VIEW.W-64*VIEW.u, hh=VIEW.H*0.24, hy0=VIEW.H*0.34;
  const hmax=hullMax();
  const hullCol=ship.hull>hmax*0.6?green:(ship.hull>hmax*0.3?amber:red);
  hudSeg(hx,hy0,hx,hy0+hh,dim,1.2,A(0.8));
  const hfy=hy0+hh*(1-ship.hull/hmax);
  hudSeg(hx,hfy,hx,hy0+hh,hullCol,2.2,A(0.9)*flick);
  flushBuckets();
  vtext('HULL',hx+6*VIEW.u,hy0-26*VIEW.u,10,UI.secondary,A(0.95),'right');
  vtext(Math.round(ship.hull/hmax*100)+'%',hx+6*VIEW.u,hy0-12*VIEW.u,15,hullCol,A(0.95)*flick,'right');
  vtext('SENSOR 61%',hx+6*VIEW.u,hy0+hh+16*VIEW.u,9,UI.muted,A(0.85)*flick,'right');

  /* radar: Elite-style oval with vertical stems */
  const rx0=118*VIEW.u, ry0=VIEW.H-96*VIEW.u, RX=82*VIEW.u, RY=30*VIEW.u, range=1100, stem=26*VIEW.u;
  const rn=26;
  for(let i=0;i<rn;i++){
    const a1=(i/rn)*Math.PI*2,a2=((i+0.7)/rn)*Math.PI*2;
    hudSeg(rx0+Math.cos(a1)*RX,ry0+Math.sin(a1)*RY,
              rx0+Math.cos(a2)*RX,ry0+Math.sin(a2)*RY,dim,1,A(0.8));
  }
  hudSeg(rx0-4*VIEW.u,ry0,rx0+4*VIEW.u,ry0,cyan,1,A(0.9));
  hudSeg(rx0,ry0-3*VIEW.u,rx0,ry0+3*VIEW.u,cyan,1,A(0.9));
  const blip=(p,col,square)=>{
    const rel=toCam(p);
    const nx=rel.x/range, nz=rel.z/range;
    let L=Math.hypot(nx,nz);
    if(L>1){ if(!square)return; }
    const k=L>1?1/L:1;
    const px=rx0+nx*k*RX, py=ry0-nz*k*RY;
    const hy=clamp(rel.y/range,-1,1)*stem;
    hudSeg(px,py,px,py-hy,col,1,A(0.55));
    if(square){
      const s=3*VIEW.u;
      hudSeg(px-s,py-hy-s,px+s,py-hy-s,col,1.2,A(0.95));
      hudSeg(px+s,py-hy-s,px+s,py-hy+s,col,1.2,A(0.95));
      hudSeg(px+s,py-hy+s,px-s,py-hy+s,col,1.2,A(0.95));
      hudSeg(px-s,py-hy+s,px-s,py-hy-s,col,1.2,A(0.95));
    }else{
      hudSeg(px-1.2*VIEW.u,py-hy,px+1.2*VIEW.u,py-hy,col,1.6,A(0.85));
    }
  };
  for(const rk of rocks)if(vlen(vsub(rk.pos,ship.pos))<range)blip(rk.pos,'#6a8f7a',false);
  for(const b of buoys)blip(b.pos,amber,false);
  blip(wreck.pos,cyan,true);
  flushBuckets();
  vtext('SCOPE',rx0,ry0+RY+14*VIEW.u,9,UI.secondary,A(0.8),'center');

  /* nav readout: nearest buoy + wreck range (shifts left when tune panel open) */
  const panelOpen=!document.getElementById('panel').classList.contains('hidden');
  const navX=VIEW.W-20*VIEW.u-(panelOpen?252*VIEW.u:0);
  let nearest=buoys[0],nd=1e9;
  for(const b of buoys){const d=vlen(vsub(b.pos,ship.pos));if(d<nd){nd=d;nearest=b;}}
  const wd=vlen(vsub(wreck.pos,ship.pos));
  vtext('BUOY '+nearest.name+'  '+Math.round(nd)+'m',navX,20*VIEW.u,11,amber,A(0.8),'right');
  vtext('WRECK  '+Math.round(wd)+'m',navX,36*VIEW.u,11,UI.muted,A(0.8),'right');

  /* title block */
  vtext('DEADWEIGHT // M2 CONTRACTS',20*VIEW.u,20*VIEW.u,11,UI.secondary,A(0.95));
  vtext("POCKET K-7 'DRIFTWOOD'",20*VIEW.u,36*VIEW.u,10,UI.muted,A(0.85));

  /* warnings */
  const blink=Math.sin(S.simT*6)>0?1:0.25;
  if(S.boundaryWarn)vtext('— SENSOR RANGE LIMIT · RETURN —',cx,VIEW.H*0.16,13,amber,A(0.95)*blink,'center');
  if(ship.hull<hullMax()*0.3)vtext('HULL CRITICAL',cx,VIEW.H*0.20,13,red,A(0.95)*blink,'center');
  /* extraction proximity cue — only once the bounty is resolved */
  if(RUN.phase==='resolved'){
    let nd=1e9,nb=null;
    for(const b of buoys){const d=vlen(vsub(b.pos,ship.pos));if(d<nd){nd=d;nb=b;}}
    const near=nd<260;
    vtext((near?'IN RANGE · ':'')+'BUOY '+nb.name+'  '+Math.round(nd)+'m'+(near?'  — [J] EXTRACT':''),
          cx,VIEW.H*0.24,11,near?green:amber,A(0.9),'center');
  }

  /* AI bark line, typed */
  if(barkState.text){
    const chars=Math.floor(barkState.t*45);
    const shown=barkState.text.slice(0,chars);
    const done=chars>=barkState.text.length;
    if(!done||barkState.t<barkState.text.length/45+4){
      const bf=(Math.random()<0.03)?0.5:1;
      vtext('SYS> '+shown+(done?'':'_'),cx,VIEW.H-46*VIEW.u,12,cyan,A(0.9)*bf,'center');
    }
  }
  vtext('[T] TUNE   [H] HELP   [B] BOARD',cx,VIEW.H-24*VIEW.u,10,UI.hint,A(0.8),'center');
  renderCombatHUD(A);
}
