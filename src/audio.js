/* All-synth WebAudio. No assets. Created on first user gesture. */

import { MAXSPD } from './config.js';
import { S, ship, strafeAuthority } from './state.js';

export let audio=null, muted=false;

export function initAudio(){
  try{
    const AC=window.AudioContext||window.webkitAudioContext;
    if(!AC)return;
    const ac=new AC();
    const master=ac.createGain(); master.gain.value=0.22; master.connect(ac.destination);
    // engine: two detuned oscillators through a lowpass
    const eg=ac.createGain(); eg.gain.value=0;
    const lp=ac.createBiquadFilter(); lp.type='lowpass'; lp.frequency.value=320;
    const o1=ac.createOscillator(); o1.type='sawtooth'; o1.frequency.value=44;
    const o2=ac.createOscillator(); o2.type='triangle'; o2.frequency.value=44.7;
    o1.connect(lp); o2.connect(lp); lp.connect(eg); eg.connect(master);
    o1.start(); o2.start();
    // boost noise
    const nb=ac.createBuffer(1,ac.sampleRate*1.5,ac.sampleRate);
    const ch=nb.getChannelData(0); for(let i=0;i<ch.length;i++)ch[i]=Math.random()*2-1;
    const ns=ac.createBufferSource(); ns.buffer=nb; ns.loop=true;
    const nf=ac.createBiquadFilter(); nf.type='bandpass'; nf.frequency.value=900; nf.Q.value=0.6;
    const ng=ac.createGain(); ng.gain.value=0;
    ns.connect(nf); nf.connect(ng); ng.connect(master); ns.start();
    const rf=ac.createBiquadFilter(); rf.type='bandpass'; rf.frequency.value=2400; rf.Q.value=1.2;
    const rg=ac.createGain(); rg.gain.value=0;
    ns.connect(rf); rf.connect(rg); rg.connect(master);
    audio={ac,master,eg,o1,o2,lp,ng,rg,noiseBuf:nb};
    blip(660,0.12,0.05); setTimeoutSafe(()=>blip(520,0.18,0.05),140);
  }catch(err){audio=null;}
}

export const timers=[];

export function setTimeoutSafe(fn,ms){timers.push({t:S.simT+ms/1000,fn});}

export function blip(freq,dur,vol,type){
  if(!audio||muted)return;
  try{
    const t=audio.ac.currentTime;
    const o=audio.ac.createOscillator(),g=audio.ac.createGain();
    o.type=type||'square'; o.frequency.value=freq;
    g.gain.setValueAtTime(vol,t); g.gain.exponentialRampToValueAtTime(0.0001,t+dur);
    o.connect(g); g.connect(audio.master); o.start(t); o.stop(t+dur+0.02);
  }catch(err){}
}

export function thud(){
  if(!audio||muted)return;
  try{
    const t=audio.ac.currentTime;
    const o=audio.ac.createOscillator(),g=audio.ac.createGain();
    o.type='sine'; o.frequency.setValueAtTime(130,t);
    o.frequency.exponentialRampToValueAtTime(38,t+0.28);
    g.gain.setValueAtTime(0.5,t); g.gain.exponentialRampToValueAtTime(0.001,t+0.32);
    o.connect(g); g.connect(audio.master); o.start(t); o.stop(t+0.35);
    const ns=audio.ac.createBufferSource(); ns.buffer=audio.noiseBuf;
    const ng=audio.ac.createGain(); ng.gain.setValueAtTime(0.25,t);
    ng.gain.exponentialRampToValueAtTime(0.001,t+0.2);
    ns.connect(ng); ng.connect(audio.master); ns.start(t); ns.stop(t+0.22);
  }catch(err){}
}

export function laserSound(kind){
  if(!audio||muted)return;
  try{
    const t=audio.ac.currentTime;
    const o=audio.ac.createOscillator(),g=audio.ac.createGain();
    if(kind==='ion'){
      o.type='sine'; o.frequency.setValueAtTime(280,t);
      o.frequency.exponentialRampToValueAtTime(920,t+0.11);
      g.gain.setValueAtTime(0.10,t); g.gain.exponentialRampToValueAtTime(0.001,t+0.13);
      o.connect(g); g.connect(audio.master); o.start(t); o.stop(t+0.15);
    }else{
      o.type='square'; o.frequency.setValueAtTime(kind==='enemy'?520:880,t);
      o.frequency.exponentialRampToValueAtTime(kind==='enemy'?150:220,t+0.08);
      g.gain.setValueAtTime(kind==='enemy'?0.05:0.075,t);
      g.gain.exponentialRampToValueAtTime(0.001,t+0.09);
      o.connect(g); g.connect(audio.master); o.start(t); o.stop(t+0.1);
    }
  }catch(err){}
}

export function hitSound(kind){
  if(!audio||muted)return;
  blip(kind==='ion'?1400:900,0.035,0.045,kind==='ion'?'sine':'square');
}

export function boomSound(){
  if(!audio||muted)return;
  try{
    const t=audio.ac.currentTime;
    const ns=audio.ac.createBufferSource(); ns.buffer=audio.noiseBuf;
    const f=audio.ac.createBiquadFilter(); f.type='lowpass';
    f.frequency.setValueAtTime(1800,t); f.frequency.exponentialRampToValueAtTime(180,t+0.7);
    const g=audio.ac.createGain(); g.gain.setValueAtTime(0.42,t);
    g.gain.exponentialRampToValueAtTime(0.001,t+0.8);
    ns.connect(f); f.connect(g); g.connect(audio.master); ns.start(t); ns.stop(t+0.82);
    const o=audio.ac.createOscillator(),og=audio.ac.createGain();
    o.type='sine'; o.frequency.setValueAtTime(160,t);
    o.frequency.exponentialRampToValueAtTime(30,t+0.5);
    og.gain.setValueAtTime(0.35,t); og.gain.exponentialRampToValueAtTime(0.001,t+0.55);
    o.connect(og); og.connect(audio.master); o.start(t); o.stop(t+0.6);
  }catch(err){}
}

export function toggleMute(){
  muted=!muted;
  if(audio)audio.master.gain.value=muted?0:0.22;
  const b=document.getElementById('b_mute'); if(b)b.textContent=muted?'UNMUTE':'MUTE';
}

export function audioFrame(){
  if(!audio||muted)return;
  try{
    const thr=ship.speed/MAXSPD;
    // scavenger misfire: gain wobble at high throttle
    const misfire=thr>0.75?(0.85+0.15*Math.sin(S.simT*37)*Math.sin(S.simT*13)):1;
    audio.eg.gain.value=(0.05+thr*0.16+(ship.boosting?0.1:0))*misfire;
    const f=40+thr*85+(ship.boosting?30:0);
    audio.o1.frequency.value=f; audio.o2.frequency.value=f*1.013;
    audio.lp.frequency.value=260+thr*700;
    audio.ng.gain.value=ship.boosting?0.16:0;
    if(audio.rg)audio.rg.gain.value=Math.abs(ship.strafe)*strafeAuthority(ship.speed)*0.05;
  }catch(err){}
}

document.addEventListener('visibilitychange',()=>{
  if(!audio)return;
  try{ if(document.hidden)audio.ac.suspend(); else audio.ac.resume(); }catch(err){}
});
