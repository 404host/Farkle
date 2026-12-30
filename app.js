import { DEFAULT_SETTINGS,normalizeSettings,list,scoreDice,highlightIndices,selectionScore,bankMinimum,currentPlayer,describeTransition,canSelectDice,ROLL_ANIMATION_MS,FARKLE_DELAY_MS,awayDeadline,firstRollDeadline,FIRST_ROLL_DELAY_MS,FIRST_ROLL_WARNING_MS,lostTurns,visibleTurnPoints,farkleRisk,isSpectator,canJoinGame,roomLeaderboard } from './game.js';
import { OnlineRoom,LocalRoom,configured,roomCode,cleanCode,cleanName } from './multiplayer.js';
import { countdownSeconds,showFirstRollWarning,clampPanelPosition,turnCueKey,unstartedCue,contrastCueColour } from './ui-helpers.js';
import { TurnSound,TurnCuePlayer } from './turn-sound.js';
const $=id=>document.getElementById(id);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=v=>Number(v||0).toLocaleString('en-US');
const storage={
  read(key,fallback){try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}},
  set(key,val){try{localStorage.setItem(key,JSON.stringify(val));}catch{}}
};
const defaults={background:'#142e2a',window:'#1a2826',dice:'#f7eedc',highlight:'#adf07e',avatar:'#3c5649',accent:'#b1ed89'};
const colourPattern=/^#[0-9a-f]{6}$/i;
let preferences={...defaults,...storage.read('farkle.appearance',{})};
for(const k of Object.keys(defaults))if(!colourPattern.test(preferences[k]))preferences[k]=defaults[k];
let alerts={sound:true,visual:true,...storage.read('farkle.turnAlerts',{})};
alerts={sound:alerts.sound!==false,visual:alerts.visual!==false};
const turnSound=new TurnSound(
  ()=>{const AudioContext=window.AudioContext||window.webkitAudioContext;return AudioContext?new AudioContext():null;},
  ()=>new Audio(new URL('./turn-chime.wav',import.meta.url).href)
);
const TURN_PULSE_MS=1000;
let lastTurnCue=null,pulseStarted=null,pulseTimer=null;
const cuePlayer=new TurnCuePlayer(turnSound,{isCurrent:key=>{const cue=currentSoundCue();return cue.key===key&&cue.allowed&&cue.unstarted;}});
let session=null,view=null,selected=[],lastRev=-1,lastReceipt='',busy=false,toastTimer,entering=false;
let rollAnimation=null,rollTimer,rollInterval,noticeTimer,avatarTimer,farkleHold=null,farkleHoldTimer;
let chatOpen=false,chatSending=false,chatUnread=0,chatKnown=null,chatSignature='';
let chatPosition=storage.read('farkle.chat.position',null),chatDrag=null;
if(!Number.isFinite(chatPosition?.x)||!Number.isFinite(chatPosition?.y))chatPosition=null;
const pips={1:[4],2:[0,8],3:[0,4,8],4:[0,2,6,8],5:[0,2,4,6,8],6:[0,2,3,5,6,8]};
function light(hex){
  const rgb=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255);
  const c=rgb.map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
  return .2126*c[0]+.7152*c[1]+.0722*c[2]>.20;
}
function mixHex(base,other,ratio){
  return '#'+[1,3,5].map(i=>Math.round(parseInt(base.slice(i,i+2),16)*(1-ratio)+parseInt(other.slice(i,i+2),16)*ratio).toString(16).padStart(2,'0')).join('');
}
function applyColours(){
  const root=document.documentElement;
  root.style.setProperty('--bg',preferences.background);root.style.setProperty('--dice',preferences.dice);
  root.style.setProperty('--pip',light(preferences.dice)?'#17201c':'#ffffff');
  root.style.setProperty('--highlight',preferences.highlight);
  root.style.setProperty('--accent',preferences.accent);
  root.style.setProperty('--ink',light(preferences.accent)?'#17211b':'#ffffff');
  const win=preferences.window,isLight=light(win),ink=isLight?'#16211b':'#f2f5ee';
  root.style.setProperty('--panel',win);
  root.style.setProperty('--text',ink);
  root.style.setProperty('--muted',isLight?'#34483c':'#b8c5bd');
  root.style.setProperty('--line',mixHex(win,isLight?'#000000':'#ffffff',.24));
  root.style.setProperty('--panel-inset',mixHex(win,'#000000',.10));
  root.style.setProperty('--panel2',mixHex(win,isLight?'#000000':'#ffffff',.10));
  root.style.setProperty('--panel-hover',mixHex(win,isLight?'#000000':'#ffffff',.17));
  root.style.setProperty('--panel-accent',preferences.accent);
  root.style.setProperty('--active-panel',mixHex(win,preferences.accent,.20));
  root.style.setProperty('--bad-text',isLight?'#9b2518':'#f3ba9a');
  root.style.setProperty('--page-accent',preferences.accent);
  root.style.setProperty('--page-text',light(preferences.background)?'#14261c':'#f4f6ed');
  root.style.setProperty('--page-muted',light(preferences.background)?'#314b3b':'#b8d5be');
  const surface=mixHex(preferences.window,'#101918',.22);
  root.style.setProperty('--surface',surface);
  root.style.setProperty('--surface-text',light(surface)?'#14261c':'#ebf2ed');
  const cue=contrastCueColour(surface);
  root.style.setProperty('--turn-cue',cue);
  root.style.setProperty('--turn-cue-text',light(cue)?'#14261c':'#ebf2ed');
  for(const k of Object.keys(defaults)){ $(k+'-colour').value=preferences[k];$(k+'-value').textContent=preferences[k].toUpperCase();}
  $('colour-preview').innerHTML=avatarMarkup('You',preferences.avatar)+die(1,{valid:true})+die(5,{valid:true})+die(3);
  storage.set('farkle.appearance',preferences);
}
function avatarMarkup(name,colour){
  const hex=colourPattern.test(colour||'')?colour:'#3c5649';
  return '<div class="avatar" style="--avatar-colour:'+hex+';--avatar-ink:'+(light(hex)?'#17211b':'#ffffff')+'" aria-label="Profile picture">'+esc(String(name||'?').slice(0,1).toUpperCase())+'</div>';
}
function syncAvatar(){
  if(!session)return;
  render();
  clearTimeout(avatarTimer);
  const target=session;
  avatarTimer=setTimeout(()=>{if(session===target)target.setAvatar(preferences.avatar).catch(e=>toast(e.message||'Avatar colour could not be saved online.'));},250);
}
function pipMarkup(value){
  return (pips[value]||[]).map(i=>'<span class="pip" style="grid-area:'+(Math.floor(i/3)+1)+'/'+(i%3+1)+'"></span>').join('');
}
function die(value,opts={}){
  const {index,valid=false,chosen=false,interactive=false,placeholder=false,disabled=false,rolling=false}=opts;
  const tag=interactive?'button':'div';
  const cls=['die',valid?'valid':'',chosen?'selected':'',placeholder?'placeholder':'',rolling?'rolling-die':''].filter(Boolean).join(' ');
  const info=placeholder?'Unrolled die':value+' pip'+(value===1?'':'s')+(valid?', part of a scoring combination':'');
  const pipHtml=pipMarkup(value);
  return '<'+tag+' class="'+cls+'" '+(interactive?'type="button" data-die="'+index+'" aria-pressed="'+chosen+'" '+(disabled?'disabled ':''):'role="img" ') +(rolling?'aria-hidden="true" ':'')+'aria-label="'+info+'">'+pipHtml+'</'+tag+'>';
}
function toast(message){
  $('message').textContent=String(message);$('message').hidden=false;clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>{$('message').hidden=true;},6000);
}
function clearNotices(){
  clearTimeout(noticeTimer);
  $('game-notices').hidden=true;
  $('game-notices').replaceChildren();
}
function showNotices(notices){
  if(!notices.length)return;
  clearTimeout(noticeTimer);
  const el=$('game-notices');
  const icons={farkle:'!',hot:'🔥',turn:'→'};
  el.innerHTML=notices.map(n=>'<div class="game-notice '+n.kind+'"><div class="game-notice-icon" aria-hidden="true">'+icons[n.kind]+'</div><div><strong>'+esc(n.title)+'</strong><p>'+esc(n.body)+'</p></div></div>').join('');
  el.hidden=false;
  noticeTimer=setTimeout(clearNotices,5200);
}
function stopRoll(){
  clearTimeout(rollTimer);clearInterval(rollInterval);
  rollAnimation=null;
}
function clearFarkleHold(){
  clearTimeout(farkleHoldTimer);farkleHold=null;
}
function randomFaces(count){
  // Decorative preview only. Actual results always come from the game state.
  return Array.from({length:count},()=>1+Math.floor(Math.random()*6));
}
function beginRoll(event,notices){
  stopRoll();clearFarkleHold();clearNotices();
  // Every viewer gets the full reveal + notice time, including a slow guest
  // receiving the resolved state shortly after the original roll.
  if(event.farkle&&view.state.turn?.stage==='farkled'){
    const hold={state:view.state,notices:[]};
    farkleHold=hold;
    farkleHoldTimer=setTimeout(()=>{
      if(farkleHold!==hold)return;
      clearFarkleHold();render();showNotices(hold.notices);
    },FARKLE_DELAY_MS);
  }
  if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){
    showNotices(notices);return;
  }
  const animation={...event,faces:randomFaces(event.dice.length),notices};
  rollAnimation=animation;
  rollInterval=setInterval(()=>{
    if(rollAnimation!==animation)return;
    animation.faces=randomFaces(animation.dice.length);
    document.querySelectorAll('.rolling-dice .rolling-die').forEach((el,i)=>{
      el.innerHTML=pipMarkup(animation.faces[i]); 
    });
  },95);
  rollTimer=setTimeout(()=>{
    if(rollAnimation!==animation)return;
    stopRoll();render();showNotices(animation.notices);
  },ROLL_ANIMATION_MS);
}
function rollMarkup(){
  return rollAnimation.faces.map(n=>die(n,{rolling:true})).join('');
}
function openDialog(id){const el=$(id);if(!el.open)el.showModal();}
function closeDialogs(){document.querySelectorAll('dialog[open]').forEach(d=>d.close());}
function renderLeaderboard(){
  const allowed=Boolean(view?.online&&view.state.phase!=='closed');
  $('leaderboard-button').hidden=!allowed;
  if(!allowed)return;
  const entries=roomLeaderboard(farkleHold?.state||view.state,view.members);
  $('leaderboard-content').innerHTML=entries.length?
    '<table class="score-table leaderboard-table"><thead><tr><th scope="col">Rank</th><th scope="col">Name</th><th scope="col">Wins</th></tr></thead><tbody>'+
    entries.map((p,i)=>{
      const rank=entries.findIndex(e=>e.wins===p.wins)+1;
      return '<tr class="'+(p.wins>0&&rank===1?'leader':'')+'"><td>'+rank+'</td><td>'+esc(p.name)+'</td><td>'+fmt(p.wins)+'</td></tr>';
    }).join('')+'</tbody></table>':'<p class="muted">No completed matches yet.</p>';
}
$('leaderboard-button').addEventListener('click',()=>{renderLeaderboard();openDialog('leaderboard-dialog');});
function clearTurnPulse(){
  clearTimeout(pulseTimer);pulseTimer=null;pulseStarted=null;
  document.querySelector('.table-field.turn-pulse')?.classList.remove('turn-pulse');
}
function resetVisualCue(){lastTurnCue=null;clearTurnPulse();}
function resetTurnCue(){resetVisualCue();cuePlayer.reset();}
function currentSoundCue(){
  const state=view?.state,key=turnCueKey(state,view?.uid);
  return {key,allowed:Boolean(key&&alerts.sound&&view?.connected&&hostActive()&&!$('room').hidden),
    unstarted:unstartedCue(state,Date.now())};
}
function syncTurnSound(force=false){
  const cue=currentSoundCue();
  cuePlayer.sync(cue.key,cue.allowed,cue.unstarted,force===true);
}
// The authoritative game already waits for the Farkle reveal before passing
// the turn. Do not depend on potentially throttled local animation timers.
document.addEventListener('visibilitychange',()=>syncTurnSound(!document.hidden));
window.addEventListener('focus',()=>syncTurnSound(true));
window.addEventListener('pageshow',()=>syncTurnSound(true));
function syncTurnCue(s){
  // Use the actually revealed game state: never alert the next player
  // while a previous player's Farkle animation is still being held.
  const key=turnCueKey(s,view.uid);
  if(!key){resetVisualCue();return;}
  if(!view.connected||!hostActive()||$('room').hidden)return;
  if(key!==lastTurnCue){
    lastTurnCue=key;clearTurnPulse();
    if(alerts.visual){pulseStarted=performance.now();pulseTimer=setTimeout(clearTurnPulse,TURN_PULSE_MS);}
  }
  // render() replaces the dice-area node. Resume the same one-shot pulse,
  // not a new flash, even if a chat message or receipt causes a redraw.
  if(pulseStarted!==null&&alerts.visual){
    const elapsed=performance.now()-pulseStarted,table=document.querySelector('.table-field');
    if(table&&elapsed<TURN_PULSE_MS){
      table.style.animationDelay='-'+elapsed+'ms';
      table.classList.add('turn-pulse');
    }
  }
}
function syncAlertPreferences(){
  $('turn-sound-toggle').checked=alerts.sound;
  $('turn-visual-toggle').checked=alerts.visual;
  $('test-turn-sound').disabled=!alerts.sound;
  storage.set('farkle.turnAlerts',alerts);
}
function unlockTurnSound(event){
  if(!alerts.sound||['test-turn-sound','turn-sound-toggle'].includes(event.target?.id))return;
  turnSound.unlock();syncTurnSound(true);
}
document.addEventListener('click',unlockTurnSound,true);
document.addEventListener('keydown',unlockTurnSound,true);
$('turn-sound-toggle').addEventListener('change',e=>{
  alerts.sound=e.target.checked;syncAlertPreferences();
  $('turn-sound-status').textContent='';
  if(alerts.sound)turnSound.unlock();
  else cuePlayer.cancel();
  syncTurnSound(true);
});
$('test-turn-sound').addEventListener('click',async ()=>{
  if(!alerts.sound)return;
  const button=$('test-turn-sound'),status=$('turn-sound-status');
  button.disabled=true;status.textContent='Testing…';
  const ok=await cuePlayer.preview();
  button.disabled=!alerts.sound;
  status.textContent=!alerts.sound?'':ok?'Chime started. If you did not hear it, check Chrome or device sound settings.':
    'Sound could not start. Check Chrome sound settings and try again.';
  syncTurnSound();
});
$('turn-visual-toggle').addEventListener('change',e=>{alerts.visual=e.target.checked;syncAlertPreferences();if(!alerts.visual)clearTurnPulse();});
syncAlertPreferences();
document.querySelectorAll('[data-close]').forEach(b=>b.addEventListener('click',()=>$(b.dataset.close).close()));
document.querySelectorAll('dialog').forEach(d=>d.addEventListener('click',e=>{if(e.target===d)d.close();}));
for(const k of Object.keys(defaults))$(k+'-colour').addEventListener('input',e=>{preferences[k]=e.target.value;applyColours();if(k==='avatar')syncAvatar();});
$('reset-colours').addEventListener('click',()=>{preferences={...defaults};applyColours();syncAvatar();});
$('appearance-button').addEventListener('click',()=>openDialog('appearance-dialog'));
$('rules-button').addEventListener('click',()=>{renderRules();openDialog('rules-dialog');});
function scoreTable(raw){
  const s=normalizeSettings(raw);
  const rows=[['Single 1',100],['Single 5',50],...Array.from({length:6},(_,i)=>['Three '+(i+1)+'s',i===0?s.tripleOne:(i+1)*100]),['Four of a kind',1000],['Five of a kind',2000],['Six of a kind',3000],['Straight (1–6)',1500],['Three distinct pairs',1500],['Four of a kind + pair',1500],['Two triplets',2500]];
  if(s.pairs)s.pairValues.forEach((value,i)=>{if(value)rows.push(['Pair of '+(i+1)+'s',value]);});
  return '<table class="score-table" aria-label="Scoring table"><tbody>'+rows.map(([name,value])=>'<tr><td>'+name+'</td><td>'+fmt(value)+'</td></tr>').join('')+'</tbody></table>';
}
function renderRules(){$('rules-table').innerHTML=scoreTable(view?.state?.settings||DEFAULT_SETTINGS);}
function resetChat(open=false){
  chatOpen=open;chatSending=false;chatUnread=0;chatKnown=null;chatSignature='';chatDrag=null;
  $('chat-drag-handle').classList.remove('dragging');
  $('chat-panel').hidden=true;$('chat-input').value='';$('chat-log').replaceChildren();$('chat-error').textContent='';
  $('chat-toggle').setAttribute('aria-expanded','false');
}
function placeChat(x,y){
  const panel=$('chat-panel');
  if(panel.hidden||!panel.getClientRects().length)return;
  const rect=panel.getBoundingClientRect();
  chatPosition=clampPanelPosition(x,y,rect.width,rect.height,window.innerWidth,window.innerHeight);
  panel.style.left=chatPosition.x+'px';panel.style.top=chatPosition.y+'px';
  panel.style.right='auto';panel.style.bottom='auto';
}
const chatHandle=$('chat-drag-handle');
chatHandle.addEventListener('pointerdown',e=>{
  if(e.button!==0||e.target.closest('button'))return;
  const rect=$('chat-panel').getBoundingClientRect();
  chatDrag={id:e.pointerId,x:e.clientX-rect.left,y:e.clientY-rect.top};
  chatHandle.setPointerCapture(e.pointerId);
  chatHandle.classList.add('dragging');e.preventDefault();
});
chatHandle.addEventListener('pointermove',e=>{
  if(chatDrag?.id===e.pointerId)placeChat(e.clientX-chatDrag.x,e.clientY-chatDrag.y);
});
function finishChatDrag(e){
  if(chatDrag?.id!==e.pointerId)return;
  chatDrag=null;chatHandle.classList.remove('dragging');
  if(chatHandle.hasPointerCapture(e.pointerId))chatHandle.releasePointerCapture(e.pointerId);
  if(chatPosition)storage.set('farkle.chat.position',chatPosition);
}
chatHandle.addEventListener('pointerup',finishChatDrag);
chatHandle.addEventListener('pointercancel',finishChatDrag);
chatHandle.addEventListener('lostpointercapture',finishChatDrag);
chatHandle.addEventListener('keydown',e=>{
  if(e.target!==chatHandle)return;
  const directions={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
  const delta=directions[e.key];if(!delta)return;
  e.preventDefault();
  const rect=$('chat-panel').getBoundingClientRect(),step=e.shiftKey?40:12;
  placeChat(rect.left+delta[0]*step,rect.top+delta[1]*step);
  if(chatPosition)storage.set('farkle.chat.position',chatPosition);
});
window.addEventListener('resize',()=>{if(chatPosition)placeChat(chatPosition.x,chatPosition.y);});
function setChatOpen(open){
  chatOpen=open;
  $('chat-panel').hidden=!open;
  $('chat-toggle').setAttribute('aria-expanded',String(open));
  if(open){chatUnread=0;$('chat-log').scrollTop=$('chat-log').scrollHeight;$('chat-input').focus();}
  else $('chat-toggle').focus();
  renderChat();
}
function renderChat(){
  const allowed=Boolean(view?.online&&view.state.phase!=='closed');
  $('chat-toggle').hidden=!allowed;
  $('chat-panel').hidden=!allowed||!chatOpen;
  $('chat-toggle').setAttribute('aria-expanded',String(allowed&&chatOpen));
  if(!allowed)return;
  if(chatOpen&&chatPosition&&!chatDrag)placeChat(chatPosition.x,chatPosition.y);
  const messages=view.chat||[],ids=new Set(messages.map(m=>m.id));
  if(chatKnown&&!chatOpen)chatUnread+=messages.filter(m=>!chatKnown.has(m.id)&&m.uid!==view.uid).length;
  chatKnown=ids;
  $('chat-toggle').textContent='Chat'+(chatUnread?' ('+Math.min(chatUnread,99)+(chatUnread>99?'+':'')+')':'');
  const signature=JSON.stringify(messages);
  if(signature!==chatSignature){
    const log=$('chat-log'),atBottom=log.scrollHeight-log.scrollTop-log.clientHeight<48;
    log.innerHTML=messages.length?messages.map(m=>{
      const time=Number.isFinite(m.createdAt)?new Date(m.createdAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}):'';
      return '<div class="chat-message '+(m.uid===view.uid?'mine':'')+'"><div class="chat-meta"><strong>'+esc(m.name)+(m.uid===view.uid?' (you)':'')+'</strong><time>'+esc(time)+'</time></div><p>'+esc(m.text)+'</p></div>';
    }).join(''):'<p class="muted chat-empty">No messages yet. Say hello!</p>';
    if(atBottom||!chatSignature||chatOpen&&messages.at(-1)?.uid===view.uid)log.scrollTop=log.scrollHeight;
    chatSignature=signature;
  }
  $('chat-send').disabled=chatSending||!view.connected||!$('chat-input').value.trim();
  $('chat-input').placeholder=view.connected?'Type a message…':'Reconnecting…';
}
$('chat-toggle').addEventListener('click',()=>setChatOpen(!chatOpen));
$('chat-close').addEventListener('click',()=>setChatOpen(false));
$('chat-input').addEventListener('input',renderChat);
$('chat-form').addEventListener('submit',async e=>{
  e.preventDefault();
  const room=session,input=$('chat-input'),message=input.value.trim();
  if(!room||!view?.online||chatSending||!message||!view.connected)return;
  chatSending=true;$('chat-error').textContent='';renderChat();
  try{
    await room.sendChat(message);
    if(session===room&&input.value.trim()===message)input.value='';
  }catch(err){if(session===room)$('chat-error').textContent=err.message||'Message could not be sent.';}
  finally{if(session===room){chatSending=false;renderChat();if(chatOpen)input.focus();}}
});
$('hero-dice').innerHTML=die(4)+die(5,{valid:true})+die(1);
applyColours();renderRules();
$('setup-note').hidden=configured();
const savedProfile=storage.read('farkle.profile',{});
$('player-name').value=typeof savedProfile.name==='string'?savedProfile.name:'';
const queryCode=cleanCode(new URLSearchParams(location.search).get('room'));
$('room-code').value=queryCode||savedProfile.code||'';
function updateView(newView){
  const previous=view;
  view=newView;
  syncTurnSound();
  const playRev=view.state.gameplayRev??view.state.rev;
  if(lastRev!==playRev){selected=[];lastRev=playRev;}
  const receipt=view.state.receipts?.[view.uid];
  if(receipt&&receipt.id!==lastReceipt){lastReceipt=receipt.id;if(!receipt.ok)toast(receipt.message);}
  if(view.state.banned?.[view.uid]){toast('You were kicked from the room. You can rejoin after 10 seconds.');exitRoom(false);return;}
  if(previous?.state.phase==='lobby'&&view.state.phase!=='lobby'&&$('settings-dialog').open)$('settings-dialog').close();
  const events=describeTransition(previous?.state,view.state,view.uid);
  if(events.roll)beginRoll(events.roll,events.notices);
  else if(previous&&(previous.state.gameplayRev??previous.state.rev)!==playRev){
    if(farkleHold&&previous.state.turn?.stage==='farkled'&&view.state.turn?.stage!=='farkled'){
      farkleHold.notices=events.notices;
      render();return;
    }
    // If an older client acts before the reveal ends, never display a stale animation.
    if(rollAnimation)stopRoll();
    if(view.state.phase==='lobby'||view.state.phase==='closed')clearNotices();
    else if(events.notices.length)showNotices(events.notices);
    else if(view.state.phase==='finished')clearNotices();
  }
  render();
}
async function enter(create,local=false){
  if(entering||session)return;
  const name=cleanName($('player-name').value);
  if(!name){$('player-name').reportValidity();$('player-name').focus();return;}
  let code=cleanCode($('room-code').value);
  if(!local&&create&&!code)code=roomCode();
  if(!local&&!create&&!code){toast('Enter the room code.');$('room-code').focus();return;}
  entering=true;
  $('join-button').disabled=$('create-button').disabled=$('practice-button').disabled=true;
  try{
    lastRev=-1;lastReceipt='';view=null;selected=[];stopRoll();clearFarkleHold();clearNotices();resetTurnCue();resetChat(!local);
    session=local?new LocalRoom(name,updateView,toast,preferences.avatar):await OnlineRoom.enter({name,code,create,listener:updateView,error:toast,avatarColour:preferences.avatar});
    storage.set('farkle.profile',{name,code:local?'':code});
    if(!local){const url=new URL(location.href);url.searchParams.set('room',code);history.replaceState(null,'',url);}
    $('home').hidden=true;$('room').hidden=false;
    render();
  }catch(err){
    toast(err.message||String(err));view=null;session=null;
    if(!configured())$('setup-note').hidden=false;
  }finally{entering=false;$('join-button').disabled=$('create-button').disabled=$('practice-button').disabled=false;}
}
$('join-form').addEventListener('submit',e=>{e.preventDefault();enter(false);});
$('create-button').addEventListener('click',()=>enter(true));
$('practice-button').addEventListener('click',()=>enter(true,true));
async function exitRoom(ask=true){
  if(!session)return;
  if(ask&&view?.online){
    const text=view.host===view.uid?'Leave the room? The game pauses until you rejoin as host on this browser.':'Leave the room? You can rejoin with the same room code and browser.';
    if(!confirm(text))return;
  }
  const old=session;session=null;view=null;selected=[];busy=false;entering=true;
  $('join-button').disabled=$('create-button').disabled=$('practice-button').disabled=true;
  stopRoll();clearFarkleHold();clearNotices();resetTurnCue();resetChat();clearTimeout(avatarTimer);closeDialogs();$('room').hidden=true;$('home').hidden=false;
  try{await old.leave();}catch(e){console.warn(e);}
  finally{entering=false;$('join-button').disabled=$('create-button').disabled=$('practice-button').disabled=false;}
}
$('leave-button').addEventListener('click',()=>exitRoom());
async function copyInvite(){
  if(!view?.online)return;
  const url=new URL(location.href);url.search='';url.searchParams.set('room',view.code);
  try{await navigator.clipboard.writeText(url.href);toast('Invite link copied.');}
  catch{prompt('Copy this invitation link:',url.href);}
}
$('invite-button').addEventListener('click',copyInvite);
function hostActive(){return !view?.online||view.members.some(m=>m.uid===view.host&&m.online);}
function canSend(type){
  const ready=view?.connected&&hostActive()&&!view.pending&&!busy&&view.state.phase!=='closed';
  if(!ready)return false;
  if(type==='joinGame')return view.online&&canJoinGame(view.state,view.uid);
  return !rollAnimation&&!farkleHold&&view.state.turn?.stage!=='farkled'&&(view.uid===view.host||!isSpectator(view.state,view.uid));
}
async function send(action){
  if(!session||!canSend(action.type)){toast('Wait for the connection or the previous action.');return;}
  busy=true;render();
  try{await session.send(action);}catch(e){toast(e.message||String(e));}
  finally{busy=false;render();}
}
function openSettings(){
  const s=normalizeSettings(view.state.settings),f=$('settings-form');
  for(const k of ['target','entry','minimum','tripleOne','farklePenalty','ending'])f.elements[k].value=s[k];
  for(const k of ['pairs','steal','cumulative'])f.elements[k].checked=s[k];
  $('pairs-grid').innerHTML=s.pairValues.map((v,i)=>'<div><label for="pair-'+i+'">Pair of '+(i+1)+'s</label><input id="pair-'+i+'" name="pair'+i+'" type="number" min="0" max="100000" step="1" value="'+v+'" required></div>').join('');
  togglePairs();openDialog('settings-dialog');
}
function togglePairs(){
  const on=$('pairs-toggle').checked;
  $('pairs-grid').querySelectorAll('input').forEach(i=>i.disabled=!on);
  $('pairs-grid').style.opacity=on?'1':'.45';
}
$('pairs-toggle').addEventListener('change',togglePairs);
$('settings-form').addEventListener('submit',e=>{
  e.preventDefault();if(!view||view.uid!==view.host||view.state.phase!=='lobby')return;
  const f=e.currentTarget,settings={};
  for(const k of ['target','entry','minimum','tripleOne','farklePenalty'])settings[k]=Number(f.elements[k].value);
  settings.ending=f.elements.ending.value;
  for(const k of ['pairs','steal','cumulative'])settings[k]=f.elements[k].checked;
  settings.pairValues=Array.from({length:6},(_,i)=>Number(f.elements['pair'+i].value));
  $('settings-dialog').close();send({type:'settings',settings});
});
function actionButton(label,action,style='secondary',disabled=false,extra=''){
  return '<button class="'+style+'" data-action="'+action+'" '+(disabled?'disabled ':'')+extra+'>'+label+'</button>';
}
function renderPlayers(s){
  const lobby=s.phase==='lobby';
  const playerList=lobby?view.members.map(p=>({...p,score:0})):list(s.players).filter(p=>!p.removed&&!s.banned?.[p.uid]);
  return '<div class="players">'+playerList.map(p=>{
    const member=view.members.find(x=>x.uid===p.uid);
    const online=!view.online||member?.online;
    const active=s.phase==='playing'&&p.uid===s.current;
    const me=p.uid===view.uid,host=p.uid===view.host;
    const status=[me?'You':'',host?'Host':'',p.removed?'Removed':p.away?'Temporary away':online?'Connected':'Offline',!lobby&&s.settings.farklePenalty&&p.farkleStreak?'Farkles '+p.farkleStreak+'/3':''].filter(Boolean).join(' · ');
    const canRemove=view.uid===view.host&&p.uid!==view.host&&!p.removed&&s.phase!=='closed';
    const owed=lostTurns(p),allowAway=view.online&&s.phase==='playing'&&me&&!p.removed;
    const awayInfo=!lobby&&!p.removed&&owed?'<span class="missed-turns">'+fmt(owed)+' '+(p.away?'missed':'catch-up')+' turn'+(owed===1?'':'s')+(p.away?' saved':' queued')+'</span>':'';
    const awayButton=allowAway?'<div class="away-controls">'+actionButton(p.away?(owed?'Take lost turns ('+fmt(owed)+')':'I’m back'):'Temporary away',p.away?'back':'away','quiet away-button',!canSend(),'title="'+(p.away?'Return to play and take earned catch-up turns':'Your unstarted turns are skipped after 8 seconds and saved for later')+'"')+'</div>':'';
    return '<div class="player '+(active?'active ':'')+(p.removed?'removed ':'')+(p.away?'is-away':'')+'">'+
      avatarMarkup(p.name,me?preferences.avatar:member?.avatarColour||p.avatarColour)+'<div class="player-info"><div class="player-name" title="'+esc(p.name)+'">'+esc(p.name)+'</div><span class="player-meta">'+esc(status)+'</span>'+
      (!lobby?'<div class="progress"><i style="width:'+Math.max(0,Math.min(100,(p.score/s.settings.target)*100))+'%"></i></div>':'')+awayInfo+awayButton+'</div>'+
      (lobby?'': '<span class="player-score">'+fmt(p.score)+'</span>')+
      (canRemove?'<button type="button" class="quiet remove-player" data-remove="'+esc(p.uid)+'" '+(!canSend()?'disabled':'')+' title="Kick player">Kick</button>':'')+'</div>';
  }).join('')+'</div>';
}
function renderSpectators(s){
  if(!view.online||!['playing','finished'].includes(s.phase))return '';
  const spectators=view.members.filter(m=>isSpectator(s,m.uid));
  if(!spectators.length)return '';
  return '<section class="panel spectator-panel"><div class="section-head"><h3>'+(s.phase==='finished'?'New players for next game':'Spectators')+'</h3><span class="stat-label">'+spectators.length+'</span></div><div class="players">'+spectators.map(p=>{
    const me=p.uid===view.uid;
    const join=me&&canJoinGame(s,p.uid)?'<div class="away-controls">'+actionButton('Join game','joinGame','quiet away-button',!canSend('joinGame'),'title="Start with zero points and no previous-turn credits"')+'</div>':'';
    return '<div class="player spectator-player">'+avatarMarkup(p.name,me?preferences.avatar:p.avatarColour)+
      '<div class="player-info"><div class="player-name" title="'+esc(p.name)+'">'+esc(p.name)+'</div><span class="player-meta">'+esc([me?'You':'',p.online?'Watching':'Offline',s.phase==='finished'?'Next game':'Spectator'].filter(Boolean).join(' · '))+'</span>'+join+'</div>'+
      (view.uid===view.host&&p.uid!==view.host?'<button type="button" class="quiet remove-player" data-remove="'+esc(p.uid)+'" '+(!canSend()?'disabled':'')+' title="Kick spectator">Kick</button>':'')+'</div>';
  }).join('')+'</div></section>';
}
function summary(s){
  const r=s.settings;
  return '<div class="rule-summary"><div><span class="stat-label">Winning target</span><strong>'+fmt(r.target)+' pts</strong></div><div><span class="stat-label">First bank minimum</span><strong>'+fmt(r.entry)+' pts</strong></div><div><span class="stat-label">Individual pairs</span><strong>'+(r.pairs?'Enabled':'Disabled')+'</strong></div><div><span class="stat-label">3-Farkle penalty</span><strong>'+(r.farklePenalty?'−'+fmt(r.farklePenalty)+' pts':'Off')+'</strong></div><div><span class="stat-label">End game</span><strong>'+({round:'Finish round',all:'Final turns',instant:'Immediate'}[r.ending])+'</strong></div></div>';
}
function sidebar(s){
  const history=list(s.history).filter(h=>!s.banned?.[h.uid]);
  return '<aside class="sidebar"><section class="panel"><div class="section-head"><h3>'+(s.phase==='lobby'?'Players':'Scoreboard')+'</h3><span class="stat-label">'+(s.phase==='lobby'?view.members.length+' / '+(view.online?'12':'1'):'Target '+fmt(s.settings.target))+'</span></div>'+renderPlayers(s)+'</section>'+
    renderSpectators(s)+
    (s.phase==='lobby'?'<section class="panel"><h3>Room rules</h3>'+summary(s)+'</section>':
    '<section class="panel"><h3>Recent turns</h3><div class="history">'+(history.length?history.map(h=>'<div class="history-item"><span>'+esc(h.player)+'</span><strong class="'+(h.kind==='Banked'?'':'bad')+'">'+(h.kind==='Banked'?'+'+fmt(h.points):esc(h.kind==='Farkle'&&h.instantFarkle?'Instant farkle!':h.kind)+(h.points<0?' −'+fmt(-h.points):''))+'</strong></div>').join(''):'<p class="muted">No completed turns yet.</p>')+'</div></section>')+
    '<section class="panel"><div class="section-head"><h3>Scoring reference</h3></div>'+scoreTable(s.settings)+'</section></aside>';
}
function lobby(s){
  const host=view.uid===view.host,ready=view.members.filter(m=>m.online!==false).length>=(view.online?2:1);
  return '<div class="room-layout"><section class="panel lobby-main">'+
    '<div><p class="eyebrow">'+(view.online?'Invite your friends':'Solo practice')+'</p><h2>'+ (view.online?'Your room is ready.':'Try the rules offline.')+'</h2><p class="muted">'+(view.online?'Share your room code or invitation link. Start when everyone is here.':'Experiment with the scoring rules and colour selectors before connecting Firebase.')+'</p>'+
    (view.online?'<div class="lobby-code">'+esc(view.code)+'</div>':'')+'</div>'+
    '<div class="notice">'+esc(s.notice)+'</div>'+
    '<div class="lobby-controls">'+(view.online?actionButton('Copy invite','invite','secondary'):'')+
    (host?actionButton('House rules','settings','secondary',!canSend())+actionButton('Start game','start','primary',!ready||!canSend()):'<p class="muted">Waiting for the host to start.</p>')+'</div>'+
    (host&&view.online?actionButton('Close room','close-room','quiet',!canSend()):'')+
    '</section>'+sidebar(s)+'</div>';
}
function playing(s){
  const t=s.turn,player=currentPlayer(s),mine=view.uid===s.current,host=view.uid===view.host;
  const spectator=view.online&&isSpectator(s,view.uid);
  if(!player)return '<div class="room-layout"><section class="panel game-board"><div class="game-head"><h2>Waiting for final catch-up turns</h2></div><div class="notice">'+esc(s.notice)+'</div><p class="muted">The other final turns are complete. Away players can return and take their missed turns before a winner is declared.</p>'+(!hostActive()?'<div class="setup-note">Host disconnected. The match will resume when they return.</div>':'')+(host?'<div class="host-controls">'+actionButton('Restart','restart','quiet',!canSend())+actionButton('End game','end','quiet',!canSend())+'</div>':'')+'</section>'+sidebar(s)+'</div>';
  const deadline=awayDeadline(s);
  const firstDeadline=firstRollDeadline(s);
  const firstWarning=firstDeadline!==null?'<div class="away-notice first-roll-warning" role="status" data-first-roll-warning hidden><strong>'+esc(mine?'Your turn will be skipped':player.name+' has not rolled')+'</strong><span>'+(mine?'Roll within ':'Auto-skip in ')+'<b data-first-roll-countdown="'+firstDeadline+'">5</b>s. '+(mine?'Your missed turn':'Their missed turn')+' will be saved.</span></div>':'';
  const ownPlayer=list(s.players).find(p=>p.uid===view.uid);
  const awayNotice=player.away&&t.stage!=='farkled'?'<div class="away-notice" role="status">'+(deadline!==null?'<strong>'+esc(player.name)+' is temporarily away</strong><span>Turn skips in <b data-away-countdown="'+deadline+'">8</b>s. '+(t.played?'Already saved points are banked if eligible.':'An unstarted turn is saved for later.')+'</span>':'<strong>All players are away</strong><span>The game is paused until someone returns. No extra missed turns are counted.</span>')+'</div>':t.makeup?'<div class="away-notice"><strong>Catch-up turn</strong><span>'+fmt(lostTurns(player))+' missed turn'+(lostTurns(player)===1?'':'s')+' remaining for '+esc(player.name)+'.</span></div>':'';
  const dice=list(t.dice),saved=list(t.saved),scoring=selectionScore(s,selected),rolled=t.stage==='rolled',selectable=canSelectDice(s),farkled=t.stage==='farkled';
  const min=bankMinimum(s,player),potential=scoring?.total??t.points;
  const shownPoints=visibleTurnPoints(s,Boolean(rollAnimation?.farkle));
  const valid=selectable?highlightIndices(dice,s.settings):[];
  const empty=!rolled&&!dice.length;
  const available=canSend()&&!player.away&&(mine||!view.online);
  const diceHtml=rollAnimation?rollMarkup():empty?Array.from({length:t.remaining},()=>die(1,{placeholder:true})).join(''):dice.map((n,i)=>die(n,{index:i,valid:valid.includes(i),chosen:selected.includes(i),interactive:selectable&&mine,disabled:!available})).join('');
  let hint=rollAnimation?'Rolling the dice…':farkled?'Farkle! Next turn starts shortly.':selectable&&valid.length?(mine?(selected.length?(scoring?'Selected combo: +'+fmt(scoring.points)+' points':'Select a complete scoring combination.'):(rolled?'Select highlighted dice to save.':'Save more scoring dice, roll or bank.')):'Waiting for '+(player?.name||'the player')+' to choose dice.'):(t.hot?'Hot dice — all six are available again.':t.remaining+' dice ready to roll.');
  const bankReady=!farkled&&potential>=min&&potential>0&&(!(rolled||selected.length)||scoring!==null);
  const canSteal=s.settings.steal&&!rolled&&!t.points&&!saved.length&&s.previous?.available;
  const risk=farkleRisk(s);
  const riskWarning=mine&&!player.away&&!rollAnimation&&!farkled&&(player.farkleStreak||0)>=2&&s.settings.farklePenalty>0?
    '<div class="risk-warning" role="status"><strong>⚠ '+(risk.total?fmt(risk.total)+' points at risk if you Farkle':'Third consecutive Farkle warning')+'</strong><span>'+
    [risk.unbanked?fmt(risk.unbanked)+' unbanked turn points':'',risk.penalty?'−'+fmt(risk.penalty)+' from your banked score (third consecutive Farkle'+(risk.penalty<s.settings.farklePenalty?', capped at zero':'')+')':'Your banked score is already zero; the penalty cannot reduce it further.'].filter(Boolean).join(' · ')+'</span></div>':'';
  const final=s.catchupOnly?'Final catch-up turns':s.finalTriggered?'Final turns • '+list(s.finalRemaining).length+' remaining':'';
  const farkle=!rollAnimation&&!farkled&&s.lastRoll?.farkle&&!s.banned?.[s.lastRoll.uid]?'<div class="saved-block"><span class="stat-label">Last Farkle · '+esc(s.lastRoll.name)+'</span><div class="small-dice">'+list(s.lastRoll.dice).map(n=>die(n)).join('')+'</div></div>':'';
  return '<div class="room-layout"><section class="panel game-board"><div class="game-head"><div><h2>'+esc(rollAnimation?(rollAnimation.uid===view.uid?'You are rolling…':rollAnimation.name+' is rolling…'):farkled?(mine?'You Farkled!':(player?.name||'Player')+' Farkled!'):mine?'Your turn':(player?.name||'Player')+'’s turn')+'</h2><p class="muted">'+(final||'Target '+fmt(s.settings.target)+' points')+'</p></div><span class="round-tag">Round '+s.round+'</span></div>'+
    '<div class="notice '+(s.finalTriggered?'final':'')+'">'+esc(rollAnimation?'Rolling dice…':s.notice)+'</div>'+
    awayNotice+
    firstWarning+
    (ownPlayer?.away&&!mine?'<p class="away-self-hint">You are away. Use the button next to your name to return.</p>':'')+
    (!hostActive()?'<div class="setup-note">Host disconnected. The match will resume when they return on the same browser.</div>':'')+
    '<div class="score-tray"><div><span class="stat-label">Turn points</span><div class="stat">'+fmt(shownPoints)+'</div></div><div><span class="stat-label">'+(rolled||selected.length?'Selection':'Potential bank')+'</span><div class="stat positive">'+(rolled||selected.length?(scoring?'+'+fmt(scoring.points):'—'):fmt(shownPoints))+'</div></div></div>'+
    '<div class="table-field"><div class="dice-row '+(rollAnimation?'rolling-dice':'')+'">'+diceHtml+'</div><p class="selection-hint">'+esc(hint)+'</p></div>'+
    '<div class="saved-block"><span class="stat-label">Saved dice'+(saved.length?' · '+saved.length:'')+(t.stolen?' · '+fmt(t.stolen)+' inherited points':'')+'</span><div class="small-dice">'+(saved.length?saved.slice(-24).map(n=>die(n)).join(''):'<span class="muted">None yet</span>')+'</div></div>'+farkle+
    riskWarning+
    (spectator?'':'<div class="action-row">'+actionButton('Roll dice','roll','secondary',!available||t.stage!=='ready'||selected.length>0)+actionButton('Save dice','save','secondary',!available||!selectable||scoring===null)+actionButton('Bank '+(bankReady?fmt(potential):''),'bank','primary',!available||!bankReady)+'</div>')+
    (!spectator&&canSteal?'<div class="steal-row">'+actionButton('Build on '+fmt(s.previous.points)+' pts · roll '+s.previous.remaining+' dice','steal','secondary',!available)+'</div>':'')+
    (spectator?'':'<p class="bank-hint">'+(min?'Minimum to bank: '+fmt(min)+' points.':'Bank any positive turn score.')+'</p>')+
    (host?'<div class="host-controls">'+actionButton('Skip current player','skip','quiet',!canSend())+actionButton('Restart','restart','quiet',!canSend())+actionButton('End game','end','quiet',!canSend())+'</div>':'')+
    '</section>'+sidebar(s)+'</div>';
}
function finished(s){
  if(rollAnimation)return '<div class="room-layout"><section class="panel game-board"><div class="game-head"><h2>'+esc(rollAnimation.name)+' is rolling…</h2></div><div class="table-field"><div class="dice-row rolling-dice">'+rollMarkup()+'</div><p class="selection-hint">Rolling the dice…</p></div></section>'+sidebar(s)+'</div>';
  const winners=list(s.winners).map(id=>list(s.players).find(p=>p.uid===id)).filter(Boolean);
  return '<div class="room-layout"><section class="panel winner"><div class="winner-mark" aria-hidden="true">★</div><h2>'+esc(winners.length?winners.map(p=>p.name).join(' & ')+(winners.length>1?' win!':' wins!'):'Game over')+'</h2><div class="stat">'+fmt(winners[0]?.score)+' pts</div><p class="muted">'+esc(s.notice)+'</p>'+
  (view.uid===view.host?actionButton('Play again','rematch','primary',!canSend()):'<p class="muted">Waiting for the host to start a rematch.</p>')+'</section>'+sidebar(s)+'</div>';
}
function render(){
  if(!view)return;
  syncTurnSound();
  const s=farkleHold?.state||view.state;s.settings=normalizeSettings(s.settings);
  const spectator=view.online&&isSpectator(s,view.uid);
  $('room-kicker').textContent=view.online?(spectator?'Online room · Spectating':'Online room'):'Offline practice';
  $('room-title').textContent=view.online?view.code:'Practice table';
  $('connection').classList.toggle('offline',!view.connected||!hostActive());
  $('connection').innerHTML='<i></i>'+(!view.online?'Offline mode':!view.connected?'Reconnecting…':!hostActive()?'Host offline':view.pending||busy?'Syncing…':'Connected');
  $('invite-button').hidden=!view.online;
  const spectatorNotice=spectator?'<div class="spectator-notice" role="status"><strong>'+(s.phase==='finished'?'You are ready for the next game':'You are spectating this game')+'</strong><span>'+(s.phase==='playing'&&canJoinGame(s,view.uid)?'Watch and chat, or use Join game next to your name to start with zero points.':'You can watch and chat. You can play when the host starts a new match.')+'</span></div>':'';
  $('room-content').innerHTML=spectatorNotice+(s.phase==='lobby'?lobby(s):s.phase==='playing'?playing(s):s.phase==='finished'?finished(s):'<section class="panel"><h2>Room closed</h2><p class="muted">The host ended the room.</p>'+actionButton('Return home','leave','secondary')+'</section>');
  renderRules();updateAwayCountdown();renderChat();renderLeaderboard();syncTurnCue(s);
}
function updateAwayCountdown(){
  const el=document.querySelector('[data-away-countdown]');
  const now=Date.now();
  if(el)el.textContent=String(countdownSeconds(Number(el.dataset.awayCountdown),now,8));
  const timer=document.querySelector('[data-first-roll-countdown]');
  const warning=document.querySelector('[data-first-roll-warning]');
  if(timer&&warning){
    const deadline=Number(timer.dataset.firstRollCountdown);
    warning.hidden=!showFirstRollWarning(deadline,now,FIRST_ROLL_WARNING_MS);
    timer.textContent=String(countdownSeconds(deadline,now,FIRST_ROLL_DELAY_MS/1000));
  }
}
setInterval(()=>{updateAwayCountdown();syncTurnSound();},250);
$('room-content').addEventListener('click',e=>{
  const button=e.target.closest('button');
  if(!button||button.disabled||!view)return;
  if(button.dataset.die!==undefined){
    const i=Number(button.dataset.die);
    selected=selected.includes(i)?selected.filter(v=>v!==i):[...selected,i];
    render();if(e.detail===0)document.querySelector('[data-die="'+i+'"]')?.focus({preventScroll:true});return;
  }
  if(button.dataset.remove){
    const p=view.members.find(m=>m.uid===button.dataset.remove);
    if(p&&confirm('Kick '+p.name+' from this room? Their score, saved turns and turn history will be removed. They can rejoin after 10 seconds, but their old points and turns will not return.'))send({type:'remove',target:p.uid});return;
  }
  const type=button.dataset.action;
  if(type==='invite')return copyInvite();
  if(type==='settings')return openSettings();
  if(type==='leave')return exitRoom(false);
  if(type==='close-room'){if(confirm('Close the room for all players?'))send({type:'close'});return;}
  if(['restart','skip','end'].includes(type)&&!confirm(({restart:'Return to lobby and reset all scores?',skip:'Skip the current player? Unbanked points are lost, but their turn is saved for catch-up.',end:'End the game and declare the current leader?'}[type])))return;
  if(type){const action={type};if(type==='save'||type==='bank')action.indices=[...selected];send(action);}
});
