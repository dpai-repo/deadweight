/* Ship + sim state and the flight law (corner speed, drift, RCS interlock). */

import { Q, V, clamp, qrot } from './math.js';
import { DEFAULTS, HULLS, MAXSPD } from './config.js';

export const S = {
  state:'engage', bootT:0, playT:0, glitchT:0, shake:0, fovKick:0,
  simT:0, fps:60, boundaryWarn:false, activeHull:'tug', loadout:'bolts',
};

export const params={...DEFAULTS};

export const cornerSpeed=()=>MAXSPD*params.cornerPct/100;

export function turnFactor(s){
  const c=cornerSpeed();
  if(s<=c) return 0.55+0.45*(s/Math.max(c,1));
  return clamp(1-((s-c)/Math.max(MAXSPD-c,1))*0.55, 0.2, 1);
}

export function rcsLimit(){return HULLS[S.activeHull].rcsLimit;}

export function strafeAuthority(s){
  const lim=rcsLimit();
  if(s>=lim)return 0;
  if(s<=40)return 1;
  return clamp(1-(s-40)/Math.max(lim-40,1),0,1);
}

export function rcsLocked(){return ship.speed>=rcsLimit();}

export const ship={
  pos:V(0,0,-420), q:Q(), vel:V(), w:V(),       // w = body angular velocity
  throttle:0.5, speed:0, cap:1, boosting:false, strafe:0,
  hull:100, lastHit:-99, stick:{x:0,y:0}, mouseIn:false,
};

export function basis(){
  return {r:qrot(ship.q,V(1,0,0)), u:qrot(ship.q,V(0,1,0)), f:qrot(ship.q,V(0,0,1))};
}
