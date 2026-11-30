/* M1 combat: DART attack-run AI, guns, subsystem damage, shatter, population. */

import { Q, V, clamp, qint, qmul, qnorm, qrot, rand, vadd, vcross, vdot, vlen, vnorm, vscale, vsub } from './math.js';
import { BARKS, WEAPONS } from './config.js';
import { S, basis, params, ship } from './state.js';
import { DART_MESH, GUNSHIP_MESH, RING_MESH, rocks } from './world.js';
import { blip, boomSound, hitSound, laserSound, thud } from './audio.js';
import { bark } from './barks.js';
import { powerMods } from './power.js';
import { hullMax, upgradeMods } from './economy.js';
import { creditSalvage, resolveBounty, RUN } from './contracts.js';
import { noteHit } from './damage.js';

export const C = {
  kills:0, disabledCount:0, targetId:null, nextId:1,
  firing:false, fireCool:0, heat:0, overheated:false, gunSide:1,
  respawnT:0, dartSerial:0,
};

export const enemies=[], shots=[], debris=[];

/* M2 roster. Each class is a different problem, not a bigger dart:
     dart    — fast, fragile, attack runs. Cheap.
     gunship — slow, heavy, soaks damage, long-range fire. Won't dogfight.
     ring    — stationary area denial. Orbits the bounty, punishes loitering,
               which is exactly what the clamp channel requires. */
export const CLASSES={
  dart:{mesh:DART_MESH, r:9, hull:60, engines:40, turn:70, speed:100,
        color:'#ff8c3a', scrap:25, fireRange:540, burst:4, dmg:7, shotSpeed:320},
  gunship:{mesh:GUNSHIP_MESH, r:14, hull:150, engines:70, turn:34, speed:62,
        color:'#ff5ad0', scrap:60, fireRange:760, burst:2, dmg:13, shotSpeed:280},
  ring:{mesh:RING_MESH, r:16, hull:110, engines:95, turn:22, speed:26,
        color:'#ffe14a', scrap:50, fireRange:620, burst:6, dmg:6, shotSpeed:300},
};

export function spawnEnemy(kind,opts={}){
  const cls=CLASSES[kind]||CLASSES.dart;
  const dir=vnorm(V(rand(-1,1),rand(-0.35,0.35),rand(-1,1)));
  const pos=opts.pos??vadd(ship.pos,vscale(dir,rand(550,850)));
  const e={
    id:C.nextId++, name:opts.name??(kind.toUpperCase()+'-'+String(++C.dartSerial).padStart(2,'0')),
    kind, cls, pos, q:Q(), vel:V(), r:opts.r??cls.r, mesh:cls.mesh,
    hull:opts.hull??cls.hull, hullMax:opts.hull??cls.hull,
    engines:opts.engines??cls.engines, engMax:opts.engines??cls.engines,
    state:'approach', stateT:0, t:0, fireCool:rand(0.4,1.2), burst:0,
    escape:V(0,0,1), flash:0, dead:false,
    bounty:!!opts.bounty, scrap:opts.scrap??cls.scrap,
    flees:!!opts.flees, spin:kind==='ring'?rand(0.8,1.6):0,
    anchor:opts.anchor??null,
  };
  e.q=steerToward(e.q,vsub(ship.pos,pos),Math.PI);
  e.vel=vscale(qrot(e.q,V(0,0,1)),cls.speed*0.6);
  enemies.push(e);
  return e;
}

export function spawnDart(){ return spawnEnemy('dart'); }

export function steerToward(q,desired,maxRad){
  const f=qrot(q,V(0,0,1)), d=vnorm(desired);
  let axis=vcross(f,d); const s=vlen(axis), c=clamp(vdot(f,d),-1,1);
  if(s<1e-6)return q;
  const ang=Math.atan2(s,c), step=Math.min(ang,maxRad);
  axis=vscale(axis,1/s);
  const h=step/2, sn=Math.sin(h);
  return qnorm(qmul(Q(Math.cos(h),axis.x*sn,axis.y*sn,axis.z*sn),q));
}

export function segSphere(a,b,c,r){
  const ab=vsub(b,a), denom=Math.max(vdot(ab,ab),1e-9);
  const t=clamp(vdot(vsub(c,a),ab)/denom,0,1);
  const p=vadd(a,vscale(ab,t));
  return vlen(vsub(c,p))<=r?t:-1;
}

export function leadTime(rp,rv,s){
  const A=vdot(rv,rv)-s*s, B=2*vdot(rp,rv), C=vdot(rp,rp);
  if(Math.abs(A)<1e-6){ return Math.abs(B)>1e-6?clamp(-C/B,0,4):null; }
  const disc=B*B-4*A*C;
  if(disc<0)return null;
  const sq=Math.sqrt(disc), t1=(-B-sq)/(2*A), t2=(-B+sq)/(2*A);
  const cands=[t1,t2].filter(t=>t>0&&t<4).sort((a,b)=>a-b);
  return cands.length?cands[0]:null;
}

export function currentTarget(){
  if(C.targetId!=null){
    const e=enemies.find(x=>x.id===C.targetId&&!x.dead);
    if(e)return e;
  }
  return pickTarget();
}

export function pickTarget(){
  const B=basis(); let best=null, bestScore=1e9;
  for(const e of enemies){
    if(e.dead)continue;
    const d=vsub(e.pos,ship.pos), L=vlen(d);
    if(L>1800)continue;
    const align=vdot(vnorm(d),B.f);
    const score=L*(1.6-align);     // prefer near + in front
    if(score<bestScore){bestScore=score;best=e;}
  }
  C.targetId=best?best.id:null;
  return best;
}

export function cycleTarget(){
  const alive=enemies.filter(e=>!e.dead);
  if(!alive.length){C.targetId=null;return;}
  const i=alive.findIndex(e=>e.id===C.targetId);
  C.targetId=alive[(i+1)%alive.length].id;
  blip(1200,0.03,0.03);
}

export function enginePos(e){return vadd(e.pos,qrot(e.q,V(0,0,-1.5*e.r)));}

export function noteDisabled(e){
  if(e.engines<=0&&e.state!=='disabled'&&!e.dead){
    e.state='disabled'; e.stateT=0; C.disabledCount++;
    bark(BARKS.disabled,'disabled',6); blip(420,0.3,0.05,'sine');
    return true;
  }
  return false;
}

export function spawnDebris(e){
  const blast=vnorm(vsub(e.pos,ship.pos));
  for(const [a,b] of e.mesh.edges){
    const la=vscale(e.mesh.verts[a],e.r), lb=vscale(e.mesh.verts[b],e.r);
    const mid=vscale(vadd(la,lb),0.5);
    debris.push({
      pos:vadd(e.pos,qrot(e.q,mid)),
      a:qrot(e.q,vsub(la,mid)), b:qrot(e.q,vsub(lb,mid)),
      vel:vadd(vscale(e.vel,0.55),vadd(vscale(blast,rand(10,45)),
          V(rand(-30,30),rand(-30,30),rand(-30,30)))),
      q:Q(), spin:V(rand(-4,4),rand(-4,4),rand(-4,4)),
      life:rand(1.3,2.0), max:2.0,
    });
  }
}

export function killDart(e){
  e.dead=true; C.kills++;
  spawnDebris(e); boomSound();
  S.shake=Math.min(S.shake+5,12);
  bark(BARKS.kill[Math.floor(Math.random()*BARKS.kill.length)],'kill',3);
  /* the bounty itself settles the contract; lesser hostiles just pay scrap */
  if(e.bounty) resolveBounty(false);
  else creditSalvage(e.scrap ?? 25);
}

export function updateGuns(dt){
  const pm=powerMods(), um=upgradeMods();
  C.heat=clamp(C.heat-dt*0.34*pm.cool,0,1);
  if(C.overheated&&C.heat<0.30){C.overheated=false;bark(BARKS.cooled,'cooled',8);}
  C.fireCool-=dt;
  if(C.firing&&!C.overheated&&C.fireCool<=0){
    const w=WEAPONS[S.loadout];
    C.fireCool=w.cool; C.heat=clamp(C.heat+w.heat*pm.heat*um.heat,0,1);
    if(C.heat>=1){C.overheated=true;bark(BARKS.overheat,'oh',10);}
    const B=basis();
    C.gunSide=-C.gunSide;
    const muzzle=vadd(vadd(ship.pos,vscale(B.f,7)),vscale(B.r,C.gunSide*3.2));
    shots.push({pos:muzzle,prev:muzzle,vel:vadd(ship.vel,vscale(B.f,w.speed)),
                life:1.7,owner:'p',kind:S.loadout});
    laserSound(S.loadout);
  }
}

export function updateEnemy(e,dt){
  if(e.state==='towed')return;   // clamp.js owns towed hulks
  e.t+=dt; e.stateT+=dt; e.flash=Math.max(0,e.flash-dt);
  const toP=vsub(ship.pos,e.pos), dist=vlen(toP);
  noteDisabled(e);
  if(e.state==='disabled'){
    e.vel=vscale(e.vel,Math.exp(-0.12*dt));
    e.pos=vadd(e.pos,vscale(e.vel,dt));
    qint(e.q,V(0.10,0.16,0.30),dt);
    /* M1 practice: the hulk drifts as an approach target, then is logged
       for deferred recovery so the pocket keeps flowing.
       A CONTRACT BOUNTY must never despawn — it is the win condition, and
       silently deleting it would make the run unresolvable. */
    if(e.stateT>22&&!e.bounty){
      e.dead=true; e.recovered=true;
      bark(BARKS.deferred,'deferred',8);
    }
    return;
  }
  const cls=e.cls||CLASSES.dart;
  const turn=cls.turn*Math.PI/180;
  let desired, spd;
  const lead=vadd(ship.pos,vscale(ship.vel,clamp(dist/420,0,1.6)*0.7));

  /* a wounded RUNNER bounty disengages — chase-down instead of a free kill */
  if(e.flees&&e.hull<e.hullMax*0.35&&e.state!=='flee'){
    e.state='flee'; e.stateT=0;
    e.escape=vnorm(vsub(e.pos,ship.pos));
    bark(BARKS.bountyFlees,'flees',10);
  }

  if(e.state==='flee'){
    desired=e.escape; spd=cls.speed*1.25;
  }else if(e.kind==='ring'){
    /* area denial: hold station near the anchor (the bounty) and spin.
       Does not chase — you can leave its bubble, but the clamp needs you
       to stay in it. */
    /* Area denial holds a POINT, not a ship. A 26 u/s platform cannot
       shadow a 100 u/s bounty, and a turret that chases is not a turret.
       Anchor to the bounty's station at spawn: the bubble you must enter
       to clamp, and can leave if you'd rather not. */
    const anchor=e.anchor&&!e.anchor.dead?e.anchor.pos:(e.anchorPos||ship.pos);
    if(!e.anchorPos)e.anchorPos={x:anchor.x,y:anchor.y,z:anchor.z};
    const ang=e.t*0.35+e.id;
    const orbit=vadd(e.anchorPos,V(Math.cos(ang)*170,Math.sin(ang*0.7)*60,Math.sin(ang)*170));
    desired=vsub(orbit,e.pos); spd=cls.speed;
    e.state='attack';
    e.fireCool-=dt;
    if(dist<cls.fireRange&&e.fireCool<=0){
      const f=qrot(e.q,V(0,0,1));
      const wdir=vnorm(vsub(vadd(ship.pos,vscale(ship.vel,dist/cls.shotSpeed*0.5)),e.pos));
      const spread=V(rand(-0.03,0.03),rand(-0.03,0.03),rand(-0.03,0.03));
      shots.push({pos:vadd(e.pos,vscale(f,e.r*1.2)),prev:e.pos,
        vel:vscale(vnorm(vadd(wdir,spread)),cls.shotSpeed),life:2.4,owner:'e',kind:'ebolt',dmg:cls.dmg});
      laserSound('enemy'); e.burst++;
      e.fireCool=e.burst>=cls.burst?2.2:0.18;
      if(e.burst>=cls.burst)e.burst=0;
    }
  }else if(e.state==='approach'){
    desired=vsub(lead,e.pos); spd=cls.speed*0.95;
    if(dist<(e.kind==='gunship'?620:430)){e.state='attack';e.stateT=0;e.burst=0;}
  }else if(e.state==='attack'){
    /* gunships stand off and slug; darts close and joust */
    if(e.kind==='gunship'){
      desired=dist>520?vsub(lead,e.pos):vnorm(vsub(e.pos,ship.pos));
      spd=cls.speed;
    }else{
      desired=vsub(lead,e.pos); spd=cls.speed;
    }
    e.fireCool-=dt;
    const f=qrot(e.q,V(0,0,1));
    const aim=vdot(vnorm(toP),f);
    if(aim>0.975&&dist<cls.fireRange&&e.fireCool<=0){
      const wdir=vnorm(vsub(vadd(ship.pos,vscale(ship.vel,dist/cls.shotSpeed*0.6)),e.pos));
      const spread=V(rand(-0.018,0.018),rand(-0.018,0.018),rand(-0.018,0.018));
      shots.push({pos:vadd(e.pos,vscale(f,e.r*2)),prev:e.pos,
        vel:vscale(vnorm(vadd(wdir,spread)),cls.shotSpeed),life:2.4,owner:'e',kind:'ebolt',dmg:cls.dmg});
      laserSound('enemy'); e.burst++;
      e.fireCool=e.burst>=cls.burst?1.5:0.13;
      if(e.burst>=cls.burst)e.burst=0;
    }
    if(e.kind!=='gunship'&&(dist<95||e.stateT>2.6)){
      e.state='break'; e.stateT=0;
      const away=vnorm(vsub(e.pos,ship.pos));
      e.escape=vnorm(vadd(away,V(rand(-0.8,0.8),rand(-0.5,0.5),rand(-0.8,0.8))));
    }else if(e.kind==='gunship'&&e.stateT>6){
      e.state='reposition'; e.stateT=0;
    }
  }else if(e.state==='break'){
    desired=e.escape; spd=cls.speed*1.18;
    if(e.stateT>2.0){e.state='reposition';e.stateT=0;}
  }else{
    const ang=e.t*0.6+e.id;
    const orbit=vadd(ship.pos,V(Math.cos(ang)*620,rand(-40,40),Math.sin(ang)*620));
    desired=vsub(orbit,e.pos); spd=cls.speed*1.05;
    if(e.stateT>1.7){e.state='approach';e.stateT=0;}
  }
  /* rock avoidance: don't fly the DART through geometry */
  let dv=vnorm(desired);
  for(const rk of rocks){
    const rel=vsub(rk.pos,e.pos), L=vlen(rel);
    if(L<rk.r+90&&vdot(vnorm(rel),dv)>0.55){
      dv=vnorm(vadd(dv,vscale(vnorm(vsub(e.pos,rk.pos)),1.4)));
    }
  }
  e.q=steerToward(e.q,dv,turn*dt);
  const f=qrot(e.q,V(0,0,1));
  const tv=vscale(f,spd);
  e.vel=vadd(e.vel,vscale(vsub(tv,e.vel),1-Math.exp(-4*dt)));
  e.pos=vadd(e.pos,vscale(e.vel,dt));
}

export function updateCombat(dt){
  updateGuns(dt);
  for(const e of enemies)if(!e.dead)updateEnemy(e,dt);
  /* projectiles */
  for(let i=shots.length-1;i>=0;i--){
    const s=shots[i];
    s.prev=s.pos; s.pos=vadd(s.pos,vscale(s.vel,dt)); s.life-=dt;
    let consumed=false;
    if(s.owner==='p'){
      const w=WEAPONS[s.kind];
      for(const e of enemies){
        if(e.dead||e.state==='towed')continue;   // don't shoot your own tow
        /* hull sphere + a separate engine sub-sphere at the tail.
           Testing the engine sphere directly is what makes ion precision
           work: a shot through the tail counts even though its closest
           approach to the hull centre is nowhere near the engine. */
        const tHull=segSphere(s.prev,s.pos,e.pos,e.r*1.2);
        const tEng=segSphere(s.prev,s.pos,enginePos(e),e.r*0.8);
        if(tHull>=0||tEng>=0){
          const direct=tEng>=0;
          e.hull-=w.hull;
          e.engines-=direct?w.eng:w.engGlance;
          e.flash=0.12; consumed=true;
          hitSound(s.kind);
          if(e.hull<=0)killDart(e); else noteDisabled(e);
          break;
        }
      }
    }else{
      const t=segSphere(s.prev,s.pos,ship.pos,5.5);
      if(t>=0){
        /* bearing from the shot's origin, walked back along its velocity so
           the arc points at the shooter rather than at the impact point */
        const from=vsub(s.pos,vscale(vnorm(s.vel),120));
        noteHit(from,s.kind==='eion'?'ion':'kinetic',(s.dmg??7)/7);
        ship.hull=clamp(ship.hull-(s.dmg??7)*powerMods().resist,0,hullMax()); ship.lastHit=S.simT;
        S.glitchT=Math.max(S.glitchT,0.18); S.shake=Math.min(S.shake+3,12);
        thud(); consumed=true;
        bark(BARKS.takingFire,'fire',9);
      }
    }
    if(consumed||s.life<=0)shots.splice(i,1);
  }
  /* debris */
  for(let i=debris.length-1;i>=0;i--){
    const d=debris[i];
    d.pos=vadd(d.pos,vscale(d.vel,dt));
    d.vel=vscale(d.vel,Math.exp(-0.5*dt));
    qint(d.q,d.spin,dt); d.life-=dt;
    if(d.life<=0)debris.splice(i,1);
  }
  for(let i=enemies.length-1;i>=0;i--)if(enemies[i].dead)enemies.splice(i,1);
  /* Practice mode keeps the pocket populated. Under a contract the pocket
     is finite and authored — clearing it must actually mean something. */
  if(!RUN.active){
    const active=enemies.filter(e=>e.state!=='disabled'&&e.state!=='towed').length;
    if(active<params.darts){
      C.respawnT-=dt;
      if(C.respawnT<=0){spawnDart();C.respawnT=3.5;}
    }else C.respawnT=3.5;
  }
  if(C.targetId!=null&&!enemies.some(e=>e.id===C.targetId))pickTarget();
  if(C.targetId==null)pickTarget();
}

/* Build the pocket for an accepted contract: one bounty plus a threat-budget
   escort mix. Higher tiers buy gunships and rings, not just more darts. */
export function spawnContract(c){
  enemies.length=0; shots.length=0; debris.length=0;
  C.kills=0; C.disabledCount=0; C.targetId=null; C.heat=0; C.overheated=false;
  C.firing=false; C.fireCool=0; C.respawnT=0; C.dartSerial=0;
  const b=spawnEnemy('dart',{
    name:c.callsign, bounty:true, hull:c.hull, engines:c.engines,
    r:11, scrap:40, flees:c.mod.key==='runner',
  });
  RUN.bountyId=b.id;
  C.targetId=b.id;
  let budget=c.escorts;
  let guard=0;
  while(budget>0&&guard++<12){
    let kind='dart';
    if(c.tier>=3&&budget>=2&&guard%3===0){kind='ring';budget-=2;}
    else if(c.tier>=2&&budget>=2&&guard%2===0){kind='gunship';budget-=2;}
    else {kind='dart';budget-=1;}
    spawnEnemy(kind,kind==='ring'?{anchor:b}:{});
  }
  return b;
}

export function resetCombat(){
  enemies.length=0; shots.length=0; debris.length=0;
  C.kills=0; C.disabledCount=0; C.targetId=null; C.heat=0; C.overheated=false;
  C.firing=false; C.fireCool=0; C.respawnT=0; C.dartSerial=0;
  for(let i=0;i<params.darts;i++)spawnDart();
}
