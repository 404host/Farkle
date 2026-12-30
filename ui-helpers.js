// Presentation helpers, kept free of DOM and Firebase dependencies.
import {currentPlayer,list} from './game.js';
export function countdownSeconds(deadline,now,maxSeconds){
  return Math.max(0,Math.min(maxSeconds,Math.ceil((deadline-now)/1000)));
}
export function showFirstRollWarning(deadline,now,warningMs){
  return Number.isFinite(deadline)&&deadline-now<=warningMs;
}
export function clampPanelPosition(x,y,width,height,viewportWidth,viewportHeight,margin=8){
  // Keep the entire panel reachable on a resized viewport, including its handle.
  const maxX=Math.max(0,viewportWidth-width),maxY=Math.max(0,viewportHeight-height);
  const minX=Math.min(margin,maxX/2),minY=Math.min(margin,maxY/2);
  return {x:Math.min(maxX-minX,Math.max(minX,x)),y:Math.min(maxY-minY,Math.max(minY,y))};
}
export function turnCueKey(state,viewer){
  if(state?.phase!=='playing'||state.current!==viewer||state.turn?.stage==='farkled')return null;
  const player=currentPlayer(state);
  if(!player||player.away||player.removed||state.banned?.[viewer])return null;
  return String(state.gameStartRev??0)+':'+state.turnNo+':'+viewer;
}
// Visual animations may be held in a background tab. Never use stale
// presentation state to authorize a sound for a player who is away.
export function soundCueKey(actual,displayed,viewer,background){
  const key=turnCueKey(actual,viewer);
  return key&&(background||key===turnCueKey(displayed,viewer))?key:null;
}
// Never retry a delayed turn-start notification after the player rolled
// or after their first-roll deadline, even if a background tab wakes late.
export function unstartedCue(state,now=Date.now()){
  const t=state?.turn;
  return Boolean(state?.phase==='playing'&&t?.stage==='ready'&&!t.played&&!t.hot&&!t.points&&
    !list(t.saved).length&&!list(t.dice).length&&
    (!Number.isFinite(t.firstRollDeadline)||now<t.firstRollDeadline));
}
export function contrastCueColour(hex){
  const rgb=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
  const inverted=rgb.map(v=>255-v);
  // An inversion of middle gray is barely visible; choose a light/dark
  // contrast in that case, using luminance rather than hue alone.
  const diff=Math.hypot(...rgb.map((v,i)=>v-inverted[i]));
  if(diff<105)return (.2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2])>128?'#161616':'#eeeeee';
  return '#'+inverted.map(v=>v.toString(16).padStart(2,'0')).join('');
}
