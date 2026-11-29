/* DEADWEIGHT M1 — headless smoke suite
 * Runs the real game script with stubbed DOM/canvas and drives thousands of
 * simulated frames with scripted inputs. No browser needed.
 *   node smoke.mjs
 *   SMOKE_URL=http://host:port/index.html node smoke.mjs
 */
import vm from 'node:vm';
import fs from 'node:fs';
import { execSync } from 'node:child_process';

let html;
if (process.env.SMOKE_URL) {
  html = execSync(`python3 -c "import urllib.request;print(urllib.request.urlopen('${process.env.SMOKE_URL}',timeout=10).read().decode())"`).toString();
} else {
  html = fs.readFileSync(new URL('./index.html', import.meta.url), 'utf8');
}
const js = html.match(/<script>([\s\S]*)<\/script>/)[1];

/* deterministic RNG so combat/AI assertions never flake (override: SEED=n) */
const SEED = Number(process.env.SEED || 20261117) >>> 0;
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const seededRandom = mulberry32(SEED);
Math.random = seededRandom;   // harness soak inputs are deterministic too

let clock = 0, rafCb = null;
const winH = {}, els = {};
const grad = { addColorStop(){} };

function makeCtx(){
  return new Proxy({}, {
    get(t,p){
      if(p==='createRadialGradient'||p==='createLinearGradient') return ()=>grad;
      if(p==='measureText') return ()=>({width:10});
      if(!(p in t)) t[p]=()=>{};
      return t[p];
    },
    set(t,p,v){ t[p]=v; return true; }
  });
}
const ctxStub = makeCtx();

function makeEl(id,dataset){
  const el = {
    id, dataset:dataset||{}, style:{}, value:'0', textContent:'', width:0, height:0,
    __h:{},
    classList:{ _s:new Set(),
      add(c){this._s.add(c);}, remove(c){this._s.delete(c);},
      toggle(c,f){ if(f===undefined){ this._s.has(c)?this._s.delete(c):this._s.add(c); } else { f?this._s.add(c):this._s.delete(c); } },
      contains(c){ return this._s.has(c); } },
    addEventListener(t,f){ (el.__h[t]=el.__h[t]||[]).push(f); },
    focus(){}, blur(){}, setAttribute(){},
    getBoundingClientRect(){ return {left:0,top:0,width:1280,height:720}; },
    getContext(){ return ctxStub; },
  };
  return el;
}
const loBolts = makeEl('lo_bolts',{gun:'bolts'});
const loIon   = makeEl('lo_ion',{gun:'ion'});
const sandbox = {
  console,
  performance:{ now:()=>clock },
  requestAnimationFrame:cb=>{ rafCb=cb; },
  cancelAnimationFrame(){},
  devicePixelRatio:1, innerWidth:1280, innerHeight:720,
  addEventListener:(t,f)=>{ (winH[t]=winH[t]||[]).push(f); },
  document:{
    hidden:false,
    getElementById:id=>els[id]||(els[id]=makeEl(id)),
    querySelectorAll:sel=>sel==='.lo'?[loBolts,loIon]:[],
    addEventListener(){},
  },
};
sandbox.window = sandbox;
sandbox.Math = Object.create(Math);
sandbox.Math.random = seededRandom;
let dw;
if (process.env.MODULES) {
  Math.random = seededRandom;
  // exercise the real ES module graph (imports/exports/cycles), not the bundle
  for (const [k, v] of Object.entries(sandbox)) globalThis[k] = v;
  globalThis.window = globalThis;
  await import(new URL('src/main.js', import.meta.url).href);
  dw = globalThis.__dw;
} else {
  vm.createContext(sandbox);
  vm.runInContext(js, sandbox, {filename:'game.js'});
  dw = sandbox.__dw;
}
const ship = dw.ship, params = dw.params;
const step = (n=1)=>{ for(let i=0;i<n;i++){ clock+=1000/60; const cb=rafCb; rafCb=null; cb(clock); } };
const key = (code,down=true)=>{ for(const f of winH[down?'keydown':'keyup']||[]) f({code,repeat:false,preventDefault(){},target:{tagName:'CANVAS'}}); };
const mouse = (x,y)=>{ for(const f of els.game.__h.mousemove||[]) f({clientX:x,clientY:y}); };
const V=(x,y,z)=>({x,y,z});
const sub=(a,b)=>V(a.x-b.x,a.y-b.y,a.z-b.z);
const add=(a,b)=>V(a.x+b.x,a.y+b.y,a.z+b.z);
const mul=(a,s)=>V(a.x*s,a.y*s,a.z*s);
const len=a=>Math.hypot(a.x,a.y,a.z);
const norm=a=>mul(a,1/(len(a)||1));

params.darts=0;                       // keep flight tests combat-free
const reset = ()=>{ Object.assign(ship.pos,{x:0,y:0,z:-420}); Object.assign(ship.q,{w:1,x:0,y:0,z:0});
  Object.assign(ship.vel,{x:0,y:0,z:0}); Object.assign(ship.w,{x:0,y:0,z:0});
  ship.speed=0; ship.throttle=0.5; ship.cap=1; ship.hull=100; ship.boosting=false;
  mouse(640,360); dw.firing=false; params.darts=0; dw.resetCombat(); };
const finite = ()=>['pos','vel','q','w'].every(k=>Object.values(ship[k]).every(Number.isFinite));

let pass=0, fail=0;
const T=(name,cond)=>{ cond?pass++:fail++; console.log((cond?'PASS':'FAIL')+'  '+name); };

/* ---- boot flow ---- */
T('script eval, __dw exposed, engage state', dw && dw.state==='engage');
step(30);
T('engage backdrop renders', finite());
for(const f of els.engage.__h.click||[]) f({});
T('click engages boot', dw.state==='boot');
step(160);
T('boot completes into play', dw.state==='play');

/* ---- flight law (M0 regression) ---- */
params.darts=0; dw.resetCombat();
step(240);
T('idle cruise settles near 60 (got '+ship.speed.toFixed(1)+')', Math.abs(ship.speed-60)<2);
key('KeyW'); step(300); key('KeyW',false);
T('full throttle reaches ~120', Math.abs(ship.speed-120)<1.5);
T('turnFactor(corner)=1', Math.abs(dw.turnFactor(dw.cornerSpeed())-1)<1e-9);
T('turnFactor(boost) clamped 0.2', Math.abs(dw.turnFactor(220)-0.2)<1e-9);
reset(); ship.speed=60; mouse(1200,360); step(45); mouse(640,360);
const angCorner=Math.atan2(dw.basis().f.x,dw.basis().f.z);
T('mouse right yaws nose right', dw.basis().f.x>0.15);
reset(); ship.speed=120; ship.throttle=1; mouse(1200,360); step(45); mouse(640,360);
const angMax=Math.atan2(dw.basis().f.x,dw.basis().f.z);
T('corner out-turns max speed ('+(angCorner*57.3).toFixed(0)+' vs '+(angMax*57.3).toFixed(0)+'deg)', angCorner>angMax*1.5);
reset(); ship.speed=60; mouse(640,680); step(60); mouse(640,360);
T('mouse low pitches nose down', dw.basis().f.y<-0.1);
reset(); ship.speed=60; key('KeyA'); step(45); key('KeyA',false);
T('A rolls left', dw.basis().r.y>0.1);

/* ---- strafe + hull-specific interlock ---- */
T('strafeAuthority(20)=1', dw.strafeAuthority(20)===1);
reset(); ship.speed=20; ship.throttle=0.17;
key('KeyE'); step(60); key('KeyE',false);
T('E strafes right (x='+ship.pos.x.toFixed(1)+')', ship.pos.x>15);
T('strafe keeps nose fixed', dw.basis().f.z>0.999);
const lat=Math.abs(ship.vel.x); step(60);
T('release decays lateral slide', Math.abs(ship.vel.x)<lat*0.5);
T('4 hulls defined', Object.keys(dw.HULLS).length===4);
const reasons=Object.values(dw.HULLS).map(h=>h.reason);
T('every hull has a distinct lockout excuse', new Set(reasons).size===4);
const limits=Object.values(dw.HULLS).map(h=>h.rcsLimit);
T('every hull has a distinct interlock limit', new Set(limits).size===4);
T('tug interlock at 100', dw.rcsLimit()===100);
T('authority zero at interlock', dw.strafeAuthority(100)===0);
T('authority partial below interlock', dw.strafeAuthority(70)>0 && dw.strafeAuthority(70)<1);
reset(); ship.speed=110; ship.throttle=0.92;
T('rcsLocked() true above limit', dw.rcsLocked());
key('KeyE'); step(60); key('KeyE',false);
T('locked out: no lateral movement (x='+ship.pos.x.toFixed(2)+')', Math.abs(ship.pos.x)<1);
dw.hull='brick';
T('brick hull lowers interlock to 80', dw.rcsLimit()===80);
T('brick locked at 110', dw.rcsLocked());
dw.hull='oddity';
T('oddity raises interlock to 160', dw.rcsLimit()===160);
T('oddity NOT locked at 110', !dw.rcsLocked());
dw.hull='tug';
reset(); ship.speed=220; ship.throttle=1;
key('ShiftLeft'); key('KeyE'); step(60); key('KeyE',false); key('ShiftLeft',false);
T('no strafe authority at boost', Math.abs(ship.pos.x)<3);
params.strafe=0; reset(); ship.speed=20; ship.throttle=0.17;
key('KeyE'); step(60); key('KeyE',false);
T('slider 0 disables strafe (A/B baseline)', Math.abs(ship.pos.x)<1);
params.strafe=40;

/* ---- boost / brake / collision / boundary ---- */
reset(); ship.throttle=1; key('KeyW'); key('ShiftLeft'); step(150);
T('boost exceeds max speed', ship.speed>150);
T('capacitor drains', ship.cap<0.9);
key('ShiftLeft',false); key('KeyW',false);
key('Space'); step(150); key('Space',false);
T('brake cuts speed to ~0', ship.speed<5);
T('throttle preserved under brake', ship.throttle>0.9);
reset();
const rk=dw.rocks[0];
Object.assign(ship.pos,{x:rk.pos.x+rk.r*0.92+8,y:rk.pos.y,z:rk.pos.z});
Object.assign(ship.vel,{x:-120,y:0,z:0}); ship.speed=120;
step(12);
T('collision damages hull', ship.hull<100);
T('ship pushed out of rock', len(sub(ship.pos,rk.pos))>=rk.r*0.92+3.9);
step(60);
T('glitch frames render cleanly', finite());
reset(); Object.assign(ship.pos,{x:3000,y:0,z:0}); Object.assign(ship.vel,{x:50,y:0,z:0});
step(180);
T('boundary pushes back', ship.vel.x<0);

/* ---- loadout layer ---- */
reset();
T('default loadout is bolts', dw.loadout==='bolts');
T('two weapons defined', Object.keys(dw.WEAPONS).length===2);
dw.swapGun();
T('G swaps to ion', dw.loadout==='ion');
T('ion is the engine tool', dw.WEAPONS.ion.eng>dw.WEAPONS.bolts.eng*3);
T('ion barely scratches hull', dw.WEAPONS.ion.hull<dw.WEAPONS.bolts.hull*0.25);
dw.swapGun();
T('G swaps back to bolts', dw.loadout==='bolts');
for(const f of loIon.__h.click||[]) f({stopPropagation(){}});
T('pre-jump loadout click selects ion', dw.loadout==='ion');
for(const f of loBolts.__h.click||[]) f({stopPropagation(){}});
T('pre-jump loadout click selects bolts', dw.loadout==='bolts');

/* ---- guns: firing, heat, overheat ---- */
reset();
dw.firing=true; step(12);
T('firing spawns projectiles', dw.shots.some(s=>s.owner==='p'));
dw.firing=false;
const shotCount=dw.shots.length;
step(120);
T('projectiles expire', dw.shots.length<shotCount);
reset(); dw.firing=true; step(300);
T('sustained fire overheats', dw.overheated);
const hotShots=dw.shots.length; step(30);
T('overheated gun stops firing', dw.shots.length<=hotShots);
dw.firing=false; step(200);
T('gun cools and recovers', !dw.overheated);

/* ---- math helpers ---- */
T('segSphere detects hit', dw.segSphere(V(0,0,-10),V(0,0,10),V(0,0,0),3)>=0);
T('segSphere rejects miss', dw.segSphere(V(0,0,-10),V(0,0,10),V(50,0,0),3)<0);
const lt=dw.leadTime(V(0,0,300),V(40,0,0),700);
T('leadTime solves crossing target (t='+ (lt==null?'null':lt.toFixed(3)) +')', lt!=null && lt>0.4 && lt<0.5);
T('leadTime rejects unreachable target', dw.leadTime(V(0,0,300),V(0,0,900),700)==null);

/* ---- combat: deterministic damage via injected shots ---- */
// helper: inject a shot that will sweep through a point on the next frame
function shootAt(point,kind,owner){
  const dir=V(0,0,1);
  const speed=owner==='e'?320:dw.WEAPONS[kind].speed;
  dw.shots.push({pos:sub(point,mul(dir,6)),prev:sub(point,mul(dir,6)),
    vel:mul(dir,speed),life:1.5,owner,kind});
  step(1);
}
params.darts=1; reset(); params.darts=1; dw.resetCombat();
T('resetCombat spawns configured darts', dw.enemies.length===1);
let e=dw.enemies[0];
T('dart has hull and engine subsystems', e.hullMax>0 && e.engMax>0);
const hull0=e.hull;
shootAt(e.pos,'bolts','p');
T('bolt damages hull (-'+(hull0-e.hull)+')', e.hull<hull0);
const engAfterBolt=e.engines;
T('bolt barely damages engines', e.engMax-engAfterBolt<=3);
let guard=0;
while(dw.kills===0 && guard++<12) shootAt(dw.enemies[0]?dw.enemies[0].pos:e.pos,'bolts','p');
T('bolts can kill the dart (kills='+dw.kills+')', dw.kills>=1);
T('kill spawns wireframe shatter', dw.debris.length>0);
step(150);
T('debris fades out', dw.debris.length===0);
step(130);   // respawn delay is 3.5s total
T('population respawns', dw.enemies.length===1);

/* ion: disables engines, cannot finish the kill */
params.darts=1; dw.resetCombat(); dw.loadout='ion';
e=dw.enemies[0];
const k0=dw.kills, iHull0=e.hull;
shootAt(dw.enginePos(e),'ion','p');
T('ion shreds engines (-'+(e.engMax-e.engines)+')', e.engMax-e.engines>=20);
T('ion barely dents hull', iHull0-e.hull<=2);
shootAt(dw.enginePos(dw.enemies[0]),'ion','p');
T('two ion hits disable the dart', dw.enemies[0].state==='disabled');
T('disable is counted, not a kill', dw.disabledCount>=1 && dw.kills===k0);
T('disabled dart still alive (capture arrives M2)', dw.enemies[0].hull>0);
const disVel=len(dw.enemies[0].vel); step(90);
T('disabled dart drifts and decays', len(dw.enemies[0].vel)<disVel+1);
const eShotsBefore=dw.shots.filter(s=>s.owner==='e').length;
step(120);
T('disabled dart does not shoot', dw.shots.filter(s=>s.owner==='e').length===eShotsBefore);
/* disabling must not dead-end the pocket */
step(240);
T('disabling frees the slot: fresh dart arrives',
  dw.enemies.filter(en=>en.state!=='disabled').length>=1);
T('the hulk is still drifting alongside', dw.enemies.some(en=>en.state==='disabled'));
step(23*60);
T('hulk logged for deferred recovery after 22s', !dw.enemies.some(en=>en.state==='disabled'));
dw.loadout='bolts';

/* ---- end-to-end: an aim-bot flying the lead pip can win ---- */
params.darts=1; reset(); params.darts=1; dw.resetCombat(); dw.loadout='bolts';
Object.assign(ship.pos,{x:0,y:0,z:0}); Object.assign(ship.q,{w:1,x:0,y:0,z:0});
ship.speed=60; ship.throttle=0.5;
const botKills=dw.kills;
for(let i=0;i<25*60;i++){
  const en=dw.enemies[0];
  if(en){
    const rel=sub(en.pos,ship.pos);
    const t=dw.leadTime(rel,sub(en.vel,ship.vel),dw.WEAPONS.bolts.speed);
    const aim=t!=null?add(en.pos,mul(sub(en.vel,ship.vel),t)):en.pos;
    ship.q=dw.steerToward(ship.q,sub(aim,ship.pos),90*Math.PI/180/60);
    dw.firing=true;
  }
  step(1);
}
dw.firing=false;
T('aim-bot with lead pip scores kills (kills='+(dw.kills-botKills)+')', dw.kills-botKills>=2);
T('combat is survivable for a competent pilot (hull='+ship.hull.toFixed(0)+')', ship.hull>25);

/* ---- enemy AI: attack runs and return fire ---- */
params.darts=1; reset(); params.darts=1; dw.resetCombat();
e=dw.enemies[0];
const spawnDist=len(sub(e.pos,ship.pos));
const headingDot=(en)=>{
  const fwd=dw.qrot(en.q,V(0,0,1)), rel=norm(sub(ship.pos,en.pos));
  return fwd.x*rel.x+fwd.y*rel.y+fwd.z*rel.z;
};
T('dart spawns facing the player (dot='+headingDot(e).toFixed(2)+')', headingDot(e)>0.9);
step(180);
T('AI closes distance from spawn ('+spawnDist.toFixed(0)+' -> '+len(sub(e.pos,ship.pos)).toFixed(0)+')',
  len(sub(e.pos,ship.pos))<spawnDist);
Object.assign(e.pos,{x:ship.pos.x,y:ship.pos.y,z:ship.pos.z+380});
e.q=dw.steerToward(e.q,sub(ship.pos,e.pos),Math.PI);   // face the player, as spawn does
e.state='approach'; e.stateT=0;
step(10);
T('AI transitions to attack inside 430m', e.state==='attack');
e.fireCool=0;
let sawEnemyFire=false;
for(let i=0;i<150;i++){ step(1); if(dw.shots.some(s=>s.owner==='e')) sawEnemyFire=true; }
T('AI fires attack-run bursts', sawEnemyFire);
const states=new Set();
for(let i=0;i<900;i++){ states.add(dw.enemies[0]?dw.enemies[0].state:'gone'); step(1); }
T('AI cycles through attack-run states ('+[...states].join(',')+')', states.has('break')||states.has('reposition'));
reset(); params.darts=1; dw.resetCombat();
const pHull=ship.hull;
shootAt(ship.pos,'ebolt','e');
T('enemy bolt damages player (-'+(pHull-ship.hull)+')', ship.hull<pHull);

/* ---- targeting ---- */
params.darts=2; reset(); params.darts=2; dw.resetCombat();
T('darts slider spawns 2', dw.enemies.length===2);
const t1=dw.target; T('auto-target acquired', t1!=null);
dw.cycleTarget();
T('TAB cycles to a different target', dw.target && dw.target.id!==t1.id);
params.darts=0; dw.resetCombat();
T('darts=0 clears the pocket', dw.enemies.length===0);
step(120);
T('darts=0 stays empty', dw.enemies.length===0);

/* ---- M2: clamp channel + tow ---- */
function station(){                       // park the ship, no drift
  reset(); ship.throttle=0; ship.speed=0;
  Object.assign(ship.vel,{x:0,y:0,z:0});
}
function makeHulk(dist){
  station(); params.darts=1; dw.resetCombat(); dw.resetClamp();
  const e=dw.enemies[0];
  Object.assign(e.pos,{x:ship.pos.x,y:ship.pos.y,z:ship.pos.z+dist});
  Object.assign(e.vel,{x:0,y:0,z:0});
  e.engines=0;
  params.darts=0;                         // no respawn mid-fixture
  step(1);                                // register DISABLED
  for(let i=0;i<dw.enemies.length && dw.target!==e;i++) dw.cycleTarget();
  return e;
}
station(); params.darts=1; dw.resetCombat(); dw.resetClamp();
T('clamp refuses a live target', /ENGINES LIVE/.test(dw.clampInfo().reason));
let h=makeHulk(200);
T('clamp refuses out of range', !dw.clampInfo().ok && /CLOSING/.test(dw.clampInfo().reason));
h=makeHulk(30);
Object.assign(h.vel,{x:60,y:0,z:0});
T('clamp demands speed match', !dw.clampInfo().ok && /MATCH SPEED/.test(dw.clampInfo().reason));
h=makeHulk(30);
T('clamp eligible when close and matched', dw.clampInfo().ok);
T('no tow initially', !dw.towing() && dw.towPenalty().turn===1);
key('KeyC'); step(60);
T('channel progresses while held', dw.CLAMP.progress>0.2 && dw.CLAMP.progress<0.5);
key('KeyC',false); step(60);
T('releasing collapses the channel', dw.CLAMP.progress===0);
h=makeHulk(30);
key('KeyC'); step(60);
Object.assign(h.pos,{x:ship.pos.x+400,y:ship.pos.y,z:ship.pos.z});
step(90); key('KeyC',false);
T('leaving range breaks the channel', dw.CLAMP.progress===0 && !dw.towing());
h=makeHulk(30);
const cap0=dw.CLAMP.captures;
key('KeyC'); step(252); key('KeyC',false);   // 4.2s > 4.0s channel
T('holding C completes the capture', dw.towing() && dw.CLAMP.captures===cap0+1);
T('capture credits salvage', dw.CLAMP.salvage>0);
T('captured hulk is marked towed', h.state==='towed');
const pen=dw.towPenalty();
T('tow cuts turn authority', Math.abs(pen.turn-0.6)<1e-9);
T('tow cuts top speed', Math.abs(pen.speed-0.7)<1e-9);
T('tow inhibits afterburner', pen.boost===false);
key('ShiftLeft'); step(30);
T('afterburner will not light under tow', !ship.boosting);
key('ShiftLeft',false);
ship.throttle=1; step(400);
T('towed top speed is capped ~84 (got '+ship.speed.toFixed(0)+')', ship.speed<90 && ship.speed>70);
step(120);
const towDist=len(sub(h.pos,ship.pos));
T('hulk trails behind at tow distance ('+towDist.toFixed(0)+'m)', towDist>20 && towDist<45);
const behind=(function(){ const f=dw.basis().f; const r=norm(sub(h.pos,ship.pos));
  return f.x*r.x+f.y*r.y+f.z*r.z; })();
T('hulk is behind, not ahead (dot='+behind.toFixed(2)+')', behind<-0.5);
const hullBefore=h.hull;
shootAt(h.pos,'bolts','p');
T('own tow is immune to your fire', h.hull===hullBefore && !h.dead);
params.darts=1; step(300);
T('towed hulk does not hold a population slot', dw.enemies.filter(x=>x.state!=='disabled'&&x.state!=='towed').length>=1);
T('release drops the tow', dw.releaseTow() && !dw.towing());
T('released hulk drifts disabled again', h.state==='disabled');
T('penalties restored after release', dw.towPenalty().turn===1 && dw.towPenalty().boost===true);
dw.resetClamp();
T('resetClamp clears capture state', dw.CLAMP.captures===0 && dw.CLAMP.salvage===0 && !dw.towing());

/* ---- panel wiring ---- */
els.s_drift.value='1.2';
for(const f of els.s_drift.__h.input||[]) f({});
T('slider writes params', params.drift===1.2);
for(const f of els.b_reset.__h.click||[]) f({target:els.b_reset});
T('reset restores defaults', params.drift===3.5 && params.cornerPct===50);
for(const f of els.b_solid.__h.click||[]) f({target:els.b_solid});
T('solid/wire toggles', params.solid===false);
params.darts=1; reset(); params.darts=1; dw.resetCombat(); step(60);
T('wireframe combat renders cleanly', finite());
for(const f of els.b_solid.__h.click||[]) f({target:els.b_solid});

/* ---- soak: 30s with combat + random input ---- */
params.darts=2; reset(); params.darts=2; dw.resetCombat();
for(let i=0;i<1800;i++){
  if(i%97===0) mouse(200+Math.random()*880,100+Math.random()*520);
  if(i%131===0) key('KeyW'); if(i%131===60) key('KeyW',false);
  if(i%211===0) key('ShiftLeft'); if(i%211===90) key('ShiftLeft',false);
  if(i%173===0) key('Space'); if(i%173===50) key('Space',false);
  if(i%89===0) key('KeyE'); if(i%89===30) key('KeyE',false);
  if(i%107===0) key('KeyQ'); if(i%107===40) key('KeyQ',false);
  if(i%151===0) dw.firing=true; if(i%151===70) dw.firing=false;
  if(i%300===0) dw.swapGun();
  step(1);
}
T('30s combat soak stays finite', finite());
T('hull in range', ship.hull>=0 && ship.hull<=100);
T('heat in range', dw.heat>=0 && dw.heat<=1);
T('all enemies finite', dw.enemies.every(en=>['pos','vel','q'].every(k=>Object.values(en[k]).every(Number.isFinite))));
T('projectile count bounded', dw.shots.length<200);
T('debris count bounded', dw.debris.length<400);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail?1:0);
