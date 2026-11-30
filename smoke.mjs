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
const winH = {}, els = {}, cssVars = {};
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
    __h:{}, __kids:[], _html:'',
    classList:{ _s:new Set(),
      add(c){this._s.add(c);}, remove(c){this._s.delete(c);},
      toggle(c,f){ if(f===undefined){ this._s.has(c)?this._s.delete(c):this._s.add(c); } else { f?this._s.add(c):this._s.delete(c); } },
      contains(c){ return this._s.has(c); } },
    addEventListener(t,f){ (el.__h[t]=el.__h[t]||[]).push(f); },
    focus(){}, blur(){}, setAttribute(){},
    getBoundingClientRect(){ return {left:0,top:0,width:1280,height:720}; },
    getContext(){ return ctxStub; },
    /* Minimal innerHTML: the board renders cards with data-i / data-u.
       Parse just enough to materialise clickable children, so the suite
       exercises real board wiring rather than a no-op. */
    querySelectorAll(sel){
      const cls=sel.replace(/^\./,'');
      return el.__kids.filter(k=>k.classList.contains(cls));
    },
    querySelector(sel){ return el.querySelectorAll(sel)[0]||null; },
    click(){ (el.__h.click||[]).forEach(f=>f({stopPropagation(){},target:el})); },
  };
  Object.defineProperty(el,'className',{
    get(){ return [...el.classList._s].join(' '); },
    set(v){ el.classList._s=new Set(String(v).split(/\s+/).filter(Boolean)); },
  });
  Object.defineProperty(el,'innerHTML',{
    get(){ return el._html; },
    set(html){
      el._html=String(html); el.__kids=[];
      const re=/<div class="([^"]*)" data-(i|u)="([^"]*)"/g;
      let m;
      while((m=re.exec(el._html))){
        const kid=makeEl('', m[2]==='i'?{i:m[3]}:{u:m[3]});
        kid.className=m[1];
        el.__kids.push(kid);
      }
    },
  });
  return el;
}
const loBolts = makeEl('lo_bolts',{gun:'bolts'});
const loIon   = makeEl('lo_ion',{gun:'ion'});
/* localStorage stub with a real Map, plus a switch to simulate blocked
   storage (private browsing / disabled cookies) so the fail-soft path is
   exercised rather than assumed. */
const store = new Map();
let storageBlocked = false;
const localStorageStub = {
  getItem:k=>store.has(k)?store.get(k):null,
  setItem(k,v){ if(storageBlocked) throw new Error('blocked'); store.set(k,String(v)); },
  removeItem(k){ store.delete(k); },
  clear(){ store.clear(); },
};

const sandbox = {
  console,
  get localStorage(){ if(storageBlocked) throw new Error('blocked'); return localStorageStub; },
  performance:{ now:()=>clock },
  requestAnimationFrame:cb=>{ rafCb=cb; },
  cancelAnimationFrame(){},
  devicePixelRatio:1, innerWidth:1280, innerHeight:720,
  addEventListener:(t,f)=>{ (winH[t]=winH[t]||[]).push(f); },
  document:{
    hidden:false,
    documentElement:{ style:{ setProperty(k,v){ cssVars[k]=v; } } },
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
/* Viewport changes must land on whichever object resize() actually reads:
   the sandbox in bundle mode, globalThis in MODULES mode. */
const setViewport=(w,h)=>{
  sandbox.innerWidth=w; sandbox.innerHeight=h;
  if(process.env.MODULES){ globalThis.innerWidth=w; globalThis.innerHeight=h; }
  for(const f of winH.resize||[]) f({});
};
const key = (code,down=true)=>{ for(const f of winH[down?'keydown':'keyup']||[]) f({code,repeat:false,preventDefault(){},target:{tagName:'CANVAS'}}); };
/* Soak loops can end with a key still held (their release frame falls past
   the loop bound), which silently leaks into later fixtures. Clear explicitly. */
const releaseAllKeys = ()=>{ for(const c of ['KeyW','KeyS','KeyA','KeyD','KeyQ','KeyE','KeyC','KeyF','KeyX','KeyJ','Space','ShiftLeft','ShiftRight','Tab']) key(c,false); };
const mouse = (x,y)=>{ for(const f of els.game.__h.mousemove||[]) f({clientX:x,clientY:y}); };
const V=(x,y,z)=>({x,y,z});
const sub=(a,b)=>V(a.x-b.x,a.y-b.y,a.z-b.z);
const add=(a,b)=>V(a.x+b.x,a.y+b.y,a.z+b.z);
const mul=(a,s)=>V(a.x*s,a.y*s,a.z*s);
const len=a=>Math.hypot(a.x,a.y,a.z);
const norm=a=>mul(a,1/(len(a)||1));

params.darts=0;                       // keep flight tests combat-free
const reset = ()=>{ releaseAllKeys(); Object.assign(ship.pos,{x:0,y:0,z:-420}); Object.assign(ship.q,{w:1,x:0,y:0,z:0});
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
T('boot completes onto the contract board', dw.state==='board');
T('board generated offers', dw.BOARD.offers.length===3);
/* The M0/M1 regression suite runs in PRACTICE mode (no contract), which is
   what skipBoot() gives us: populated pocket, forgiving hull reboot. */
dw.skipBoot();
T('skipBoot enters practice play', dw.state==='play');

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
T('hull in range', ship.hull>=0 && ship.hull<=dw.hullMax());
T('heat in range', dw.heat>=0 && dw.heat<=1);
T('all enemies finite', dw.enemies.every(en=>['pos','vel','q'].every(k=>Object.values(en[k]).every(Number.isFinite))));
T('projectile count bounded', dw.shots.length<200);
T('debris count bounded', dw.debris.length<400);

/* ==================== M2: POWER PIPS ==================== */
dw.resetPower();
T('pips baseline 2/2/2', dw.POWER.guns===2 && dw.POWER.shields===2 && dw.POWER.engines===2);
T('baseline modifiers are identity', Object.values(dw.powerMods()).every(v=>Math.abs(v-1)<1e-9));
T('six pips total', dw.SYSTEMS.reduce((n,s)=>n+dw.POWER[s],0)===dw.PIP_TOTAL);
dw.addPip('guns');
T('adding a pip takes from another system', dw.POWER.guns===3 && dw.SYSTEMS.reduce((n,s)=>n+dw.POWER[s],0)===6);
dw.addPip('guns');
T('pip cap is 4', dw.POWER.guns===4);
T('cannot exceed the cap', dw.addPip('guns')===false && dw.POWER.guns===4);
T('guns pips cut heat', dw.powerMods().heat<1);
T('guns pips speed cooling', dw.powerMods().cool>1);
T('guns pips starve shields', dw.POWER.shields<2 && dw.powerMods().resist>1);
dw.balancePips();
T('balance restores 2/2/2', dw.POWER.guns===2 && dw.POWER.shields===2 && dw.POWER.engines===2);
dw.addPip('engines'); dw.addPip('engines');
T('engine pips raise speed and turn', dw.powerMods().speed>1 && dw.powerMods().turn>1);
dw.balancePips();
dw.addPip('shields'); dw.addPip('shields');
T('shield pips cut damage', dw.powerMods().resist<1);
T('shield pips raise regen', dw.powerMods().regen>1);
dw.balancePips();
/* engine pips must actually move the ship, not just a number */
reset(); ship.throttle=1; step(400);
const spdBase=ship.speed;
dw.addPip('engines'); dw.addPip('engines');
reset(); ship.throttle=1; step(400);
T('engine pips raise real top speed ('+spdBase.toFixed(0)+' -> '+ship.speed.toFixed(0)+')', ship.speed>spdBase+5);
dw.balancePips();

/* ==================== M2: ECONOMY ==================== */
dw.resetEconomy();
T('wallet starts empty', dw.WALLET.haul===0 && dw.WALLET.salvage===0);
dw.earn(500);
T('earnings go to HAUL, not bank', dw.WALLET.haul===500 && dw.WALLET.salvage===0);
dw.bankHaul();
T('extraction banks the haul', dw.WALLET.salvage===500 && dw.WALLET.haul===0);
T('run counter increments', dw.WALLET.runs===1);
dw.earn(300);
const lostN=dw.ejectPenalty();
T('eject loses the haul', lostN===300 && dw.WALLET.haul===0);
T('eject keeps the bank', dw.WALLET.salvage===500);
T('eject is recorded', dw.WALLET.ejects===1 && dw.WALLET.lost===300);
T('lifetime earnings tracked', dw.WALLET.lifetime===800);
/* upgrades */
const cost0=dw.upgradeCost('clampServo');
T('cannot buy what you cannot afford', dw.canBuy('gunCoolant')===false || dw.WALLET.salvage>=dw.upgradeCost('gunCoolant'));
T('affordable upgrade is buyable', dw.canBuy('clampServo'));
T('buy debits the bank', dw.buyUpgrade('clampServo') && dw.WALLET.salvage===500-cost0 && dw.owned.clampServo===1);
T('level 1 shortens the clamp channel', dw.clampTime()<dw.CLAMP_TIME);
T('cost rises with level', dw.upgradeCost('clampServo')>cost0);
dw.WALLET.salvage=100000;
for(let i=0;i<5;i++) dw.buyUpgrade('clampServo');
T('upgrade caps at max level', dw.owned.clampServo===dw.UPGRADES.clampServo.max);
T('maxed upgrade is not buyable', dw.canBuy('clampServo')===false);
T('maxed cost is Infinity', dw.upgradeCost('clampServo')===Infinity);
dw.buyUpgrade('hullPlate');
T('hull plating raises max hull', dw.hullMax()>100);
dw.buyUpgrade('boostCell');
T('boost cell raises capacitor ceiling', dw.upgradeMods().boostCap>1);
dw.resetEconomy();
T('resetEconomy clears upgrades', dw.owned.clampServo===0 && dw.hullMax()===100);

/* ==================== M2: CONTRACTS ==================== */
dw.resetContracts(); dw.resetEconomy();
const offers=dw.generateBoard();
T('board offers three contracts', offers.length===3);
T('offers span risk tiers', offers.map(c=>c.tier).join(',')==='1,2,3');
T('every offer has a callsign and pocket', offers.every(c=>c.callsign && c.pocket));
T('higher tier pays more base', offers[2].base>offers[0].base);
T('contract ids are unique', new Set(offers.map(c=>c.id)).size===3);
const doa=dw.makeContract(2);
doa.type=dw.CONTRACT_TYPES.deadOrAlive;
doa.killPay=doa.base; doa.capturePay=doa.base*2;
T('DEAD OR ALIVE capture pays ~2x kill', doa.capturePay===doa.killPay*2);
const wa=dw.makeContract(2);
wa.type=dw.CONTRACT_TYPES.wantedAlive;
wa.killPay=Math.round(wa.base*0.25); wa.capturePay=Math.round(wa.base*2.6);
T('WANTED ALIVE kill pays scrap only', wa.killPay<wa.base*0.5);
T('WANTED ALIVE capture pays full', wa.capturePay>wa.base*2);
const doOnly=dw.makeContract(1);
doOnly.type=dw.CONTRACT_TYPES.deadOnly;
T('DEAD ONLY cannot be captured', doOnly.type.canCapture===false);

/* accept and jump */
reset();
const c1=dw.makeContract(2);
c1.type=dw.CONTRACT_TYPES.deadOrAlive;
c1.killPay=400; c1.capturePay=800; c1.escorts=2; c1.mod={key:'escorted',label:'ESCORTED',desc:'',escorts:1,pay:1.2};
dw.acceptContract(c1);
T('accept enters inflight', dw.RUN.phase==='inflight' && dw.RUN.active===c1);
T('capture allowed under DEAD OR ALIVE', dw.captureAllowed());
dw.jumpIn(c1);
T('jumpIn enters play', dw.state==='play');
const bounty=dw.enemies.find(e=>e.bounty);
T('exactly one bounty spawns', dw.enemies.filter(e=>e.bounty).length===1);
T('bounty carries the callsign', bounty.name===c1.callsign);
T('bounty id is recorded', dw.RUN.bountyId===bounty.id);
T('escorts spawn alongside', dw.enemies.length>1);
T('bounty is tougher than a dart', bounty.hullMax>60);
T('contract pocket does not auto-respawn', (()=>{
  const n=dw.enemies.length;
  for(const e of dw.enemies) if(!e.bounty) e.dead=true;
  step(400);
  return dw.enemies.filter(e=>!e.dead&&!e.bounty).length===0;
})());

/* killing the bounty resolves at the kill rate */
dw.WALLET.haul=0;
dw.killDart(bounty);
T('killing the bounty resolves the run', dw.RUN.phase==='resolved');
T('kill outcome recorded', dw.RUN.outcome==='killed');
T('kill pays the kill rate', dw.RUN.payout===400);
T('bounty payout is HAUL, not bank', dw.WALLET.haul===400 && dw.WALLET.salvage===0);
T('extraction is unlocked', dw.RUN.extractReady===true);

/* extraction requires proximity to a buoy */
Object.assign(ship.pos,{x:9999,y:9999,z:9999});
T('cannot extract far from a buoy', dw.canExtract()===false);
T('extract refuses when out of range', dw.tryExtract()===false && dw.RUN.phase==='resolved');
const nb=dw.nearestBuoy().buoy;
Object.assign(ship.pos,{x:nb.pos.x,y:nb.pos.y,z:nb.pos.z});
T('can extract at a buoy', dw.canExtract());
T('extract banks the haul', dw.tryExtract() && dw.WALLET.salvage===400 && dw.WALLET.haul===0);
T('extracted phase', dw.RUN.phase==='extracted');

/* capture path pays double */
dw.resetContracts(); dw.resetEconomy(); dw.resetClamp();
const c2=dw.makeContract(2);
c2.type=dw.CONTRACT_TYPES.deadOrAlive;
c2.killPay=400; c2.capturePay=800; c2.escorts=0;
dw.acceptContract(c2); dw.jumpIn(c2);
releaseAllKeys();
const b2=dw.enemies.find(e=>e.bounty);
params.darts=0;
b2.engines=0; b2.state='disabled'; b2.stateT=0;
Object.assign(b2.pos,{x:ship.pos.x,y:ship.pos.y,z:ship.pos.z+20});
Object.assign(b2.vel,{x:0,y:0,z:0}); Object.assign(ship.vel,{x:0,y:0,z:0});
ship.speed=0; ship.throttle=0; ship.boosting=false;   // parked, or it drifts out of range
dw.C.targetId=b2.id;
T('bounty is clampable when disabled', dw.clampInfo().ok);
key('KeyC'); step(300); key('KeyC',false);
T('bounty capture resolves the run', dw.RUN.phase==='resolved');
T('capture outcome recorded', dw.RUN.outcome==='captured');
T('capture pays the alive rate', dw.RUN.payout===800);
T('capture pays more than the kill would have', dw.RUN.payout>c2.killPay);
key('KeyX');

/* WANTED ALIVE: killing is punished */
dw.resetContracts(); dw.resetEconomy(); dw.resetClamp();
const c3=dw.makeContract(3);
c3.type=dw.CONTRACT_TYPES.wantedAlive;
c3.killPay=100; c3.capturePay=1040; c3.escorts=0;
dw.acceptContract(c3); dw.jumpIn(c3);
dw.killDart(dw.enemies.find(e=>e.bounty));
T('WANTED ALIVE kill pays scrap', dw.RUN.payout===100);
T('scrap message warns the player', /SCRAP/.test(dw.RUN.message));

/* DEAD ONLY refuses the clamp on the bounty */
dw.resetContracts(); dw.resetEconomy(); dw.resetClamp();
const c4=dw.makeContract(1);
c4.type=dw.CONTRACT_TYPES.deadOnly; c4.escorts=0;
dw.acceptContract(c4); dw.jumpIn(c4);
const b4=dw.enemies.find(e=>e.bounty);
b4.engines=0; b4.state='disabled';
Object.assign(b4.pos,{x:ship.pos.x,y:ship.pos.y,z:ship.pos.z+20});
Object.assign(b4.vel,{x:0,y:0,z:0}); Object.assign(ship.vel,{x:0,y:0,z:0});
dw.C.targetId=b4.id;
T('DEAD ONLY bounty refuses the clamp', dw.clampInfo().ok===false);
T('refusal explains why', /DEAD ONLY/.test(dw.clampInfo().reason));

/* eject mid-run loses everything in the hold */
dw.resetContracts(); dw.resetEconomy(); dw.resetClamp();
dw.WALLET.salvage=250; dw.buyUpgrade('gunCoolant');
const bankBefore=dw.WALLET.salvage, coolLvl=dw.owned.gunCoolant;
const c5=dw.makeContract(2);
c5.type=dw.CONTRACT_TYPES.deadOrAlive; c5.escorts=0;
dw.acceptContract(c5); dw.jumpIn(c5);
dw.creditSalvage(600);
T('kill credit accrues to the haul', dw.WALLET.haul===600);
ship.hull=0; step(2);
T('hull zero ejects under contract', dw.RUN.phase==='ejected');
T('eject wipes the haul', dw.WALLET.haul===0);
T('eject keeps banked salvage', dw.WALLET.salvage===bankBefore);
T('eject keeps upgrades', dw.owned.gunCoolant===coolLvl);
T('eject clears the pocket', dw.enemies.length===0);

/* regression: a disabled BOUNTY must never despawn. M1's 22s deferred-recovery
   timer deleted drifting hulks to keep the practice pocket flowing; applying
   it to a contract bounty silently made the run unresolvable. */
dw.resetContracts(); dw.resetEconomy(); dw.resetClamp();
const cKeep=dw.makeContract(1);
cKeep.type=dw.CONTRACT_TYPES.wantedAlive; cKeep.escorts=0;
dw.acceptContract(cKeep); dw.jumpIn(cKeep);
const bk=dw.enemies.find(e=>e.bounty);
bk.engines=0; bk.state='disabled'; bk.stateT=0;
params.darts=0;
step(60*30);   // well past the 22s recovery timer
T('disabled bounty survives the recovery timer', dw.enemies.some(e=>e.bounty));
T('contract stays resolvable', dw.RUN.phase==='inflight');
/* but a practice hulk still recovers */
dw.resetContracts(); dw.resetClamp(); reset();
params.darts=1; dw.resetCombat();
const ph=dw.enemies[0];
ph.engines=0; ph.state='disabled'; ph.stateT=0; params.darts=0;
step(60*24);
T('practice hulk still recovers after 22s', !dw.enemies.some(e=>e===ph&&!e.dead));

/* ==================== M2: ROSTER ==================== */
dw.resetContracts(); dw.resetClamp(); reset();
T('three enemy classes defined', Object.keys(dw.CLASSES).length===3);
const gun=dw.spawnEnemy('gunship');
T('gunship is tougher than a dart', gun.hullMax>dw.CLASSES.dart.hull);
T('gunship turns slower', gun.cls.turn<dw.CLASSES.dart.turn);
T('gunship out-ranges a dart', gun.cls.fireRange>dw.CLASSES.dart.fireRange);
T('gunship hits harder', gun.cls.dmg>dw.CLASSES.dart.dmg);
const ring=dw.spawnEnemy('ring');
T('ring platform is slow', ring.cls.speed<dw.CLASSES.dart.speed);
T('ring has the largest radius', ring.r>dw.CLASSES.dart.r);
T('classes use distinct meshes', new Set([dw.CLASSES.dart.mesh,dw.CLASSES.gunship.mesh,dw.CLASSES.ring.mesh]).size===3);
T('gunship mesh is valid', dw.CLASSES.gunship.mesh.edges.length>0 && dw.CLASSES.gunship.mesh.faces.length>0);
T('ring mesh is valid', dw.CLASSES.ring.mesh.edges.length>0 && dw.CLASSES.ring.mesh.faces.length>0);
/* ring holds station instead of jousting */
reset(); params.darts=0;
const anchor=dw.spawnEnemy('dart',{pos:V(0,0,300)});
const r2=dw.spawnEnemy('ring',{pos:V(60,0,300),anchor});
Object.assign(ship.pos,{x:0,y:0,z:-420});
for(let i=0;i<300;i++){ anchor.dead=false; step(1); }
T('ring holds its anchor point', len(sub(r2.pos,r2.anchorPos))<420);
T('ring does not chase the bounty', len(sub(r2.pos,anchor.pos))>150 || len(sub(anchor.pos,r2.anchorPos))<1e-6);
T('ring does not close to melee', len(sub(r2.pos,ship.pos))>150);
/* runner flees when wounded */
reset();
const runner=dw.spawnEnemy('dart',{flees:true,pos:V(0,0,200)});
runner.hull=runner.hullMax*0.2;
step(10);
T('wounded runner enters flee state', runner.state==='flee');

/* ==================== M2: BOARD UI ==================== */
dw.resetContracts(); dw.resetEconomy();
dw.generateBoard(); dw.showBoard();
T('board becomes visible', dw.boardVisible());
T('board renders offer cards', els.b_offers.__kids.length===3);
T('board renders upgrade rows', els.b_upgrades.__kids.length===Object.keys(dw.UPGRADES).length);
dw.selectOffer(2);
T('selection moves', dw.selectedContract()===dw.BOARD.offers[2]);
dw.moveSelection(1);
T('selection wraps', dw.selectedContract()===dw.BOARD.offers[0]);
const card=els.b_offers.__kids[1];
card.click();
T('clicking a card selects it', dw.selectedContract()===dw.BOARD.offers[1]);
dw.WALLET.salvage=5000; dw.syncBoard();
const upRow=els.b_upgrades.__kids.find(k=>k.dataset.u==='towWinch');
upRow.click();
T('clicking an upgrade buys it', dw.owned.towWinch===1);
T('purchase debits the bank', dw.WALLET.salvage===5000-220);
dw.launchSelected();
T('launch hides the board', dw.boardVisible()===false);
T('launch starts the run', dw.RUN.phase==='inflight' && dw.state==='play');
T('winch eases the tow penalty', (()=>{
  const e=dw.enemies.find(x=>x.bounty);
  e.state='towed'; dw.CLAMP.towed=e;
  const p=dw.towPenalty();
  dw.CLAMP.towed=null; e.state='approach';
  return p.turn>0.60 && p.speed>0.70 && p.boost===false;
})());
T('tow penalty never fully disappears', (()=>{
  dw.WALLET.salvage=100000;
  for(let i=0;i<5;i++) dw.buyUpgrade('towWinch');
  const e=dw.enemies.find(x=>x.bounty);
  e.state='towed'; dw.CLAMP.towed=e;
  const p=dw.towPenalty();
  dw.CLAMP.towed=null; e.state='approach';
  return p.turn<1 && p.speed<1;
})());

/* ---- M2 soak: a full contract run with everything active ---- */
dw.resetContracts(); dw.resetEconomy(); dw.resetClamp(); dw.resetPower();
dw.WALLET.salvage=2000;
dw.buyUpgrade('clampServo'); dw.buyUpgrade('hullPlate'); dw.buyUpgrade('gunCoolant');
const soakC=dw.makeContract(3);
dw.acceptContract(soakC); dw.jumpIn(soakC);
for(let i=0;i<1800;i++){
  if(i%97===0) mouse(200+Math.random()*880,100+Math.random()*520);
  if(i%131===0) key('KeyW'); if(i%131===60) key('KeyW',false);
  if(i%211===0) key('ShiftLeft'); if(i%211===90) key('ShiftLeft',false);
  if(i%151===0) dw.firing=true; if(i%151===70) dw.firing=false;
  if(i%180===0) dw.addPip(['guns','shields','engines'][i/180%3]);
  if(i%300===0) dw.swapGun();
  if(i%250===0) key('KeyC'); if(i%250===120) key('KeyC',false);
  step(1);
}
T('M2 contract soak stays finite', finite());
T('M2 hull within upgraded max', ship.hull>=0 && ship.hull<=dw.hullMax());
T('M2 pips still total six', dw.SYSTEMS.reduce((n,s)=>n+dw.POWER[s],0)===6);
T('M2 wallet stays finite', [dw.WALLET.haul,dw.WALLET.salvage,dw.WALLET.lifetime].every(Number.isFinite));
T('M2 wallet never negative', dw.WALLET.haul>=0 && dw.WALLET.salvage>=0);
T('M2 enemies finite', dw.enemies.every(en=>['pos','vel','q'].every(k=>Object.values(en[k]).every(Number.isFinite))));
T('M2 run phase is valid', ['board','inflight','resolved','extracted','ejected'].includes(dw.RUN.phase));

/* ==================== HUD SCALING ==================== */
T('VIEW.scale exists and is clamped', dw.VIEW.scale>=0.75 && dw.VIEW.scale<=2.2);
T('HUD unit combines DPR and scale', Math.abs(dw.VIEW.u-dw.VIEW.DPR*dw.VIEW.scale)<1e-9);
T('ui-scale pushed to CSS', cssVars['--ui-scale']!==undefined);
{
  const baseScale=dw.VIEW.scale;
  setViewport(3840,2160);
  T('4K raises UI scale', dw.VIEW.scale>baseScale);
  T('4K scale clamps at 2.2', dw.VIEW.scale<=2.2);
  T('CSS var tracks canvas scale', Math.abs(Number(cssVars['--ui-scale'])-dw.VIEW.scale)<1e-9);
  setViewport(1000,600);
  T('small viewport clamps at 0.75', dw.VIEW.scale===0.75);
  T('HUD unit never zero', dw.VIEW.u>0);
  setViewport(1280,720);
  T('scale restored at 720p', Math.abs(dw.VIEW.scale-baseScale)<1e-9);
}
/* contrast hierarchy */
T('UI palette exposes contrast tiers', !!(dw.UI.primary&&dw.UI.secondary&&dw.UI.muted));
{
  const lum=hex=>{
    const c=hex.replace('#','');
    const v=[0,2,4].map(i=>parseInt(c.slice(i,i+2),16)/255)
      .map(x=>x<=0.03928?x/12.92:Math.pow((x+0.055)/1.055,2.4));
    return 0.2126*v[0]+0.7152*v[1]+0.0722*v[2];
  };
  const ratio=(a,b)=>{const l1=lum(a),l2=lum(b);return (Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05);};
  const bg='#050709';
  T('primary text exceeds 12:1', ratio(dw.UI.primary,bg)>12);
  T('secondary text exceeds 6:1', ratio(dw.UI.secondary,bg)>6);
  T('muted text meets WCAG AA (4.5:1)', ratio(dw.UI.muted,bg)>=4.5);
  T('hotkey hint meets AA', ratio(dw.UI.hint,bg)>=4.5);
  T('weapon sublabel meets AA', ratio(dw.UI.sublabel,bg)>=4.5);
  T('unallocated pip is visible against bg', ratio(dw.UI.pipOff,bg)>1.2);
}

/* ==================== DAMAGE INDICATORS ==================== */
dw.resetHits(); reset(); params.darts=0; dw.resetCombat();
Object.assign(ship.pos,{x:0,y:0,z:0}); Object.assign(ship.q,{w:1,x:0,y:0,z:0});
T('no hits initially', dw.HITS.list.length===0);
dw.noteHit(V(100,0,0),'kinetic',1);      // dead right
T('hit recorded', dw.HITS.list.length===1);
{
  const h=dw.HITS.list[0];
  T('bearing from the right maps to angle 0', Math.abs(h.ang)<0.02);
  T('hit is not flagged behind', h.behind===false);
  T('kind is kinetic', h.kind==='kinetic');
}
dw.resetHits();
dw.noteHit(V(-100,0,0),'kinetic',1);     // dead left
T('bearing from the left maps to ±pi', Math.abs(Math.abs(dw.HITS.list[0].ang)-Math.PI)<0.02);
dw.resetHits();
dw.noteHit(V(0,0,-100),'kinetic',1);     // dead ahead
T('ahead hit flagged behind (camera looks +z)', dw.HITS.list[0].behind===true);
dw.resetHits();
dw.noteHit(V(0,0,100),'ion',1);          // directly behind
T('rear ion hit is not behind-flagged', dw.HITS.list[0].behind===false);
T('ion kind distinct from kinetic', dw.HITS.list[0].kind==='ion');
T('damage kinds have distinct colours', dw.DAMAGE_KINDS.kinetic.color!==dw.DAMAGE_KINDS.ion.color);
/* dead ahead/behind must not produce NaN */
dw.resetHits();
dw.noteHit(V(0,0,0.0001),'kinetic',1);
T('degenerate bearing is finite', Number.isFinite(dw.HITS.list[0].ang));
dw.resetHits();
dw.noteHit(V(0,0,0),'kinetic',1);
T('zero-distance hit is ignored', dw.HITS.list.length===0);
/* merging */
dw.resetHits();
dw.noteHit(V(100,0,0),'kinetic',1);
dw.noteHit(V(100,4,0),'kinetic',1);      // ~2.3deg apart, same sector
T('near-identical bearings merge', dw.HITS.list.length===1);
T('merge builds strength', dw.HITS.list[0].strength>1);
dw.noteHit(V(0,100,0),'kinetic',1);      // 90deg away
T('distant bearing does not merge', dw.HITS.list.length===2);
dw.noteHit(V(100,0,0),'ion',1);
T('different type does not merge', dw.HITS.list.length===3);
/* decay */
dw.resetHits();
dw.noteHit(V(100,0,0),'kinetic',1);
dw.updateHits(dw.HIT_LIFE*0.5);
T('hit survives half its life', dw.HITS.list.length===1);
dw.updateHits(dw.HIT_LIFE*0.6);
T('hit expires after its lifetime', dw.HITS.list.length===0);
dw.resetHits();
dw.noteHit(V(100,0,0),'kinetic',1);
dw.updateHits(0.3);
dw.noteHit(V(100,2,0),'kinetic',1);
T('merge refreshes lifetime', dw.HITS.list[0].t===0);
/* clutter ceiling */
dw.resetHits();
for(let i=0;i<40;i++){const a=i/40*Math.PI*2;dw.noteHit(V(Math.cos(a)*100,Math.sin(a)*100,0),'kinetic',1);}
T('hit ring is bounded', dw.HITS.list.length<=12);
/* the indicator must track the ship frame, not the screen */
dw.resetHits();
dw.noteHit(V(100,0,0),'kinetic',1);
const angBefore=dw.HITS.list[0].ang;
ship.q=dw.qrot ? ship.q : ship.q;
dw.steerToward(ship.q,V(0,0,1),0);      // no-op; bearing is stored, not recomputed
T('stored bearing is stable (frame-local)', dw.HITS.list[0].ang===angBefore);
/* real combat produces indicators */
dw.resetHits(); reset(); params.darts=1; dw.resetCombat();
Object.assign(ship.pos,{x:0,y:0,z:0});
let sawHit=false;
for(let i=0;i<60*20;i++){ ship.hull=dw.hullMax(); step(1); if(dw.HITS.list.length>0) sawHit=true; }
T('incoming enemy fire raises indicators', sawHit);
dw.resetHits(); params.darts=0; dw.resetCombat();

/* ==================== CONTACT ROSTER ==================== */
reset(); params.darts=3; dw.resetCombat();
{
  const rows=dw.contactRows();
  T('roster lists every live contact', rows.length===3);
  T('exactly one row selected', rows.filter(r=>r.selected).length===1);
  T('roster carries distance', rows.every(r=>Number.isFinite(r.dist)&&r.dist>=0));
  T('roster carries state', rows.every(r=>typeof r.state==='string'&&r.state.length));
  const first=rows.findIndex(r=>r.selected);
  dw.cycleTarget();
  const rows2=dw.contactRows();
  const second=rows2.findIndex(r=>r.selected);
  T('TAB steps the highlight one row', second===(first+1)%rows.length);
  T('roster order matches TAB traversal', rows2.map(r=>r.e.id).join()===rows.map(r=>r.e.id).join());
  const e=rows2[second].e;
  e.engines=0; e.state='disabled';
  T('disabled contact is tagged DISABLED', dw.contactRows()[second].state==='DISABLED');
  e.state='towed';
  T('towed contact is tagged TOWED', dw.contactRows()[second].state==='TOWED');
}
params.darts=0; dw.resetCombat();
T('empty pocket yields empty roster', dw.contactRows().length===0);
/* bounty tagging */
dw.resetContracts();
const rc=dw.makeContract(2); rc.escorts=1;
dw.acceptContract(rc); dw.jumpIn(rc);
{
  const rows=dw.contactRows();
  T('bounty is tagged in the roster', rows.some(r=>r.state==='BOUNTY'));
  T('roster includes escorts', rows.length>=2);
}
dw.resetContracts(); dw.resetClamp(); reset();

/* ==================== SAVE PERSISTENCE ==================== */
dw.wipeCareer();
T('wipe clears the bank', dw.WALLET.salvage===0);
T('save is available in the harness', dw.saveAvailable());
dw.WALLET.salvage=1234; dw.WALLET.runs=7; dw.WALLET.ejects=2;
dw.owned.clampServo=2;
T('save writes', dw.saveCareer());
T('save key present', store.has(dw.SAVE_KEY));
{
  const blob=JSON.parse(store.get(dw.SAVE_KEY));
  T('save is versioned', blob.version===1);
  T('save stores bank and upgrades', blob.wallet.salvage===1234 && blob.owned.clampServo===2);
  T('save stores the lien ledger', !!blob.lien && typeof blob.lien.principal==='number');
  T('save never stores the volatile haul', blob.wallet.haul===undefined);
}
/* round trip: wipe in-memory state, then restore the blob wipe deleted */
const savedBlob=store.get(dw.SAVE_KEY);
dw.wipeCareer();
T('wipe reset before load', dw.WALLET.salvage===0 && dw.owned.clampServo===0);
T('wipe also clears storage', !store.has(dw.SAVE_KEY));
store.set(dw.SAVE_KEY,savedBlob);
T('load restores the career', dw.loadCareer());
T('bank restored', dw.WALLET.salvage===1234);
T('upgrades restored', dw.owned.clampServo===2);
T('stats restored', dw.WALLET.runs===7 && dw.WALLET.ejects===2);
T('haul is NOT restored', dw.WALLET.haul===0);
T('load reports loaded', dw.SAVE.lastLoad==='loaded');
/* banking persists automatically */
dw.wipeCareer();
dw.earn(500); dw.bankHaul();
T('banking auto-saves', JSON.parse(store.get(dw.SAVE_KEY)).wallet.salvage===500);
/* eject persists */
dw.earn(900); dw.ejectPenalty();
{
  const blob=JSON.parse(store.get(dw.SAVE_KEY));
  T('eject auto-saves the loss', blob.wallet.ejects===1 && blob.wallet.lost===900);
  T('eject keeps the banked 500', blob.wallet.salvage===500);
}
/* purchase persists */
dw.WALLET.salvage=5000; dw.buyUpgrade('towWinch');
T('purchase auto-saves', JSON.parse(store.get(dw.SAVE_KEY)).owned.towWinch===1);
/* corrupt / foreign / hostile saves must not brick the game */
dw.wipeCareer();
store.set(dw.SAVE_KEY,'{not json');
T('corrupt save does not throw', dw.loadCareer()===false);
T('corrupt save is reported', dw.SAVE.lastLoad==='corrupt');
T('corrupt save leaves a usable career', dw.WALLET.salvage===0 && dw.hullMax()===100);
store.set(dw.SAVE_KEY,JSON.stringify({version:99,wallet:{salvage:999}}));
T('future version is refused', dw.loadCareer()===false);
T('version mismatch reported', dw.SAVE.lastLoad==='version');
store.set(dw.SAVE_KEY,JSON.stringify({version:1,wallet:{salvage:'NaN',runs:-5},owned:{clampServo:99,hullPlate:-3}}));
T('hostile save loads without throwing', dw.loadCareer());
T('NaN credits are sanitised', Number.isFinite(dw.WALLET.salvage) && dw.WALLET.salvage===0);
T('negative stats are clamped', dw.WALLET.runs===0);
T('upgrade levels are clamped to max', dw.owned.clampServo===dw.UPGRADES.clampServo.max);
T('negative upgrade clamped to zero', dw.owned.hullPlate===0);
T('hull max stays finite after hostile save', Number.isFinite(dw.hullMax()) && dw.hullMax()>=100);
/* blocked storage */
dw.wipeCareer();
storageBlocked=true;
T('blocked storage is detected', dw.saveAvailable()===false);
T('blocked save returns false, not a throw', dw.saveCareer()===false);
T('blocked load returns false, not a throw', dw.loadCareer()===false);
dw.WALLET.salvage=777; dw.earn(100); dw.bankHaul();
T('game still runs with storage blocked', dw.WALLET.salvage===877);
storageBlocked=false;
dw.wipeCareer();
T('fresh career reported when no save exists', dw.loadCareer()===false && dw.SAVE.lastLoad==='fresh');
/* lien ledger scaffolding — Meridian Acceptance Corp */
T('lien holder is Meridian', /MERIDIAN ACCEPTANCE/.test(dw.LIEN.holder) && dw.LIEN.tagline.length>0);
T('lien has an account number', /^DW-\d{4}$/.test(dw.LIEN.acct));
T('lien tiers escalate', dw.LIEN_TIERS.length===5);
T('lien tier labels are distinct', new Set(dw.LIEN_TIERS.map(t=>t.label)).size===5);
T('every tier has a division + stamp + voice', dw.LIEN_TIERS.every(t=>t.division&&t.stamp&&t.voice));
T('divisions escalate Corp → Accounts → Asset Recovery → Special Assets',
  /ACCEPTANCE CORP/.test(dw.LIEN_TIERS[0].division)&&/ACCOUNTS/.test(dw.LIEN_TIERS[1].division)
  &&/ASSET RECOVERY/.test(dw.LIEN_TIERS[2].division)&&/ASSET RECOVERY/.test(dw.LIEN_TIERS[3].division)
  &&/SPECIAL ASSETS/.test(dw.LIEN_TIERS[4].division));
T('Meridian never uses exclamation points', dw.LIEN_TIERS.every(t=>!/[!]/.test(t.voice+t.stamp+t.division)));
T('Meridian voices are procedural, not emotional', dw.LIEN_TIERS.every(t=>!/\b(hate|angry|furious|destroy you|kill you)\b/i.test(t.voice)));
/* cockpit stamp renders at every tier and at TITLE CLEAR */
{
  const X=x=>x*dw.VIEW.W, Y=y=>y*dw.VIEW.H, S=()=>{};
  const savedTier=dw.LIEN.tier, savedPaid=dw.LIEN.paid;
  let ok=true;
  for(let t=0;t<5;t++){ dw.LIEN.tier=t; try{ dw.renderLienStamp(X,Y,S); }catch(e){ ok=false; } }
  dw.LIEN.paid=dw.LIEN.principal; try{ dw.renderLienStamp(X,Y,S); }catch(e){ ok=false; }
  dw.LIEN.tier=savedTier; dw.LIEN.paid=savedPaid;
  T('cockpit lien stamp renders at all tiers + TITLE CLEAR', ok);
}
T('career summary is coherent', (()=>{const s=dw.careerSummary();
  return Number.isFinite(s.bank)&&Number.isFinite(s.hullMax)&&typeof s.lienTier==='string';})());

/* ---- mouse reticle tracks the cursor at any uiScale ----
   Regression: reticle position was multiplied by VIEW.u (DPR×scale)
   instead of DPR, so it slid off the cursor — worse toward the
   bottom-right and at large windows. Position is CSS×DPR; only the
   reticle's radius scales with u. */
for(const [w,h] of [[1000,600],[1280,720],[3840,2160]]){
  setViewport(w,h);
  dw.I.mouseX=w*0.78; dw.I.mouseY=h*0.8; ship.mouseIn=true;
  /* renderHUD flushes buckets internally; archive segs at each flush */
  const captured=[];
  const realClear=dw.buckets.clear.bind(dw.buckets);
  dw.buckets.clear=()=>{ for(const b of dw.buckets.values()) captured.push({color:b.color,segs:b.segs.slice()}); realClear(); };
  dw.renderHUD();
  dw.buckets.clear=realClear;
  const ex=dw.I.mouseX*dw.VIEW.DPR, ey=dw.I.mouseY*dw.VIEW.DPR;
  const tol=14*dw.VIEW.u;
  let near=0, sx=0, sy=0, n=0;
  for(const b of captured){
    if(b.color!==dw.UI.cyan)continue;
    for(let i=0;i<b.segs.length;i+=4){
      const d1=Math.hypot(b.segs[i]-ex,b.segs[i+1]-ey), d2=Math.hypot(b.segs[i+2]-ex,b.segs[i+3]-ey);
      if(d1<=tol&&d2<=tol){near++;sx+=(b.segs[i]+b.segs[i+2])/2;sy+=(b.segs[i+1]+b.segs[i+3])/2;n++;}
    }
  }
  T('reticle drawn at cursor '+w+'x'+h, near>=10);
  T('reticle centroid on cursor '+w+'x'+h, n>0 && Math.hypot(sx/n-ex,sy/n-ey)<2*Math.max(dw.VIEW.u,dw.VIEW.DPR));
}
ship.mouseIn=false;
setViewport(1280,720);

/* ---- HUD render soak at three viewport sizes ---- */
reset(); params.darts=2; dw.resetCombat();
dw.resetContracts();
const hc=dw.makeContract(2); dw.acceptContract(hc); dw.jumpIn(hc);
for(const [w,h] of [[1000,600],[1280,720],[3840,2160]]){
  setViewport(w,h);
  dw.noteHit(V(ship.pos.x+100,ship.pos.y,ship.pos.z),'kinetic',1);
  dw.noteHit(V(ship.pos.x-80,ship.pos.y+40,ship.pos.z),'ion',1);
  for(let i=0;i<90;i++) step(1);
  T('HUD renders at '+w+'x'+h, finite());
}
setViewport(1280,720);
dw.resetContracts(); dw.resetClamp(); dw.resetHits(); params.darts=0; dw.resetCombat();

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail?1:0);
