/* Procedural geometry: rocks, planet, derelict, buoys, starfield, dust, DART mesh. */

import { Q, V, qnorm, rand, vadd, vcross, vdot, vnorm, vscale, vsub } from './math.js';

export const PHI=(1+Math.sqrt(5))/2;

export function icoMesh(){
  const t=PHI;
  const verts=[[-1,t,0],[1,t,0],[-1,-t,0],[1,-t,0],[0,-1,t],[0,1,t],
    [0,-1,-t],[0,1,-t],[t,0,-1],[t,0,1],[-t,0,-1],[-t,0,1]].map(v=>vnorm(V(...v)));
  const faces=[[0,11,5],[0,5,1],[0,1,7],[0,7,10],[0,10,11],[1,5,9],[5,11,4],
    [11,10,2],[10,7,6],[7,1,8],[3,9,4],[3,4,2],[3,2,6],[3,6,8],[3,8,9],
    [4,9,5],[2,4,11],[6,2,10],[8,6,7],[9,8,1]];
  return {verts,faces};
}

export function subdivide(mesh){
  const {verts,faces}=mesh, cache=new Map(), nv=verts.slice(), nf=[];
  const mid=(a,b)=>{
    const k=a<b?a+'_'+b:b+'_'+a;
    if(cache.has(k))return cache.get(k);
    const m=vnorm(vscale(vadd(nv[a],nv[b]),0.5)); nv.push(m);
    cache.set(k,nv.length-1); return nv.length-1;
  };
  for(const [a,b,c] of faces){
    const ab=mid(a,b),bc=mid(b,c),ca=mid(c,a);
    nf.push([a,ab,ca],[b,bc,ab],[c,ca,bc],[ab,bc,ca]);
  }
  return {verts:nv,faces:nf};
}

export function finalize(mesh){
  const {verts,faces}=mesh;
  for(let i=0;i<faces.length;i++){
    const [a,b,c]=faces[i];
    const n=vcross(vsub(verts[b],verts[a]),vsub(verts[c],verts[a]));
    const cen=vscale(vadd(vadd(verts[a],verts[b]),verts[c]),1/3);
    if(vdot(n,cen)<0) faces[i]=[a,c,b];
  }
  const normals=faces.map(([a,b,c])=>
    vnorm(vcross(vsub(verts[b],verts[a]),vsub(verts[c],verts[a]))));
  const eset=new Set(), edges=[];
  for(const f of faces)for(let i=0;i<3;i++){
    const a=f[i],b=f[(i+1)%3],k=Math.min(a,b)+'_'+Math.max(a,b);
    if(!eset.has(k)){eset.add(k);edges.push([a,b]);}
  }
  return {verts,faces,normals,edges};
}

export function makeRockMesh(){
  const m=icoMesh();
  m.verts=m.verts.map(v=>vscale(v,rand(0.68,1.32)));
  return finalize(m);
}

export const rocks=[];

for(let i=0;i<42;i++){
  const dir=vnorm(V(rand(-1,1),rand(-0.55,0.55),rand(-1,1)));
  const d=rand(260,2200);
  rocks.push({
    pos:vscale(dir,d), r:rand(16,64), mesh:makeRockMesh(),
    q:qnorm(Q(rand(-1,1),rand(-1,1),rand(-1,1),rand(-1,1))),
    spin:vscale(vnorm(V(rand(-1,1),rand(-1,1),rand(-1,1))),rand(0.02,0.12)),
  });
}

export const planet={pos:V(6500,-1500,14000), r:4200, mesh:finalize(subdivide(subdivide(icoMesh())))};

export function boxLines(cx,cy,cz,sx,sy,sz){
  const p=[],s=[];
  for(const dx of[-1,1])for(const dy of[-1,1])for(const dz of[-1,1])
    p.push(V(cx+dx*sx/2,cy+dy*sy/2,cz+dz*sz/2));
  const E=[[0,1],[0,2],[0,4],[1,3],[1,5],[2,3],[2,6],[3,7],[4,5],[4,6],[5,7],[6,7]];
  for(const[a,b]of E)s.push([p[a],p[b]]);
  return s;
}

export const wreck={pos:V(340,50,620), segs:[], colliders:[{off:V(0,0,0),r:52},{off:V(70,8,0),r:24}]};

wreck.segs.push(...boxLines(0,0,0,96,26,26), ...boxLines(70,8,0,34,12,12), ...boxLines(-58,14,0,18,10,18));

{ // broken ring arc, 240 degrees
  const R=44, n=11; let prev=null;
  for(let i=0;i<=n;i++){
    const a=(i/n)*(Math.PI*4/3)+0.4;
    const p=V(-20, Math.sin(a)*R, Math.cos(a)*R);
    if(prev)wreck.segs.push([prev,p]); prev=p;
  }
  wreck.segs.push([V(-20,0,0),V(-20,R*Math.sin(0.4),R*Math.cos(0.4))]);
  wreck.segs.push([V(-20,0,0),V(-20,0,-R)]);
}

export const buoys=[{name:'A',pos:V(-260,20,240)},{name:'B',pos:V(420,-40,-380)},{name:'C',pos:V(-80,110,980)}];

export const stars=[];

for(let i=0;i<500;i++){
  const d=vnorm(V(rand(-1,1),rand(-1,1),rand(-1,1)));
  stars.push({d, m:rand(0.25,1), c:Math.random()<0.08?'#9fd8ff':(Math.random()<0.05?'#ffd9a0':'#cfe8ef')});
}

export const DUST_N=380, DUST_H=260;

export const dust=[];

for(let i=0;i<DUST_N;i++)dust.push(V(rand(-DUST_H,DUST_H),rand(-DUST_H,DUST_H),rand(-DUST_H,DUST_H)));

export const BOUNDARY=2400;

export function makeDartMesh(){
  const verts=[V(0,0,2.3),V(0,0,-1.5),V(-1.7,0,-0.9),V(1.7,0,-0.9),
               V(0,1.0,-1.05),V(0,-0.55,-1.05)];
  const faces=[[0,2,4],[0,4,3],[0,3,5],[0,5,2],
               [1,4,2],[1,3,4],[1,5,3],[1,2,5]];
  return finalize({verts,faces});
}

export const DART_MESH=makeDartMesh();
