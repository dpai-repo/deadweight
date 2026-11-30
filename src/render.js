/* Canvas 2D vector pipeline: projection, clipping, glow buckets, solids, scene. */

import { V, clamp, qrot, vadd, vdot, vlen, vnorm, vscale, vsub } from './math.js';
import { BARKS, UI, WEAPONS } from './config.js';
import { S, params, ship } from './state.js';
import { bark } from './barks.js';
import { debris, enemies, enginePos, resetCombat, shots } from './combat.js';
import { LIEN, LIEN_TIERS } from './save.js';

export const VIEW = {
  W:1280, H:720, DPR:1, focal:500, vignette:null,
  camB:null, camPos:null, shX:0, shY:0, u:1,
  /* Unified UI scale. Canvas HUD and DOM overlays both read this so the
     contract board and the reticle grow together from 720p to 4K.
     Note it is derived from CSS height, not device pixels — otherwise a
     retina laptop would double-scale text that DPR already handles. */
  scale:1, uiScale:1,
};

export const canvas=document.getElementById('game');

export const ctx=canvas.getContext('2d');

export function resize(){
  VIEW.DPR=Math.min(window.devicePixelRatio||1,1.75);
  VIEW.W=Math.floor(window.innerWidth*VIEW.DPR); VIEW.H=Math.floor(window.innerHeight*VIEW.DPR);
  canvas.width=VIEW.W; canvas.height=VIEW.H;
  /* Scale from CSS pixels so DPR and uiScale stay independent: DPR handles
     crispness, uiScale handles layout size. */
  const cssH=window.innerHeight||720;
  VIEW.scale=Math.max(0.75,Math.min(2.2,cssH/900));
  VIEW.uiScale=VIEW.scale;
  /* u = the HUD layout unit. Every HUD offset/radius/line width is expressed
     in u so one factor moves the whole overlay; DPR alone keeps the world
     projection crisp without inflating the UI on retina. */
  VIEW.u=VIEW.DPR*VIEW.scale;
  if(typeof document!=='undefined'&&document.documentElement&&document.documentElement.style)
    document.documentElement.style.setProperty('--ui-scale',String(VIEW.scale));
  VIEW.vignette=ctx.createRadialGradient(VIEW.W/2,VIEW.H/2,Math.min(VIEW.W,VIEW.H)*0.38,VIEW.W/2,VIEW.H/2,Math.max(VIEW.W,VIEW.H)*0.72);
  VIEW.vignette.addColorStop(0,'rgba(0,0,0,0)'); VIEW.vignette.addColorStop(1,'rgba(0,0,0,0.55)');
}

window.addEventListener('resize',resize); resize();

export function renderCombat(){
  for(const e of enemies){
    const d=vlen(vsub(e.pos,ship.pos));
    if(d>2400)continue;
    const dis=e.state==='disabled', tow=e.state==='towed';
    /* colour is the class system; a bounty gets a white core so the mark
       reads before the name tag does */
    const base=e.bounty?'#e8f6ff':(e.cls?e.cls.color:'#ff8c3a');
    const col=e.flash>0?'#ffffff':(tow?'#7dffa8':(dis?'#6f7f8a':base));
    const alpha=(dis||tow)?0.6:0.95;
    if(tow){
      // tow line from our nose to the hulk
      seg3(vadd(ship.pos,vscale(VIEW.camB.f,6)),e.pos,'#7dffa8',1.2,0.5);
    }
    if(params.solid)drawSolid(e,e.pos,e.r,col,'#050302',1.2,alpha,e.q);
    else drawWire(e,e.pos,e.r,col,1.2,alpha,e.q);
    /* engine glow: a live thruster tick, dark when disabled or towed */
    if(!dis&&!tow){
      const ep=enginePos(e), c=toCam(ep);
      if(c.z>NEAR){
        const p=proj(c), s=2.5*VIEW.DPR;
        bucketSeg(p.x-s,p.y,p.x+s,p.y,'#ffd9a0',1.6,0.8);
      }
    }
    flushBuckets();
  }
  for(const s of shots){
    const tail=vsub(s.pos,vscale(vnorm(s.vel),s.owner==='p'?26:20));
    const col=s.owner==='e'?'#ff6a4a':WEAPONS[s.kind].color;
    seg3(tail,s.pos,col,s.owner==='p'?1.8:1.6,0.95);
  }
  for(const d of debris){
    const a=clamp(d.life/d.max,0,1);
    seg3(vadd(d.pos,d.a),vadd(d.pos,d.b),'#ff8c3a',1.2,0.85*a);
  }
  flushBuckets();
}

export const NEAR=0.5;

export function toCam(p){
  const d=vsub(p,VIEW.camPos);
  return V(vdot(d,VIEW.camB.r),vdot(d,VIEW.camB.u),vdot(d,VIEW.camB.f));
}

export function proj(c){return {x:VIEW.W/2+c.x*VIEW.focal/c.z+VIEW.shX, y:VIEW.H/2-c.y*VIEW.focal/c.z+VIEW.shY};}

export function seg3(a,b,color,w,alpha){
  let ca=toCam(a),cb=toCam(b);
  if(ca.z<NEAR&&cb.z<NEAR)return;
  if(ca.z<NEAR||cb.z<NEAR){
    const t=(NEAR-ca.z)/(cb.z-ca.z);
    const m=V(ca.x+(cb.x-ca.x)*t, ca.y+(cb.y-ca.y)*t, NEAR);
    if(ca.z<NEAR)ca=m; else cb=m;
  }
  const pa=proj(ca),pb=proj(cb);
  let j=S.glitchT>0?S.glitchT*3*VIEW.DPR:0;
  const jx=()=>j?(Math.random()*2-1)*j:0;
  bucketSeg(pa.x+jx(),pa.y+jx(),pb.x+jx(),pb.y+jx(),color,w,alpha);
}

export const buckets=new Map();

export function bucketSeg(x1,y1,x2,y2,color,w,a){
  if(a<=0.01)return;
  const key=color+'|'+w+'|'+a.toFixed(2);
  let b=buckets.get(key);
  if(!b){b={color,w,a,segs:[]};buckets.set(key,b);}
  b.segs.push(x1,y1,x2,y2);
}

/* HUD strokes scale with the UI unit; world wireframe stays on DPR so the
   scene's line weight is a rendering choice, not a layout one. Same bucket,
   so HUD and world segments still batch and glow identically. */
export function hudSeg(x1,y1,x2,y2,color,w,a){
  bucketSeg(x1,y1,x2,y2,color,w*(VIEW.scale||1),a);
}

export function flushBuckets(){
  ctx.globalCompositeOperation='lighter';
  ctx.lineCap='round';
  for(const b of buckets.values()){
    ctx.beginPath();
    const s=b.segs;
    for(let i=0;i<s.length;i+=4){ctx.moveTo(s[i],s[i+1]);ctx.lineTo(s[i+2],s[i+3]);}
    ctx.strokeStyle=b.color;
    ctx.lineWidth=b.w*3*VIEW.DPR; ctx.globalAlpha=b.a*0.22; ctx.stroke();
    ctx.lineWidth=b.w*VIEW.DPR; ctx.globalAlpha=b.a; ctx.stroke();
  }
  buckets.clear();
  ctx.globalAlpha=1; ctx.globalCompositeOperation='source-over';
}

export function vtext(str,x,y,size,color,alpha,align,weight){
  if(alpha<=0.01)return;
  const px=Math.max(1,Math.round(size*(VIEW.u||VIEW.DPR)));
  ctx.font=(weight?weight+' ':'')+px+'px ui-monospace,Menlo,Consolas,monospace';
  ctx.textAlign=align||'left'; ctx.textBaseline='middle';
  ctx.globalAlpha=alpha; ctx.fillStyle=color;
  ctx.shadowColor=color; ctx.shadowBlur=7*(VIEW.u||VIEW.DPR);
  ctx.fillText(str,x,y);
  ctx.shadowBlur=0; ctx.globalAlpha=1;
}

export function drawSolid(obj,pos,radius,edgeColor,fillColor,edgeW,edgeA,q){
  const wv=obj.mesh.verts.map(v=>vadd(pos,qrot(q,vscale(v,radius))));
  const cv=wv.map(toCam);
  const front=[];
  for(let i=0;i<obj.mesh.faces.length;i++){
    const f=obj.mesh.faces[i];
    const nW=qrot(q,obj.mesh.normals[i]);
    const cenW=vscale(vadd(vadd(wv[f[0]],wv[f[1]]),wv[f[2]]),1/3);
    if(vdot(nW,vsub(cenW,VIEW.camPos))>=0)continue; // backface
    const z=(cv[f[0]].z+cv[f[1]].z+cv[f[2]].z)/3;
    front.push({f,z});
  }
  front.sort((a,b)=>b.z-a.z);
  ctx.globalCompositeOperation='source-over';
  for(const {f} of front){
    if(cv[f[0]].z<NEAR||cv[f[1]].z<NEAR||cv[f[2]].z<NEAR)continue;
    const p0=proj(cv[f[0]]),p1=proj(cv[f[1]]),p2=proj(cv[f[2]]);
    ctx.beginPath(); ctx.moveTo(p0.x,p0.y); ctx.lineTo(p1.x,p1.y); ctx.lineTo(p2.x,p2.y);
    ctx.closePath(); ctx.fillStyle=fillColor; ctx.fill();
  }
  for(const {f} of front){
    for(let i=0;i<3;i++){
      const a=f[i],b=f[(i+1)%3];
      seg3(wv[a],wv[b],edgeColor,edgeW,edgeA);
    }
  }
}

export function drawWire(obj,pos,radius,edgeColor,edgeW,edgeA,q){
  const wv=obj.mesh.verts.map(v=>vadd(pos,qrot(q,vscale(v,radius))));
  for(const [a,b] of obj.mesh.edges)seg3(wv[a],wv[b],edgeColor,edgeW,edgeA);
}

export function renderCockpit(){
  const swayX=clamp(-ship.w.y*40-(ship.strafe||0)*4,-9,9)*VIEW.DPR, swayY=clamp(ship.w.x*40,-7,7)*VIEW.DPR;
  const c='#1e5f6e', hi='#3a8fa3';
  const X=x=>x*VIEW.W+swayX, Y=y=>y*VIEW.H+swayY;
  const S=(x1,y1,x2,y2,col,w,a)=>bucketSeg(X(x1),Y(y1),X(x2),Y(y2),col,w,a);
  // corner struts
  S(0,0.16,0.09,0.30,c,1.4,0.9); S(0.09,0.30,0.115,0.62,c,1.4,0.9);
  S(1,0.16,0.91,0.30,c,1.4,0.9); S(0.91,0.30,0.885,0.62,c,1.4,0.9);
  S(0,0.16,0.055,0.10,hi,1,0.7); S(1,0.16,0.945,0.10,hi,1,0.7);
  S(0.115,0.62,0.16,0.80,c,1.4,0.9); S(0.885,0.62,0.84,0.80,c,1.4,0.9);
  // top frame ticks
  S(0.30,0,0.33,0.045,c,1,0.6); S(0.70,0,0.67,0.045,c,1,0.6);
  S(0.46,0,0.47,0.03,c,1,0.5); S(0.54,0,0.53,0.03,c,1,0.5);
  flushBuckets();
  // dash: filled black polygon so world doesn't bleed through
  ctx.globalCompositeOperation='source-over';
  ctx.beginPath();
  ctx.moveTo(X(0),Y(1)); ctx.lineTo(X(0),Y(0.86)); ctx.lineTo(X(0.16),Y(0.80));
  ctx.lineTo(X(0.36),Y(0.88)); ctx.lineTo(X(0.64),Y(0.88)); ctx.lineTo(X(0.84),Y(0.80));
  ctx.lineTo(X(1),Y(0.86)); ctx.lineTo(X(1),Y(1)); ctx.closePath();
  ctx.fillStyle='#010304'; ctx.fill();
  S(0,0.86,0.16,0.80,hi,1.2,0.9); S(0.16,0.80,0.36,0.88,c,1.2,0.9);
  S(0.36,0.88,0.64,0.88,hi,1.2,0.9); S(0.64,0.88,0.84,0.80,c,1.2,0.9);
  S(0.84,0.80,1,0.86,hi,1.2,0.9);
  // dash detail: rivets / seams
  S(0.40,0.92,0.60,0.92,c,1,0.4); S(0.42,0.955,0.58,0.955,c,1,0.3);
  flushBuckets();
  renderLienStamp(X,Y,S);
}

/* The lienholder's stamp: a riveted plate on the dash, diegetic proof the
   hull is financed. At CURRENT it is wallpaper-dim; each escalation makes
   it louder, and Special Assets turns it red. Paying the lien off flips it
   to TITLE CLEAR — the one moment Meridian's plate says something you own. */
export function renderLienStamp(X,Y,S){
  const t=LIEN_TIERS[LIEN.tier];
  const clear=LIEN.paid>=LIEN.principal;
  const col=clear?UI.green:(LIEN.tier>=3?UI.threat:(LIEN.tier>=1?UI.amber:UI.muted));
  const a=clear?0.9:(0.32+LIEN.tier*0.16);
  const x0=0.205,x1=0.365,y0=0.902,y1=0.972;
  // plate frame + rivets
  S(x0,y0,x1,y0,col,1,a*0.8); S(x0,y1,x1,y1,col,1,a*0.8);
  S(x0,y0,x0,y1,col,1,a*0.8); S(x1,y0,x1,y1,col,1,a*0.8);
  S(x0+0.006,y0+0.008,x0+0.010,y0+0.008,col,1,a); S(x1-0.010,y0+0.008,x1-0.006,y0+0.008,col,1,a);
  flushBuckets();
  const tx=X(x0+0.012), w=7.5;
  vtext(clear?'TITLE CLEAR':LIEN.holder,tx,Y(y0+0.018),w,col,a,'left','bold');
  vtext(clear?'NO LIEN RECORDED · ACCT '+LIEN.acct
             :t.stamp+' · ACCT '+LIEN.acct,tx,Y(y0+0.040),w-1,col,a*0.9);
  if(!clear&&LIEN.tier>0)
    vtext(t.division,tx,Y(y0+0.058),w-1.5,col,a*0.75);
}

export function renderEngageBackdrop(){
  // slow drifting starfield behind the overlay
  const t=performance.now()/1000;
  ctx.globalCompositeOperation='lighter';
  for(let i=0;i<120;i++){
    const a=i*2.399+t*0.02, r=(i*53%Math.min(VIEW.W,VIEW.H))*0.9;
    const x=VIEW.W/2+Math.cos(a)*r*1.4, y=VIEW.H/2+Math.sin(a)*r;
    ctx.globalAlpha=0.25+(i%5)*0.12; ctx.fillStyle='#9fd8ff';
    ctx.fillRect(x,y,VIEW.DPR,VIEW.DPR);
  }
  ctx.globalAlpha=1; ctx.globalCompositeOperation='source-over';
}

export const BOOT_LINES=[
  'HARDLIGHT ARRAY 61% — RECALIBRATING',
  'PHOSPHOR DECAY: NOMINAL-ish',
  'CLAMP: READY',
  'LIEN STATUS: ACTIVE',
  'SENSOR REFRESH… OK',
];

export function renderBoot(dt){
  S.bootT+=dt;
  const p=clamp(S.bootT/2.2,0,1);
  // calibration scribbles
  ctx.globalCompositeOperation='lighter';
  for(let i=0;i<7;i++){
    const x1=Math.random()*VIEW.W,y1=Math.random()*VIEW.H;
    const x2=x1+(Math.random()*2-1)*160*VIEW.DPR,y2=y1+(Math.random()*2-1)*90*VIEW.DPR;
    bucketSeg(x1,y1,x2,y2,'#1e5f6e',1,0.25*(1-p));
  }
  flushBuckets();
  const n=Math.floor(p*BOOT_LINES.length+0.001);
  for(let i=0;i<n;i++)
    vtext(BOOT_LINES[i],VIEW.W/2,VIEW.H*0.36+i*22*VIEW.DPR,12,'#59e6ff',0.85,'center');
  // progress bar
  const bw=VIEW.W*0.3;
  bucketSeg(VIEW.W/2-bw/2,VIEW.H*0.62,VIEW.W/2+bw/2,VIEW.H*0.62,'#1e5f6e',1,0.8);
  bucketSeg(VIEW.W/2-bw/2,VIEW.H*0.62,VIEW.W/2-bw/2+bw*p,VIEW.H*0.62,'#59e6ff',2,0.9);
  flushBuckets();
  if(S.bootT>=2.3){
    /* M2: boot lands on the contract board, not straight into a fight.
       The pocket is populated as a live backdrop; the sim stays frozen
       until a contract is accepted and you jump. */
    S.state='board'; S.playT=0;
    resetCombat();
    bark(BARKS.boot);
    if(typeof onBootDone==='function')onBootDone();
  }
}

/* main registers this so render never has to import the board module. */
export let onBootDone=null;
export function setBootHandler(fn){onBootDone=fn;}
