/* M2 balance probe: is capture a DIFFERENT fight, or just a better kill?
 * Drives an aim-bot through generated contracts and reports outcomes.
 *   node tools/probe-contracts.mjs
 */
import fs from 'node:fs';
import vm from 'node:vm';

const SEED = Number(process.env.SEED || 20261117) >>> 0;
function mulberry32(a){return function(){a|=0;a=(a+0x6D2B79F5)|0;let t=Math.imul(a^(a>>>15),1|a);t=(t+Math.imul(t^(t>>>7),61|t))^t;return ((t^(t>>>14))>>>0)/4294967296;};}
const rnd = mulberry32(SEED); Math.random = rnd;

let clock=0, rafCb=null; const winH={}, els={};
const grad={addColorStop(){}};
const ctxStub=new Proxy({},{get(t,p){if(p==='createRadialGradient'||p==='createLinearGradient')return()=>grad;if(p==='measureText')return()=>({width:10});if(!(p in t))t[p]=()=>{};return t[p];},set(t,p,v){t[p]=v;return true;}});
function makeEl(id,dataset){const el={id,dataset:dataset||{},style:{},value:'0',textContent:'',width:0,height:0,__h:{},__kids:[],_html:'',
 classList:{_s:new Set(),add(c){this._s.add(c);},remove(c){this._s.delete(c);},toggle(c,f){if(f===undefined){this._s.has(c)?this._s.delete(c):this._s.add(c);}else{f?this._s.add(c):this._s.delete(c);}},contains(c){return this._s.has(c);}},
 addEventListener(t,f){(el.__h[t]=el.__h[t]||[]).push(f);},focus(){},blur(){},setAttribute(){},
 getBoundingClientRect(){return{left:0,top:0,width:1280,height:720};},getContext(){return ctxStub;},
 querySelectorAll(s){const c=s.replace(/^\./,'');return el.__kids.filter(k=>k.classList.contains(c));},querySelector(s){return el.querySelectorAll(s)[0]||null;},click(){}};
 Object.defineProperty(el,'className',{get(){return [...el.classList._s].join(' ');},set(v){el.classList._s=new Set(String(v).split(/\s+/).filter(Boolean));}});
 Object.defineProperty(el,'innerHTML',{get(){return el._html;},set(h){el._html=String(h);el.__kids=[];}});
 return el;}
const sandbox={console,performance:{now:()=>clock},requestAnimationFrame:cb=>{rafCb=cb;},cancelAnimationFrame(){},
 devicePixelRatio:1,innerWidth:1280,innerHeight:720,addEventListener:(t,f)=>{(winH[t]=winH[t]||[]).push(f);},
 document:{hidden:false,getElementById:id=>els[id]||(els[id]=makeEl(id)),querySelectorAll:s=>s==='.lo'?[makeEl('a',{gun:'bolts'}),makeEl('b',{gun:'ion'})]:[],addEventListener(){}}};
sandbox.window=sandbox;
const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
const js=html.match(/<script>([\s\S]*)<\/script>/)[1];
vm.createContext(sandbox); vm.runInContext(js,sandbox,{filename:'game.js'});
const dw=sandbox.__dw, ship=dw.ship;
const step=(n=1)=>{for(let i=0;i<n;i++){clock+=1000/60;const cb=rafCb;rafCb=null;cb(clock);}};
const key=(c,d=true)=>{for(const f of winH[d?'keydown':'keyup']||[])f({code:c,repeat:false,preventDefault(){},target:{tagName:'CANVAS'}});};
const mouse=(x,y)=>{for(const f of els.game.__h.mousemove||[])f({clientX:x,clientY:y});};
const V=(x,y,z)=>({x,y,z});
const sub=(a,b)=>V(a.x-b.x,a.y-b.y,a.z-b.z);
const len=a=>Math.hypot(a.x,a.y,a.z);

dw.skipBoot();

/* aim-bot: steer the nose directly onto the lead solution (same approach the
   smoke suite uses — driving the mouse reticle adds a control lag that makes
   the bot miss everything and tells you nothing about balance). */
function aimAt(e, gun){
  const rel=sub(e.pos,ship.pos);
  const w=dw.WEAPONS[gun];
  const rv=sub(e.vel,ship.vel);
  const t=dw.leadTime(rel,rv,w.speed);
  const aim=t!=null?{x:e.pos.x+rv.x*t,y:e.pos.y+rv.y*t,z:e.pos.z+rv.z*t}:e.pos;
  ship.q=dw.steerToward(ship.q,sub(aim,ship.pos),90*Math.PI/180/60);
  const B=dw.basis();
  const d=sub(aim,ship.pos);
  const rz=d.x*B.f.x+d.y*B.f.y+d.z*B.f.z;
  const rx=d.x*B.r.x+d.y*B.r.y+d.z*B.r.z;
  const ry=d.x*B.u.x+d.y*B.u.y+d.z*B.u.z;
  return rz>0 && Math.hypot(rx,ry)/rz < 0.05;
}

function runContract(type, gun, mode, tier){
  dw.resetContracts(); dw.resetEconomy(); dw.resetClamp(); dw.resetPower();
  const c=dw.makeContract(tier);
  c.type=dw.CONTRACT_TYPES[type];
  c.killPay=Math.round(c.base*c.type.killMul);
  c.capturePay=Math.round(c.base*c.type.captureMul);
  dw.acceptContract(c); dw.jumpIn(c);
  dw.loadout=gun;
  ship.throttle=0.5;
  let firstKill=null, disables=0, captured=false, killed=false, hullMin=100;
  const bounty=()=>dw.enemies.find(e=>e.bounty);
  for(let i=0;i<3600;i++){
    const b=bounty();
    /* The skilled capture line: disable the escorts FIRST (ion doesn't kill,
       it silences), then work the bounty. Parking beside a hulk with live
       escorts is how you die — which is the point of the mechanic. */
    let target;
    if(mode==='capture'){
      const live=dw.enemies.filter(e=>!e.dead&&e.state!=='disabled'&&e.state!=='towed');
      live.sort((x,y)=>len(sub(x.pos,ship.pos))-len(sub(y.pos,ship.pos)));
      target = live[0] || b;
    }else{
      target = dw.target;
    }
    if(target){
      const on=aimAt(target,gun);
      dw.firing = on && target.state!=='disabled' && target.state!=='towed';
      if(mode==='capture'&&target.bounty&&target.state==='disabled'){
        /* Approach, brake to match, then hold station and clamp. Without
           the brake the bot flies past at 60 u/s and the channel never
           becomes eligible — which is the intended precision cost. */
        const d=len(sub(target.pos,ship.pos));
        const rel=len(sub(target.vel,ship.vel));
        /* proportional close on a 30m station, then brake to match */
        ship.throttle=Math.max(0,Math.min(0.5,(d-30)/120));
        key('Space', d<45 && rel>18);
        key('KeyC', d<44 && rel<24);
      }else{
        key('Space',false); key('KeyC',false);
      }
    }
    step(1);
    hullMin=Math.min(hullMin,ship.hull);
    if(firstKill===null&&dw.kills>0)firstKill=i/60;
    if(dw.RUN.phase==='resolved'){
      captured=dw.RUN.outcome==='captured'; killed=dw.RUN.outcome==='killed';
      break;
    }
    if(dw.RUN.phase==='ejected')break;
  }
  key('KeyC',false); key('Space',false); dw.firing=false;
  return {type,gun,mode,tier,
    outcome:dw.RUN.phase==='ejected'?'EJECTED':(captured?'captured':killed?'killed':'timeout'),
    payout:dw.RUN.payout, haul:dw.WALLET.haul,
    firstKill:firstKill?firstKill.toFixed(1):'-',
    hullMin:Math.round(hullMin), escorts:dw.enemies.filter(e=>!e.bounty&&!e.dead).length};
}

console.log('tier type            gun   mode     outcome   payout  haul  1stKill  hullMin  escortsLeft');
for(const tier of [1,2,3]){
  for(const [type,gun,mode] of [
    ['deadOrAlive','bolts','kill'],
    ['deadOrAlive','ion','capture'],
    ['wantedAlive','bolts','kill'],
    ['wantedAlive','ion','capture'],
    ['deadOnly','bolts','kill'],
  ]){
    const r=runContract(type,gun,mode,tier);
    console.log(
      String(r.tier).padEnd(5)+r.type.padEnd(16)+r.gun.padEnd(6)+r.mode.padEnd(9)+
      r.outcome.padEnd(10)+String(r.payout).padStart(6)+String(r.haul).padStart(6)+
      String(r.firstKill).padStart(9)+String(r.hullMin).padStart(9)+String(r.escorts).padStart(13));
  }
}
