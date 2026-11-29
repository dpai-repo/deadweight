/* Ship AI voice — dry, salvaged, wrong priorities. */

import { S } from './state.js';
import { blip } from './audio.js';

export const barkState={text:'',t:0,cool:{},idleAt:26};

export function bark(text,coolKey,cool){
  if(coolKey){
    if(barkState.cool[coolKey]&&S.simT<barkState.cool[coolKey])return;
    barkState.cool[coolKey]=S.simT+(cool||6);
  }
  barkState.text=text; barkState.t=0; blip(880,0.04,0.03);
}
