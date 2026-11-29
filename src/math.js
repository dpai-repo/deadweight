/* Vector / quaternion maths. Pure — no game state. */

export const V=(x=0,y=0,z=0)=>({x,y,z});

export const vadd=(a,b)=>V(a.x+b.x,a.y+b.y,a.z+b.z);

export const vsub=(a,b)=>V(a.x-b.x,a.y-b.y,a.z-b.z);

export const vscale=(a,s)=>V(a.x*s,a.y*s,a.z*s);

export const vdot=(a,b)=>a.x*b.x+a.y*b.y+a.z*b.z;

export const vcross=(a,b)=>V(a.y*b.z-a.z*b.y, a.z*b.x-a.x*b.z, a.x*b.y-a.y*b.x);

export const vlen=a=>Math.hypot(a.x,a.y,a.z);

export const vnorm=a=>{const l=vlen(a)||1;return vscale(a,1/l);};

export const clamp=(x,a,b)=>x<a?a:(x>b?b:x);

export const lerp=(a,b,t)=>a+(b-a)*t;

export const rand=(a,b)=>a+Math.random()*(b-a);

export const Q=(w=1,x=0,y=0,z=0)=>({w,x,y,z});

export function qnorm(q){const l=Math.hypot(q.w,q.x,q.y,q.z)||1;q.w/=l;q.x/=l;q.y/=l;q.z/=l;return q;}

export function qmul(a,b){return Q(
  a.w*b.w-a.x*b.x-a.y*b.y-a.z*b.z,
  a.w*b.x+a.x*b.w+a.y*b.z-a.z*b.y,
  a.w*b.y-a.x*b.z+a.y*b.w+a.z*b.x,
  a.w*b.z+a.x*b.y-a.y*b.x+a.z*b.w);}

export function qrot(q,v){
  const tx=2*(q.y*v.z-q.z*v.y), ty=2*(q.z*v.x-q.x*v.z), tz=2*(q.x*v.y-q.y*v.x);
  return V(v.x+q.w*tx+q.y*tz-q.z*ty,
           v.y+q.w*ty+q.z*tx-q.x*tz,
           v.z+q.w*tz+q.x*ty-q.y*tx);}

export function qint(q,w,dt){
  const dq=qmul(q,Q(0,w.x*dt*0.5,w.y*dt*0.5,w.z*dt*0.5));
  q.w+=dq.w;q.x+=dq.x;q.y+=dq.y;q.z+=dq.z;return qnorm(q);}
